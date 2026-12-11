// Данные пользователя живут на сервере. До запуска калькулятора берём их с сервера в localStorage этого браузера,
// а каждую запись калькулятора отправляем обратно (пачкой через секунду). Не вошли — на страницу входа.
(function () {
  var x = new XMLHttpRequest();
  try { x.open('GET', '/api/data', false); x.send(); } catch (e) { x = null; }
  if (!x || x.status === 401) { location.replace('/login'); throw new Error('login'); }
  if (x.status !== 200) { document.write('<p style="font:16px system-ui;padding:24px">Сервер не отвечает. Обновите страницу.</p>'); throw new Error('offline'); }
  var res = JSON.parse(x.responseText), ls = window.localStorage, proto = Storage.prototype;
  window.GPUser = { id: res.id, login: res.login };
  var setI = proto.setItem, remI = proto.removeItem;
  // в этом браузере — только данные вошедшего: чужие (прошлого пользователя) стираем
  ls.clear();
  for (var k in res.data) setI.call(ls, k, res.data[k]);

  var set = {}, del = {}, timer = null;
  function flush(beacon) {
    clearTimeout(timer); timer = null;
    var b = { set: set, del: Object.keys(del) };
    if (!Object.keys(set).length && !b.del.length) return;
    set = {}; del = {};
    var json = JSON.stringify(b);
    if (beacon && navigator.sendBeacon) navigator.sendBeacon('/api/data', new Blob([json], { type: 'application/json' }));
    else fetch('/api/data', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: json, keepalive: json.length < 60000, credentials: 'same-origin' })
      .then(function (r) { if (r.status === 401) location.replace('/login'); })
      .catch(function () { for (var k in b.set) if (!(k in set)) set[k] = b.set[k]; b.del.forEach(function (k) { if (!(k in set)) del[k] = 1; }); timer = setTimeout(flush, 5000); });
  }
  var later = function () { if (!timer) timer = setTimeout(flush, 800); };
  proto.setItem = function (k, v) { setI.call(this, k, v); if (this === ls) { k = String(k); set[k] = String(v); delete del[k]; later(); } };
  proto.removeItem = function (k) { remI.call(this, k); if (this === ls) { k = String(k); del[k] = 1; delete set[k]; later(); } };
  addEventListener('pagehide', function () { flush(true); });
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'hidden') flush(true); });

  window.GPLogout = function () {
    flush();
    fetch('/api/logout', { method: 'POST', credentials: 'same-origin' }).finally(function () { ls.clear(); location.replace('/login'); });
  };
  // строка вверху: кто вошёл и выход
  addEventListener('DOMContentLoaded', function () {
    var bar = document.createElement('div');
    bar.className = 'gp-user';
    bar.innerHTML = '<span>👤 <b></b> · ID <b></b></span><button type="button">Выйти</button>';
    bar.querySelectorAll('b')[0].textContent = res.login || 'Telegram';
    bar.querySelectorAll('b')[1].textContent = res.id;
    bar.querySelector('button').onclick = window.GPLogout;
    var st = document.createElement('style');
    st.textContent = '.gp-user{display:flex;justify-content:flex-end;align-items:center;gap:10px;padding:6px 14px;font:500 12.5px/1.3 system-ui;color:#9a937f}.gp-user b{color:#e8dfc4;font-weight:600}.gp-user button{padding:3px 10px;border-radius:999px;border:1px solid #3a352a;background:transparent;color:#cfc6ad;font:inherit;cursor:pointer}';
    document.head.appendChild(st);
    document.body.prepend(bar);
  });
})();
