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
SUPPORT_URL = os.environ.get('SUPPORT_URL', '').strip()
RESET_MIGRATION_KEY = 'roundworks_green_white_new_start_2026_12_v1'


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
        conn.execute('''
            CREATE TABLE IF NOT EXISTS roundworks_migrations (
                migration_key TEXT PRIMARY KEY,
                applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            )
        ''')
        # This requested new-start migration runs exactly once.
        # The marker and DELETE share the same transaction, so deploy retries are safe.
        applied = conn.execute('''
            INSERT INTO roundworks_migrations(migration_key)
            VALUES (%s)
            ON CONFLICT (migration_key) DO NOTHING
            RETURNING migration_key
        ''', (RESET_MIGRATION_KEY,)).fetchone()
        if applied:
            deleted = conn.execute('DELETE FROM player_saves')
            app.logger.warning(
                'ROUNDWORKS new-start migration completed; removed %s player save rows.',
                deleted.rowcount
            )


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


def telegram_api(method: str, payload: dict) -> dict:
    response = requests.post(
        f"https://api.telegram.org/bot{BOT_TOKEN}/{method}",
        json=payload,
        timeout=8
    )
    response.raise_for_status()
    result = response.json()
    if not result.get('ok'):
        raise RuntimeError(f"Telegram API {method} failed: {result}")
    return result


def support_button() -> dict:
    if SUPPORT_URL.startswith(('https://', 'http://')):
        return {'text': '⬜ Поддержка', 'url': SUPPORT_URL}
    return {'text': '⬜ Поддержка', 'callback_data': 'support'}


def game_menu(app_url: str) -> dict:
    return {
        'inline_keyboard': [
            [{'text': '🟩 ИГРАТЬ В ROUNDWORKS', 'web_app': {'url': app_url}}],
            [support_button(), {'text': '⬜ ОБ ИГРЕ', 'callback_data': 'about'}]
        ]
    }


def send_game_menu(chat_id: int, app_url: str):
    telegram_api('sendMessage', {
        'chat_id': chat_id,
        'text': (
            '<b>ROUNDWORKS</b> · HUMAN FLOW\n\n'
            'Твоя компания начинается здесь. Управляй проходной, развивай систему и '
            'пропусти миллиарды посетителей.\n\n'
            'Нажми кнопку ниже, чтобы открыть игру.'
        ),
        'parse_mode': 'HTML',
        'reply_markup': game_menu(app_url)
    })


def setup_telegram_webhook():
    if not BOT_TOKEN or not WEBAPP_URL:
        return
    try:
        webhook_url = f"{WEBAPP_URL}/telegram/webhook"
        telegram_api('setWebhook', {
            'url': webhook_url,
            'allowed_updates': ['message', 'callback_query']
        })
        telegram_api('setChatMenuButton', {
            'menu_button': {
                'type': 'web_app',
                'text': 'Играть',
                'web_app': {'url': WEBAPP_URL}
            }
        })
    except Exception:
        app.logger.exception('Failed to configure Telegram webhook')


@app.post('/telegram/webhook')
def telegram_webhook():
    if not BOT_TOKEN:
        return jsonify(ok=False, error='BOT_TOKEN not set'), 503

    update = request.get_json(silent=True) or {}
    app_url = WEBAPP_URL or request.url_root.rstrip('/').replace('http://', 'https://', 1)

    callback = update.get('callback_query') or {}
    if callback:
        callback_id = callback.get('id')
        callback_data = callback.get('data', '')
        callback_message = callback.get('message') or {}
        chat_id = (callback_message.get('chat') or {}).get('id')
        try:
            if callback_id:
                telegram_api('answerCallbackQuery', {'callback_query_id': callback_id})
            if chat_id and callback_data == 'about':
                telegram_api('sendMessage', {
                    'chat_id': chat_id,
                    'text': (
                        '<b>О ROUNDWORKS</b>\n\n'
                        'ROUNDWORKS — экономическая 3D-игра о потоке людей. '
                        'Раскручивай проходную, улучшай оборудование и развивай свой комплекс.'
                    ),
                    'parse_mode': 'HTML',
                    'reply_markup': game_menu(app_url)
                })
            elif chat_id and callback_data == 'support':
                if SUPPORT_URL.startswith(('https://', 'http://')):
                    keyboard = {'inline_keyboard': [[{'text': 'Открыть поддержку', 'url': SUPPORT_URL}]]}
                    support_text = 'Связаться с поддержкой ROUNDWORKS можно по кнопке ниже.'
                else:
                    keyboard = {'inline_keyboard': [[{'text': 'В меню игры', 'web_app': {'url': app_url}}]]}
                    support_text = (
                        'Контакт поддержки пока не подключён. '
                        'Администратор может добавить ссылку на контакт в переменную SUPPORT_URL на Render.'
                    )
                telegram_api('sendMessage', {
                    'chat_id': chat_id,
                    'text': support_text,
                    'reply_markup': keyboard
                })
        except Exception:
            app.logger.exception('Failed to process Telegram callback')
        return jsonify(ok=True)

    message = update.get('message') or {}
    chat_id = (message.get('chat') or {}).get('id')
    text = (message.get('text') or '').strip().lower()
    if chat_id:
        try:
            if text.startswith(('/start', '/play', '/help')):
                send_game_menu(chat_id, app_url)
            elif text.startswith('/support'):
                if SUPPORT_URL.startswith(('https://', 'http://')):
                    telegram_api('sendMessage', {
                        'chat_id': chat_id,
                        'text': 'Связаться с поддержкой ROUNDWORKS можно по кнопке ниже.',
                        'reply_markup': {'inline_keyboard': [[{'text': 'Открыть поддержку', 'url': SUPPORT_URL}]]}
                    })
                else:
                    telegram_api('sendMessage', {
                        'chat_id': chat_id,
                        'text': 'Поддержка пока не подключена. Администратор проекта может указать SUPPORT_URL в настройках Render.'
                    })
            elif text and not text.startswith('/'):
                send_game_menu(chat_id, app_url)
        except Exception:
            app.logger.exception('Failed to handle Telegram message')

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


@app.get('/api/leaderboard')
def leaderboard():
    try:
        with db() as conn:
            rows = conn.execute("""
                SELECT
                    player_id,
                    COALESCE((save_data #>> '{state,lifetimeAdmitted}')::numeric,
                             (save_data #>> '{state,admitted}')::numeric, 0) AS admitted,
                    COALESCE((save_data #>> '{state,prestige}')::integer, 0) AS prestige
                FROM player_saves
                ORDER BY admitted DESC, prestige DESC, updated_at ASC
                LIMIT 25
            """).fetchall()
        players = []
        for player_id, admitted, prestige in rows:
            suffix = str(player_id).replace('tg_', '')[-4:]
            players.append({
                'name': f'Игрок {suffix}',
                'admitted': int(admitted or 0),
                'prestige': int(prestige or 0)
            })
        return jsonify(players=players)
    except Exception:
        app.logger.exception('Leaderboard query failed')
        return jsonify(error='leaderboard unavailable'), 503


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