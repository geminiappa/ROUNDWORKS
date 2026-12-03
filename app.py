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
ADMIN_USERNAME = os.environ.get('ADMIN_USERNAME', '').strip().lstrip('@')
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
    if ADMIN_USERNAME:
        return {'text': '⬜ Администратор', 'url': f'https://t.me/{ADMIN_USERNAME}'}
    if SUPPORT_URL.startswith(('https://', 'http://')):
        return {'text': '⬜ Администратор', 'url': SUPPORT_URL}
    return {'text': '⬜ Поддержка', 'callback_data': 'support'}


def game_menu(app_url: str) -> dict:
    return {
        'inline_keyboard': [
            [{'text': '🟩 ИГРАТЬ В ROUNDWORKS', 'web_app': {'url': app_url}}],
            [support_button(), {'text': '⬜ ОБ ИГРЕ', 'callback_data': 'about'}]
        ]
    }


def bot_keyboard(app_url):
    return {'inline_keyboard': [
        [{'text':'🟩 ИГРАТЬ','web_app':{'url':app_url}}],
        [{'text':'📊 Моя проходная','callback_data':'my_stats'},{'text':'👤 Профиль','callback_data':'profile'}],
        [{'text':'🎯 Задания','callback_data':'tasks'},{'text':'🎁 Награда дня','callback_data':'daily'}],
        [{'text':'🏆 Рейтинг','callback_data':'rating'},{'text':'👥 Пригласить','callback_data':'invite'}],
        [{'text':'❔ Помощь','callback_data':'help'},support_button()]
    ]}


def send_game_menu(chat_id, app_url, first_name=''):
    greeting = ', ' + first_name if first_name else ''
    telegram_api('sendMessage', {'chat_id':chat_id,
        'text':'<b>ROUNDWORKS</b> · ЦЕНТР УПРАВЛЕНИЯ' + greeting + '\n\n'
        'Твоя проходная работает, а компания развивается. Следи за показателями, забирай ежедневные награды и соревнуйся с другими игроками.\n\nВыбери раздел:',
        'parse_mode':'HTML','reply_markup':bot_keyboard(app_url)})


def bot_player(tg_id):
    with db() as conn:
        row=conn.execute('SELECT save_data FROM player_saves WHERE player_id=%s',(f'tg_{tg_id}',)).fetchone()
    return row[0] if row else None


def cash(value):
    try:
        return '$' + format(float(value), ',.0f').replace(',', ' ')
    except (TypeError,ValueError):
        return '$0'


def bot_stats(tg_user):
    saved=bot_player(tg_user.get('id'))
    if not saved:
        return 'Сначала нажми «ИГРАТЬ» и создай свою проходную.'
    st=saved.get('state',{}) if isinstance(saved,dict) else {}
    return ('<b>📊 ТВОЯ ПРОХОДНАЯ</b>\n\n'
        '💰 Баланс: <b>'+cash(st.get('money',0))+'</b>\n'
        '🚶 Пропущено: <b>'+format(int(st.get('lifetimeAdmitted',st.get('admitted',0)) or 0),',').replace(',',' ')+'</b>\n'
        '👥 Сотрудники: <b>'+str(sum((st.get('staff') or {}).values()))+'</b>\n'
        '⭐ Престиж: <b>'+str(int(st.get('prestige',0) or 0))+'</b>\n'
        '🏅 Репутация: <b>'+str(int(st.get('reputation',100) or 0))+'%</b>')


