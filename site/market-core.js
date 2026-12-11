// Расписание торгов золота Bybit TradFi (XAUUSD.s) → «рынок открыт / закрыт, до чего сколько».
// Один и тот же код у робота (GitHub Actions, Node) и в приложении (браузер).
// sessions — как отдаёт Bybit: [{ day: 'Mon', tradeSessions: ['01:01-23:58'] }, ...], время — серверное (UTC+offset).
(function (root) {
  const DAYS = { Sun: 0, Mon: 1, Tue: 2, Tues: 2, Wed: 3, Thu: 4, Thur: 4, Thurs: 4, Fri: 5, Sat: 6 };

  // Время сервера MT5 у Bybit: UTC+2 зимой и UTC+3 летом — переход вместе с США
  // (2-е воскресенье марта — 1-е воскресенье ноября). Проверено 11.12.2026: 15:04 UTC = 17:04 на сервере.
  function serverOffsetH(ms) {
    const d = new Date(ms), y = d.getUTCFullYear();
    const nthSunday = (month, n) => { const first = new Date(Date.UTC(y, month, 1)); return 1 + ((7 - first.getUTCDay()) % 7) + 7 * (n - 1); };
    const start = Date.UTC(y, 2, nthSunday(2, 2), 7);    // 2:00 в Нью-Йорке = 7:00 UTC
    const end = Date.UTC(y, 10, nthSunday(10, 1), 6);    // 2:00 летнего = 6:00 UTC
    return ms >= start && ms < end ? 3 : 2;
  }

  // Интервалы торговли (UTC, мс) на ближайшие 9 дней вокруг now
  function intervals(sessions, now) {
    const off = serverOffsetH(now) * 3600e3;
    const srv = new Date(now + off);
    const day0 = Date.UTC(srv.getUTCFullYear(), srv.getUTCMonth(), srv.getUTCDate());   // полночь сервера в «серверных» мс
    const out = [];
    for (let k = -1; k < 9; k++) {
      const base = day0 + k * 864e5, wd = new Date(base).getUTCDay();
      for (const s of sessions || []) {
        if (DAYS[s.day] !== wd) continue;
        for (const r of s.tradeSessions || []) {
          const m = /^(\d{1,2}):(\d{2})-(\d{1,2}):(\d{2})$/.exec(r);
          if (!m) continue;
          const a = base + (+m[1] * 60 + +m[2]) * 60e3, b = base + (+m[3] * 60 + +m[4]) * 60e3 + (+m[3] * 60 + +m[4] <= +m[1] * 60 + +m[2] ? 864e5 : 0);
          out.push([a - off, b - off]);
        }
      }
    }
    out.sort((x, y) => x[0] - y[0]);
    // слить соседние (сессия до 24:00 и следующая с 00:00)
    const merged = [];
    for (const iv of out) { const l = merged[merged.length - 1]; if (l && iv[0] <= l[1] + 60e3) l[1] = Math.max(l[1], iv[1]); else merged.push(iv.slice()); }
    return merged;
  }

  // { open, closeAt, openAt, weekend } — weekend: следующее открытие позже чем через 6 часов после закрытия
  function status(sessions, now) {
    const iv = intervals(sessions, now);
    const cur = iv.find(x => x[0] <= now && now < x[1]);
    if (cur) {
      const next = iv.find(x => x[0] >= cur[1]);
      return { open: true, closeAt: cur[1], openAt: next ? next[0] : null, longBreak: !next || next[0] - cur[1] > 6 * 3600e3 };
    }
    const next = iv.find(x => x[0] > now);
    return { open: false, closeAt: null, openAt: next ? next[0] : null, longBreak: false };
  }

  function left(ms) {
    if (!(ms > 0)) return '0 мин';
    const m = Math.round(ms / 60e3), d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60), mm = m % 60;
    return (d ? d + ' д ' : '') + (d || h ? h + ' ч ' : '') + mm + ' мин';
  }

  const api = { serverOffsetH, intervals, status, left };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.MarketCore = api;
})(typeof self !== 'undefined' ? self : this);
