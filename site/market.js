// Таймер рынка в приложении: market.json кладёт робот (расписание прямо с Bybit), отсчёт считается здесь каждые 30 секунд.
// За 60 минут до закрытия — красная плашка и окно (и уведомление, если приложение открыто и уведомления разрешены).
(function () {
  if (!window.MarketCore) return;
  const M = window.MarketCore, WARN = 60 * 60e3;
  let data = null, warned = '';

  const pill = document.createElement('div');
  pill.className = 'mkt-pill';
  pill.hidden = true;
  const css = document.createElement('style');
  css.textContent = '.mkt-pill{position:sticky;top:0;z-index:40;display:flex;align-items:center;justify-content:center;gap:8px;padding:8px 12px;padding-top:max(8px,env(safe-area-inset-top));font:600 13px/1.3 var(--font-ui,system-ui);background:var(--surface-2,#1b1a17);color:var(--text,#eee);border-bottom:1px solid var(--line,#333)}' +
    '.mkt-pill .dot{width:8px;height:8px;border-radius:50%;background:#2fbf71}.mkt-pill.closed .dot{background:#888}.mkt-pill.soon{background:#5a1210;color:#fff}.mkt-pill.soon .dot{background:#ff4d3d;animation:mktb 1s infinite}' +
    '@keyframes mktb{50%{opacity:.2}}.mkt-pill small{font-weight:500;opacity:.75}';
  document.head.appendChild(css);
  document.body.prepend(pill);

  const fmt = ms => new Date(ms).toLocaleString('ru-RU', { weekday: 'short', hour: '2-digit', minute: '2-digit' });

  function popup(text) {
    const ov = document.createElement('div');
    ov.className = 'nd-overlay';
    ov.innerHTML = '<div class="nd-popup nd-err"><div class="nd-pi">⏰</div><h3>Рынок скоро закроется</h3><div class="nd-pmsg"></div><div class="nd-pdis">Нажмите, чтобы закрыть</div></div>';
    ov.querySelector('.nd-pmsg').textContent = text;
    ov.addEventListener('click', () => ov.remove());
    document.body.appendChild(ov);
  }

  function tick() {
    if (!data) return;
    const now = Date.now(), st = M.status(data.sessions, now);
    pill.hidden = false;
    if (st.open) {
      const left = st.closeAt - now, soon = left <= WARN;
      pill.className = 'mkt-pill' + (soon ? ' soon' : '');
      pill.innerHTML = '<span class="dot"></span>Золото Bybit: до закрытия рынка ' + M.left(left) + ' <small>(' + fmt(st.closeAt) + (st.longBreak ? ', до ' + fmt(st.openAt) : '') + ')</small>';
      if (soon && warned !== String(st.closeAt)) {
        warned = String(st.closeAt);
        const text = 'Золото на Bybit закроется через ' + M.left(left) + ' (' + fmt(st.closeAt) + ').' + (st.longBreak && st.openAt ? ' Откроется ' + fmt(st.openAt) + ' — позиции простоят всё это время.' : '');
        popup(text);
        if ('Notification' in window && Notification.permission === 'granted' && navigator.serviceWorker) {
          navigator.serviceWorker.ready.then(r => r.showNotification('⏰ Рынок скоро закроется', { body: text, tag: 'mkt' })).catch(() => {});
        }
      }
    } else {
      pill.className = 'mkt-pill closed';
      pill.innerHTML = '<span class="dot"></span>Рынок золота на Bybit закрыт' + (st.openAt ? ' · откроется через ' + M.left(st.openAt - now) + ' <small>(' + fmt(st.openAt) + ')</small>' : '');
    }
  }

  async function load() {
    try {
      const r = await fetch('market.json?t=' + Date.now(), { cache: 'no-store' });
      if (r.ok) { const j = await r.json(); if (Array.isArray(j.sessions)) data = j; }
    } catch (e) { /* нет сети — считаем по прошлому расписанию */ }
    tick();
  }
  load();
  setInterval(tick, 30e3);
  setInterval(load, 10 * 60e3);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
})();
