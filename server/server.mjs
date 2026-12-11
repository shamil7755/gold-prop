// GOLD PROP — сервер: вход (логин + пароль или Telegram), данные каждого пользователя отдельно, расписание золота с Bybit,
// уведомления в Telegram «рынок закроется через час». Без внешних пакетов: Node 22+ (node:sqlite).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUB = path.join(ROOT, 'public');
const require = createRequire(import.meta.url);
const M = require(path.join(PUB, 'market-core.js'));

// .env рядом с сервером: PORT, TG_TOKEN, TZ_USER
try { for (const l of fs.readFileSync(path.join(ROOT, '.env'), 'utf8').split('\n')) { const m = l.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/); if (m) process.env[m[1]] ??= m[2]; } } catch {}
const PORT = +process.env.PORT || 8795;
const TOKEN = process.env.TG_TOKEN || '';
const SESSION_DAYS = 180;

fs.mkdirSync(path.join(ROOT, 'data'), { recursive: true });
const db = new DatabaseSync(path.join(ROOT, 'data', 'gp.sqlite'));
db.exec(`PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY AUTOINCREMENT, login TEXT UNIQUE COLLATE NOCASE, pass TEXT, tg_id INTEGER UNIQUE, tg_name TEXT, created INTEGER);
CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, user_id INTEGER, expires INTEGER);
CREATE TABLE IF NOT EXISTS kv (user_id INTEGER, k TEXT, v TEXT, PRIMARY KEY (user_id, k));
CREATE TABLE IF NOT EXISTS sent (key TEXT PRIMARY KEY, at INTEGER);`);
const q = s => db.prepare(s);

/* ─── пароли и сессии ─── */
const hashPass = (p, salt = crypto.randomBytes(16).toString('hex')) => salt + ':' + crypto.scryptSync(p, salt, 32).toString('hex');
function checkPass(p, h) {
  const [salt, hex] = String(h || '').split(':');
  if (!salt || !hex) return false;
  const a = Buffer.from(hex, 'hex'), b = crypto.scryptSync(p, salt, 32);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function newSession(res, uid) {
  const t = crypto.randomBytes(32).toString('hex');
  q('INSERT INTO sessions VALUES (?,?,?)').run(t, uid, Date.now() + SESSION_DAYS * 864e5);
  // SameSite=None — чтобы кука работала и внутри Telegram (страница в его окне)
  res.setHeader('set-cookie', `gp=${t}; Path=/; HttpOnly; Secure; SameSite=None; Max-Age=${SESSION_DAYS * 86400}`);
}
function userOf(req) {
  const t = (req.headers.cookie || '').match(/(?:^|;\s*)gp=([a-f0-9]{64})/);
  if (!t) return null;
  const s = q('SELECT user_id, expires FROM sessions WHERE token=?').get(t[1]);
  if (!s || s.expires < Date.now()) return null;
  return q('SELECT id, login, tg_id, tg_name FROM users WHERE id=?').get(s.user_id) || null;
}

// Telegram Mini App: подпись initData проверяется токеном бота — подделать вход за чужого нельзя
function tgUser(initData) {
  if (!TOKEN || !initData) return null;
  const p = new URLSearchParams(initData), hash = p.get('hash');
  if (!hash) return null;
  p.delete('hash');
  const check = [...p.entries()].map(([k, v]) => k + '=' + v).sort().join('\n');
  const secret = crypto.createHmac('sha256', 'WebAppData').update(TOKEN).digest();
  const h = crypto.createHmac('sha256', secret).update(check).digest('hex');
  if (h.length !== hash.length || !crypto.timingSafeEqual(Buffer.from(h), Buffer.from(hash))) return null;
  if (Date.now() / 1000 - +p.get('auth_date') > 86400) return null;
  try { const u = JSON.parse(p.get('user')); return u && u.id ? u : null; } catch { return null; }
}
const tgName = u => [u.first_name, u.last_name].filter(Boolean).join(' ') + (u.username ? ' @' + u.username : '');

// не больше 10 попыток входа за 10 минут с одного адреса
const tries = new Map();
function limited(ip) {
  const now = Date.now(), list = (tries.get(ip) || []).filter(t => t > now - 600e3);
  list.push(now); tries.set(ip, list);
  return list.length > 10;
}

/* ─── расписание золота с Bybit (раз в 5 минут) ─── */
let market = null;
function findSym(root) {
  const all = [];
  (function walk(o) { if (Array.isArray(o)) o.forEach(walk); else if (o && typeof o === 'object') { if (typeof o.symbol === 'string' && Array.isArray(o.sessions)) all.push(o); else for (const k in o) walk(o[k]); } })(root);
  return all.find(x => x.symbol === 'XAUUSD.s') || all.find(x => /^XAUUSD(\.s|\+)?$/.test(x.symbol)) || null;
}
async function refreshMarket() {
  try {
    const r = await fetch('https://api2.bybit.com/fapi/copymt5/public/v1/gdfx/symbol/list?language=ru-RU', { headers: { 'user-agent': 'Mozilla/5.0', accept: 'application/json' } });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const s = findSym(await r.json());
    if (!s) throw new Error('нет XAUUSD');
    const now = Date.now();
    market = { symbol: 'XAUUSD.s', updated: now, tzOffsetH: M.serverOffsetH(now), enable: s.enable,
      sessions: s.sessions.map(x => ({ day: x.day, tradeSessions: x.tradeSessions || [] })) };
    fs.writeFileSync(path.join(ROOT, 'data', 'market.json'), JSON.stringify(market));
  } catch (e) { console.log('bybit:', e.message); }
}
try { market = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'market.json'), 'utf8')); } catch {}
const marketNow = () => market && { ...market, status: M.status(market.sessions, Date.now()) };