def bot_action(action, chat_id, tg_user, app_url):
    saved=bot_player(tg_user.get('id'))
    st=saved.get('state',{}) if isinstance(saved,dict) else {}
    if action=='my_stats':
        body=bot_stats(tg_user)
    elif action=='profile':
        username='@'+tg_user['username'] if tg_user.get('username') else 'не указан'
        body=('<b>👤 ПРОФИЛЬ</b>\n\nИмя: <b>'+str(tg_user.get('first_name','Игрок'))+
              '</b>\nTelegram: <b>'+username+'</b>\nID: <code>'+str(tg_user.get('id'))+
              '</code>\nСтатус: <b>'+('Игра создана' if saved else 'Новый игрок')+'</b>')
    elif action=='tasks':
        admitted=int(st.get('lifetimeAdmitted',st.get('admitted',0)) or 0)
        staff=sum((st.get('staff') or {}).values())
        body=('<b>🎯 ЗАДАНИЯ ДИСПЕТЧЕРА</b>\n\n'
          + ('✅' if admitted>=100 else '▫️')+' Пропусти 100 посетителей: '+str(min(100,admitted))+'/100\n'
          + ('✅' if staff>=1 else '▫️')+' Найми первого сотрудника: '+str(min(1,staff))+'/1\n'
          + ('✅' if (st.get('buildings') or {}).get('extraGate',0)>=1 else '▫️')+' Построй дополнительный вход\n\nВыполняй цели в игре!')
    elif action=='daily':
        if not saved:
            body='Сначала открой игру и создай проходную — тогда сможешь забрать награду.'
        else:
            with db() as conn:
                conn.execute('SELECT pg_advisory_xact_lock(%s)', (int(tg_user['id']),))
                conn.execute('CREATE TABLE IF NOT EXISTS bot_daily_claims (telegram_id BIGINT PRIMARY KEY, claimed_on DATE NOT NULL, streak INTEGER NOT NULL DEFAULT 1)')
                claim=conn.execute('SELECT claimed_on,streak FROM bot_daily_claims WHERE telegram_id=%s FOR UPDATE',(tg_user['id'],)).fetchone()
                today=conn.execute('SELECT CURRENT_DATE').fetchone()[0]
                if claim and claim[0]==today:
                    body='🎁 <b>НАГРАДА УЖЕ ПОЛУЧЕНА</b>\n\nВозвращайся завтра!'
                else:
                    streak=claim[1]+1 if claim and (today-claim[0]).days==1 else 1
                    reward=min(2500,250+(streak-1)*100)
                    updated=conn.execute("""
                      UPDATE player_saves SET save_data=jsonb_set(
                        jsonb_set(save_data,'{state,money}',to_jsonb(COALESCE((save_data #>> '{state,money}')::numeric,0)+%s),true),
                        '{state,totalEarned}',to_jsonb(COALESCE((save_data #>> '{state,totalEarned}')::numeric,0)+%s),true),
                        updated_at=NOW() WHERE player_id=%s
                    """,(reward,reward,'tg_'+str(tg_user['id'])))
                    conn.execute("""INSERT INTO bot_daily_claims(telegram_id,claimed_on,streak) VALUES(%s,%s,%s)
                      ON CONFLICT(telegram_id) DO UPDATE SET claimed_on=EXCLUDED.claimed_on,streak=EXCLUDED.streak""",(tg_user['id'],today,streak))
                    body=('🎉 <b>НАГРАДА ПОЛУЧЕНА!</b>\n\nНачислено <b>'+cash(reward)+'</b>.\n🔥 Серия: <b>'+str(streak)+' дней</b>.') if updated.rowcount else 'Не удалось начислить награду. Сначала открой игру.'
    elif action=='rating':
        with db() as conn:
            rows=conn.execute("""SELECT player_id,COALESCE((save_data #>> '{state,lifetimeAdmitted}')::numeric,(save_data #>> '{state,admitted}')::numeric,0) AS n FROM player_saves ORDER BY n DESC LIMIT 10""").fetchall()
        body='<b>🏆 ТОП-10 ROUNDWORKS</b>\n\n'+('\n'.join(str(i)+'. Игрок <code>'+str(pid).replace('tg_','')[-4:]+'</code> — <b>'+format(int(n),',').replace(',',' ')+'</b>' for i,(pid,n) in enumerate(rows,1)) if rows else 'Рейтинг пока пуст. Стань первым!')
    elif action=='invite':
        me=telegram_api('getMe',{}).get('result',{})
        bot_name=me.get('username','')
        body='<b>👥 ПРИГЛАШАЙ ДРУЗЕЙ</b>\n\nОтправь другу ссылку на ROUNDWORKS:\n\n<code>'+('https://t.me/'+bot_name+'?start=ref_'+str(tg_user.get('id')) if bot_name else 'Ссылка пока недоступна')+'</code>'
    elif action=='help':
        body='<b>❔ ПОМОЩЬ</b>\n\n/start — меню\n/stats — показатели\n/daily — ежедневная награда\n/rating — рейтинг\n/invite — пригласить друзей\n\nПрогресс привязан к твоему Telegram-аккаунту.'
    elif action=='support':
        admin_url = 'https://t.me/' + ADMIN_USERNAME if ADMIN_USERNAME else SUPPORT_URL
        if admin_url.startswith(('https://','http://')):
            telegram_api('sendMessage',{'chat_id':chat_id,'text':'Написать администратору ROUNDWORKS можно напрямую:','reply_markup':{'inline_keyboard':[[{'text':'Написать администратору','url':admin_url}]]}})
            return
        body='Telegram администратора пока не настроен. Добавь его username в переменную ADMIN_USERNAME на Render.'
    else:
        return
    telegram_api('sendMessage',{'chat_id':chat_id,'text':body,'parse_mode':'HTML','reply_markup':bot_keyboard(app_url)})


