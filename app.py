import os, hashlib, uuid, hmac
from flask import Flask, request, jsonify, send_from_directory
import psycopg
from psycopg.types.json import Jsonb

ROOT=os.path.dirname(os.path.abspath(__file__))
app=Flask(__name__, static_folder=ROOT)
DATABASE_URL=os.environ.get('DATABASE_URL','').replace('postgres://','postgresql://',1)

def db():
    if not DATABASE_URL: raise RuntimeError('DATABASE_URL is not configured')
    return psycopg.connect(DATABASE_URL, connect_timeout=8)

def init_db():
    with db() as conn:
        conn.execute('''CREATE TABLE IF NOT EXISTS player_saves (
            player_id UUID PRIMARY KEY,
            token_hash TEXT NOT NULL,
            save_data JSONB NOT NULL,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )''')

@app.get('/api/health')
def health():
    try:
        with db() as conn: conn.execute('SELECT 1')
        return jsonify(status='ok', database='connected')
    except Exception as e:
        app.logger.exception('Database health check failed')
        return jsonify(status='error', database='unavailable'), 503

@app.get('/api/save/<player_id>')
def get_save(player_id):
    try: pid=str(uuid.UUID(player_id))
    except ValueError: return jsonify(error='invalid player id'),400
    token=request.headers.get('X-Save-Token','')
    if len(token)<32: return jsonify(error='unauthorized'),401
    digest=hashlib.sha256(token.encode()).hexdigest()
    with db() as conn:
        row=conn.execute('SELECT token_hash,save_data FROM player_saves WHERE player_id=%s',(pid,)).fetchone()
    if not row: return jsonify(error='not found'),404
    if not hmac.compare_digest(row[0],digest): return jsonify(error='unauthorized'),401
    return jsonify(save=row[1])

@app.put('/api/save')
def put_save():
    body=request.get_json(silent=True) or {}; token=request.headers.get('X-Save-Token','')
    try: pid=str(uuid.UUID(body.get('playerId','')))
    except (ValueError,AttributeError): return jsonify(error='invalid player id'),400
    save=body.get('save')
    if len(token)<32 or not isinstance(save,dict) or save.get('app')!='ROUNDWORKS': return jsonify(error='invalid save or token'),400
    encoded=str(save)
    if len(encoded)>250000: return jsonify(error='save too large'),413
    digest=hashlib.sha256(token.encode()).hexdigest()
    with db() as conn:
        existing=conn.execute('SELECT token_hash FROM player_saves WHERE player_id=%s',(pid,)).fetchone()
        if existing and not hmac.compare_digest(existing[0],digest): return jsonify(error='unauthorized'),401
        conn.execute('''INSERT INTO player_saves(player_id,token_hash,save_data,updated_at) VALUES(%s,%s,%s,NOW())
            ON CONFLICT(player_id) DO UPDATE SET save_data=EXCLUDED.save_data,updated_at=NOW()''',(pid,digest,Jsonb(save)))
    return jsonify(status='saved')

@app.get('/')
def index(): return send_from_directory(ROOT,'index.html')
@app.get('/<path:path>')
def static_files(path):
    if path.startswith('api/'): return jsonify(error='not found'),404
    return send_from_directory(ROOT,path)

with app.app_context():
    try: init_db()
    except Exception: app.logger.exception('Database initialization will retry on next deployment')

if __name__=='__main__': app.run(host='0.0.0.0',port=int(os.environ.get('PORT',10000)))
