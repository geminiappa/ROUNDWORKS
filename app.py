import os
import json
import hmac
import uuid
import hashlib
import urllib.parse
import requests
from flask import Flask, request, jsonify, send_from_directory
import psycopg
from psycopg.types.json import Jsonb

ROOT = os.path.dirname(os.path.abspath(__file__))
app = Flask(__name__, static_folder=ROOT)

DATABASE_URL = os.environ.get('DATABASE_URL', '').replace('postgres://', 'postgresql://', 1)
BOT_TOKEN = os.environ.get('BOT_TOKEN', '').strip()
WEBAPP_URL = os.environ.get('WEBAPP_URL', '').strip().rstrip('/')


def db():
    if not DATABASE_URL:
        raise RuntimeError('DATABASE_URL is not configured')
    return psycopg.connect(DATABASE_URL, connect_timeout=8)


def init_db():
    with db() as conn:
        conn.execute('''CREATE TABLE IF NOT EXISTS player_saves (
            player_id TEXT PRIMARY KEY,
            token_hash TEXT NOT NULL,
            save_data JSONB NOT NULL,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )''')
        # Миграция на случай, если таблица уже была создана с типом UUID
        conn.execute('''
            ALTER TABLE player_saves
            ALTER COLUMN player_id TYPE TEXT USING player_id::text
        ''')


def verify_telegram_init_data(init_data: str) -> dict | None:
    if not BOT_TOKEN or not init_data:
        return None
    try:
        parsed = dict(urllib.parse.parse_qsl(init_data, strict_parsing=True))
        received_hash = parsed.pop('hash', None)
        if not received_hash:
            return None
        data_check_string = '\n'.join(f'{k}={v}' for k, v in sorted(parsed.items()))
        secret_key = hmac.new(b'WebAppData', BOT_TOKEN.encode(), hashlib.sha256).digest()
        calculated_hash = hmac.new(secret_key, data_check_string.encode(), hashlib.sha256).hexdigest()
        if not hmac.compare_digest(calculated_hash, received_hash):
            return None
        user_raw = parsed.get('user')
        return json.loads(user_raw) if user_raw else None
    except Exception:
        return None


def resolve_player_auth(req, explicit_player_id: str = ''):
    """Определяет ID игрока и хеш ключа: приоритет у Telegram initData, иначе браузерный UUID + токен."""
    init_data = req.headers.get('X-Telegram-Init-Data', '').strip()
    tg_user = verify_telegram_init_data(init_data)
    if tg_user and tg_user.get('id'):
        pid = f"tg_{tg_user['id']}"
        digest = hashlib.sha256(f"{BOT_TOKEN}:{pid}".encode()).hexdigest()
        return pid, digest

    token = req.headers.get('X-Save-Token', '')
    if len(token) < 32:
        return None, None
    try:
        pid = str(uuid.UUID(explicit_player_id))
    except (ValueError, AttributeError):
        return None, None
    digest = hashlib.sha256(token.encode()).hexdigest()
    return pid, digest


def setup_telegram_webhook():
    if not BOT_TOKEN or not WEBAPP_URL:
        return
    try:
        webhook_url = f"{WEBAPP_URL}/telegram/webhook"
        requests.post(
            f"https://api.telegram.org/bot{BOT_TOKEN}/setWebhook",
            json={'url': webhook_url, 'allowed_updates': ['message']},
            timeout=6
        )
        requests.post(
            f"https://api.telegram.org/bot{BOT_TOKEN}/setChatMenuButton",
            json={
                'menu_button': {
                    'type': 'web_app',
                    'text': 'Играть',
                    'web_app': {'url': WEBAPP_URL}
                }
            },
            timeout=6
        )
    except Exception:
        app.logger.exception('Failed to configure Telegram webhook')


@app.post('/telegram/webhook')
def telegram_webhook():
    if not BOT_TOKEN:
        return jsonify(ok=False, error='BOT_TOKEN not set'), 503

    update = request.get_json(silent=True) or {}
    message = update.get('message') or {}
    chat = message.get('chat') or {}
    chat_id = chat.get('id')
    text = (message.get('text') or '').strip()

    if chat_id and text.startswith('/start'):
        app_url = WEBAPP_URL or request.url_root.rstrip('/').replace('http://', 'https://', 1)
        payload = {
            'chat_id': chat_id,
            'text': (
                '<b>ROUNDWORKS — Human Flow</b>\n\n'
                'Управляй вращающимся входом, развивай городской комплекс и пропусти всё человечество.\n'
                'Прогресс автоматически сохраняется в облаке вашего Telegram-аккаунта.'
            ),
            'parse_mode': 'HTML',
            'reply_markup': {
                'inline_keyboard': [[
                    {
                        'text': '▶ Запустить игру',
                        'web_app': {'url': app_url}
                    }
                ]]
            }
        }
        try:
            requests.post(f"https://api.telegram.org/bot{BOT_TOKEN}/sendMessage", json=payload, timeout=6)
        except Exception:
            app.logger.exception('Failed to send Telegram start message')

    return jsonify(ok=True)


@app.get('/api/health')
def health():
    try:
        with db() as conn:
            conn.execute('SELECT 1')
        return jsonify(status='ok', database='connected', telegram_bot=bool(BOT_TOKEN))
    except Exception:
        app.logger.exception('Database health check failed')
        return jsonify(status='error', database='unavailable'), 503


@app.get('/api/save/<player_id>')
def get_save(player_id):
    pid, digest = resolve_player_auth(request, player_id)
    if not pid:
        return jsonify(error='unauthorized'), 401
    with db() as conn:
        row = conn.execute('SELECT token_hash, save_data FROM player_saves WHERE player_id=%s', (pid,)).fetchone()
    if not row:
        return jsonify(error='not found'), 404
    if not hmac.compare_digest(row[0], digest):
        return jsonify(error='unauthorized'), 401
    return jsonify(save=row[1], playerId=pid)


@app.put('/api/save')
def put_save():
    body = request.get_json(silent=True) or {}
    pid, digest = resolve_player_auth(request, body.get('playerId', ''))
    save = body.get('save')
    if not pid or not isinstance(save, dict) or save.get('app') != 'ROUNDWORKS':
        return jsonify(error='invalid save or token'), 400
    if len(json.dumps(save)) > 250000:
        return jsonify(error='save too large'), 413
    with db() as conn:
        existing = conn.execute('SELECT token_hash FROM player_saves WHERE player_id=%s', (pid,)).fetchone()
        if existing and not hmac.compare_digest(existing[0], digest):
            return jsonify(error='unauthorized'), 401
        conn.execute('''
            INSERT INTO player_saves(player_id, token_hash, save_data, updated_at)
            VALUES(%s, %s, %s, NOW())
            ON CONFLICT(player_id) DO UPDATE SET
                token_hash = EXCLUDED.token_hash,
                save_data = EXCLUDED.save_data,
                updated_at = NOW()
        ''', (pid, digest, Jsonb(save)))
    return jsonify(status='saved', playerId=pid)


@app.get('/')
def index():
    return send_from_directory(ROOT, 'index.html')


@app.get('/<path:path>')
def static_files(path):
    if path.startswith('api/') or path.startswith('telegram/'):
        return jsonify(error='not found'), 404
    return send_from_directory(ROOT, path)


with app.app_context():
    try:
        init_db()
    except Exception:
        app.logger.exception('Database initialization will retry on next deployment')
    setup_telegram_webhook()

if __name__ == '__main__':
    app.run(host='0.0.0.0', port=int(os.environ.get('PORT', 10000)))