/* ─── Telegram: «рынок закроется через час» всем, кто вошёл через Telegram ─── */
const fmt = ms => new Date(ms).toLocaleString('ru-RU', { timeZone: process.env.TZ_USER || 'America/Montevideo', weekday: 'short', hour: '2-digit', minute: '2-digit' });
async function tg(method, body) {
  const r = await fetch('https://api.telegram.org/bot' + TOKEN + '/' + method, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return r.json();
}
async function alerts() {
  if (!TOKEN || !market) return;
  const now = Date.now(), st = M.status(market.sessions, now);
  if (!st.open || st.closeAt - now > 60 * 60e3) return;
  const text = '⏰ Рынок золота на Bybit закроется через ' + M.left(st.closeAt - now) + ' — в ' + fmt(st.closeAt) + '.' +
    (st.openAt ? '\nОткроется ' + fmt(st.openAt) + (st.longBreak ? ' — перерыв длинный (выходные или праздник).' : '.') : '');
  for (const u of q('SELECT id, tg_id FROM users WHERE tg_id IS NOT NULL').all()) {
    const key = u.id + '|' + st.closeAt;
    if (q('SELECT 1 FROM sent WHERE key=?').get(key)) continue;
    q('INSERT INTO sent VALUES (?,?)').run(key, now);
    try { await tg('sendMessage', { chat_id: u.tg_id, text }); } catch (e) { console.log('tg:', e.message); }
  }
  q('DELETE FROM sent WHERE at < ?').run(now - 14 * 864e5);
}

/* ─── HTTP ─── */
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml' };
const send = (res, code, obj) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(obj)); };
function body(req) {
  return new Promise((ok, bad) => {
    let n = 0; const ch = [];
    req.on('data', c => { n += c.length; if (n > 8e6) { bad(new Error('big')); req.destroy(); } else ch.push(c); });
    req.on('end', () => { try { ok(JSON.parse(Buffer.concat(ch).toString() || '{}')); } catch (e) { bad(e); } });
  });
}
const LOGIN_RE = /^[a-zA-Z0-9_.\-]{3,32}$/;