def setup_telegram_webhook():
    if not BOT_TOKEN or not WEBAPP_URL:
        return
    try:
        telegram_api('setWebhook',{'url':WEBAPP_URL+'/telegram/webhook','allowed_updates':['message','callback_query']})
        telegram_api('setChatMenuButton',{'menu_button':{'type':'web_app','text':'Играть','web_app':{'url':WEBAPP_URL}}})
        telegram_api('setMyCommands',{'commands':[
          {'command':'start','description':'Главное меню'},{'command':'play','description':'Запустить игру'},
          {'command':'stats','description':'Моя проходная'},{'command':'daily','description':'Награда дня'},
          {'command':'rating','description':'Глобальный рейтинг'},{'command':'invite','description':'Пригласить друзей'},
          {'command':'help','description':'Помощь'}]})
    except Exception:
        app.logger.exception('Failed to configure Telegram webhook')


@app.post('/telegram/webhook')
def telegram_webhook():
    if not BOT_TOKEN:
        return jsonify(ok=False,error='BOT_TOKEN not set'),503
    update=request.get_json(silent=True) or {}
    app_url=WEBAPP_URL or request.url_root.rstrip('/').replace('http://','https://',1)
    callback=update.get('callback_query') or {}
    if callback:
        try:
            if callback.get('id'):
                telegram_api('answerCallbackQuery',{'callback_query_id':callback['id']})
            msg=callback.get('message') or {}
            chat_id=(msg.get('chat') or {}).get('id')
            if chat_id:
                bot_action(callback.get('data',''),chat_id,callback.get('from') or {},app_url)
        except Exception:
            app.logger.exception('Failed to process Telegram callback')
        return jsonify(ok=True)
    message=update.get('message') or {}
    chat_id=(message.get('chat') or {}).get('id')
    tg_user=message.get('from') or {}
    raw=(message.get('text') or '').strip()
    command=raw.split()[0].split('@')[0].lower() if raw else ''
    if chat_id:
        try:
            if command in ('/start','/play'):
                send_game_menu(chat_id,app_url,tg_user.get('first_name',''))
            elif command in ('/stats','/daily','/rating','/invite','/help','/support'):
                bot_action({'/stats':'my_stats','/daily':'daily','/rating':'rating','/invite':'invite','/help':'help','/support':'support'}[command],chat_id,tg_user,app_url)
            elif raw and not raw.startswith('/'):
                send_game_menu(chat_id,app_url,tg_user.get('first_name',''))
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