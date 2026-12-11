// Робот: берёт расписание золота с Bybit, пишет site/market.json и шлёт в Telegram «рынок закроется через ~1 час».
// Запускается GitHub Actions каждые 5 минут. Состояние (чат и что уже отправлено) — в state/state.json (кэш Actions, не в репозитории).
import { createRequire } from 'node:module';
import fs from 'node:fs';
const require = createRequire(import.meta.url);
const M = require('../site/market-core.js');

const SYMBOL = 'XAUUSD.s';
const URLS = [
  'https://api2.bybit.com/fapi/copymt5/public/v1/gdfx/symbol/list?language=ru-RU',
  'https://api.bybit.com/fapi/copymt5/public/v1/gdfx/symbol/list?language=ru-RU',
];
const WARN_MIN = 65;           // предупреждать, когда до закрытия ≤ 65 мин (робот ходит раз в 5–15 мин)
const TOKEN = process.env.TG_TOKEN || '';
const STATE = 'state/state.json';
const now = Date.now();

// Без входа Bybit отдаёт золото под другим суффиксом (XAUUSD+ вместо XAUUSD.s) — расписание у них одно.
function findSym(root) {
  const all = [];
  (function walk(o) { if (Array.isArray(o)) o.forEach(walk); else if (o && typeof o === 'object') { if (typeof o.symbol === 'string' && Array.isArray(o.sessions)) all.push(o); else for (const k in o) walk(o[k]); } })(root);
  return all.find(x => x.symbol === SYMBOL) || all.find(x => /^XAUUSD(\.s|\+)?$/.test(x.symbol)) || null;
}

async function bybit() {
  let err;
  for (const u of URLS) {
    try {
      const r = await fetch(u, { headers: { 'user-agent': 'Mozilla/5.0', accept: 'application/json' } });
      if (!r.ok) throw new Error(u + ' → HTTP ' + r.status);
      const s = findSym(await r.json());
      if (!s || !Array.isArray(s.sessions)) throw new Error(u + ' → нет ' + SYMBOL);
      return s;
    } catch (e) { err = e; console.log('bybit:', e.message); }
  }
  throw err;
}

const fmt = ms => new Date(ms).toLocaleString('ru-RU', { timeZone: process.env.TZ_USER || 'America/Montevideo', weekday: 'short', hour: '2-digit', minute: '2-digit' });

async function tg(method, body) {
  const r = await fetch('https://api.telegram.org/bot' + TOKEN + '/' + method, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}) });
  return r.json();
}

const sym = await bybit();
const st = M.status(sym.sessions, now);
const market = {
  symbol: SYMBOL, updated: now, tzOffsetH: M.serverOffsetH(now), enable: sym.enable,
  sessions: sym.sessions.map(s => ({ day: s.day, tradeSessions: s.tradeSessions || [] })),
  status: st,
};
fs.writeFileSync('site/market.json', JSON.stringify(market));
console.log('status:', JSON.stringify(st), st.open ? 'закрытие ' + fmt(st.closeAt) : 'открытие ' + (st.openAt ? fmt(st.openAt) : '—'));

if (!TOKEN) { console.log('TG_TOKEN не задан — Telegram пропускаю'); process.exit(0); }

fs.mkdirSync('state', { recursive: true });
let state = {};
try { state = JSON.parse(fs.readFileSync(STATE, 'utf8')); } catch { /* первый запуск */ }
state.sent = (state.sent || []).filter(k => +k > now - 7 * 864e5);

// чат: из сообщений боту (getUpdates хранит их сутки) — найденный запоминаем
if (!state.chatId) {
  const u = await tg('getUpdates', {});
  const msg = (u.result || []).map(x => x.message || x.edited_message).filter(Boolean).pop();
  if (msg) {
    state.chatId = msg.chat.id;
    await tg('sendMessage', { chat_id: state.chatId, text: '✅ GOLD PROP подключён. Буду предупреждать, когда до закрытия рынка золота на Bybit останется около часа.' });
    console.log('чат найден');
  } else console.log('чат не найден: напишите боту любое сообщение');
}

if (state.chatId && st.open && st.closeAt - now <= WARN_MIN * 60e3 && !state.sent.includes(String(st.closeAt))) {
  const text = '⏰ Рынок золота (XAUUSD.s) на Bybit закроется через ' + M.left(st.closeAt - now) + ' — в ' + fmt(st.closeAt) + '.\n' +
    (st.openAt ? 'Откроется ' + fmt(st.openAt) + (st.longBreak ? ' — перерыв длинный (выходные или праздник), позиции останутся открытыми на всё это время.' : '.') : 'Время открытия Bybit не сообщает.');
  const r = await tg('sendMessage', { chat_id: state.chatId, text });
  if (r.ok) { state.sent.push(String(st.closeAt)); console.log('отправлено'); } else console.log('telegram:', JSON.stringify(r));
}

fs.writeFileSync(STATE, JSON.stringify(state));