async function api(req, res, url) {
  const p = url.pathname, ip = req.headers['x-real-ip'] || req.socket.remoteAddress;
  if (p === '/api/market') return send(res, 200, marketNow() || {});
  if (req.method === 'POST' && (p === '/api/login' || p === '/api/register' || p === '/api/tg')) {
    if (limited(ip)) return send(res, 429, { error: 'Слишком много попыток. Подождите 10 минут.' });
    const b = await body(req);
    const tgu = tgUser(b.initData);
    if (p === '/api/tg') {
      if (!tgu) return send(res, 401, { error: 'Telegram не подтвердил вход' });
      const u = q('SELECT id FROM users WHERE tg_id=?').get(tgu.id);
      if (!u) return send(res, 200, { need: 'link' });     // Telegram ещё не привязан: войти или завести аккаунт
      newSession(res, u.id); return send(res, 200, { ok: true });
    }
    const login = String(b.login || '').trim(), pass = String(b.password || '');
    if (!LOGIN_RE.test(login)) return send(res, 400, { error: 'Логин: 3–32 знака — латиница, цифры, _ . -' });
    if (pass.length < 6 || pass.length > 200) return send(res, 400, { error: 'Пароль — не короче 6 знаков' });
    let uid;
    if (p === '/api/register') {
      if (q('SELECT 1 FROM users WHERE login=?').get(login)) return send(res, 409, { error: 'Такой логин уже занят' });
      uid = Number(q('INSERT INTO users (login, pass, created) VALUES (?,?,?)').run(login, hashPass(pass), Date.now()).lastInsertRowid);
    } else {
      const u = q('SELECT id, pass FROM users WHERE login=?').get(login);
      if (!u || !checkPass(pass, u.pass)) return send(res, 401, { error: 'Неверный логин или пароль' });
      uid = u.id;
    }
    if (tgu) { q('UPDATE users SET tg_id=NULL WHERE tg_id=?').run(tgu.id); q('UPDATE users SET tg_id=?, tg_name=? WHERE id=?').run(tgu.id, tgName(tgu), uid); }
    newSession(res, uid); return send(res, 200, { ok: true });
  }
  const me = userOf(req);
  if (!me) return send(res, 401, { error: 'login' });
  if (p === '/api/logout' && req.method === 'POST') {
    const t = (req.headers.cookie || '').match(/gp=([a-f0-9]{64})/);
    if (t) q('DELETE FROM sessions WHERE token=?').run(t[1]);
    res.setHeader('set-cookie', 'gp=; Path=/; Max-Age=0; Secure; SameSite=None');
    return send(res, 200, { ok: true });
  }
  if (p === '/api/me') return send(res, 200, { id: me.id, login: me.login, tg: me.tg_name || null });
  if (p === '/api/data' && req.method === 'GET') {
    const out = {};
    for (const r of q('SELECT k, v FROM kv WHERE user_id=?').all(me.id)) out[r.k] = r.v;
    return send(res, 200, { id: me.id, login: me.login, data: out });
  }
  if (p === '/api/data' && (req.method === 'PUT' || req.method === 'POST')) {
    const b = await body(req);
    const set = q('INSERT INTO kv VALUES (?,?,?) ON CONFLICT(user_id,k) DO UPDATE SET v=excluded.v'), del = q('DELETE FROM kv WHERE user_id=? AND k=?');
    db.exec('BEGIN');
    try {
      for (const [k, v] of Object.entries(b.set || {})) if (k.length < 200 && typeof v === 'string') set.run(me.id, k, v);
      for (const k of b.del || []) del.run(me.id, String(k));
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    return send(res, 200, { ok: true });
  }
  if (p === '/api/password' && req.method === 'POST') {
    const b = await body(req);
    const u = q('SELECT pass FROM users WHERE id=?').get(me.id);
    if (u.pass && !checkPass(String(b.old || ''), u.pass)) return send(res, 401, { error: 'Старый пароль неверный' });
    if (String(b.password || '').length < 6) return send(res, 400, { error: 'Пароль — не короче 6 знаков' });
    q('UPDATE users SET pass=? WHERE id=?').run(hashPass(String(b.password)), me.id);
    return send(res, 200, { ok: true });
  }
  send(res, 404, { error: 'not found' });
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  try {
    if (url.pathname.startsWith('/api/')) return await api(req, res, url);
    if (url.pathname === '/market.json') return send(res, 200, marketNow() || {});
    let f = url.pathname === '/' ? '/index.html' : url.pathname === '/login' ? '/login.html' : url.pathname;
    f = path.join(PUB, path.normalize(decodeURIComponent(f)).replace(/^(\.\.[/\\])+/, ''));
    if (!f.startsWith(PUB) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end('not found'); }
    const html = f.endsWith('.html') || f.endsWith('sw.js');
    res.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream', 'cache-control': html ? 'no-cache' : 'public, max-age=3600' });
    fs.createReadStream(f).pipe(res);
  } catch (e) { console.log('err', e.message); if (!res.headersSent) send(res, 500, { error: 'Ошибка сервера' }); }
}).listen(PORT, '127.0.0.1', () => console.log('gold-prop on', PORT));

refreshMarket();
setInterval(refreshMarket, 5 * 60e3);
setInterval(() => alerts().catch(e => console.log('alerts', e.message)), 60e3);
setInterval(() => q('DELETE FROM sessions WHERE expires < ?').run(Date.now()), 3600e3);
