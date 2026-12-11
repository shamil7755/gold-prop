# Калькулятор (../gold-prop-bybit.html) → site/index.html приложения: шапка для iPhone, установка, таймер рынка.
# Запуск: python build.py  (потом git commit + push — GitHub сам выложит сайт)
import pathlib, re
here = pathlib.Path(__file__).parent
src = (here.parent / 'gold-prop-bybit.html').read_text(encoding='utf-8-sig')

body = src.split('<body>', 1)[1]                       # у калькулятора своя обёртка head — заменяем на шапку приложения
body = re.sub(r'</body>\s*</html>\s*$', '', body)
body = re.sub(r'<title>.*?</title>\s*', '', body, count=1)
body = re.sub(r'<link rel="icon"[^>]*>\s*', '', body, count=1)

head = '''<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>GOLD PROP + Bybit</title>
<link rel="manifest" href="manifest.webmanifest">
<link rel="icon" href="icon-192.png">
<link rel="apple-touch-icon" href="apple-touch-icon.png">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="Gold Prop">
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
<meta name="theme-color" content="#110f0a">
<style>html{-webkit-text-size-adjust:100%}body{margin:0;padding-bottom:env(safe-area-inset-bottom)}</style>
</head>
<body>
'''
tail = '''
<script src="market-core.js"></script>
<script src="market.js"></script>
<script>if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(function () {});</script>
</body>
</html>
'''
(here / 'site' / 'index.html').write_text(head + body + tail, encoding='utf-8')
print('site/index.html:', len(head + body + tail), 'bytes')

# Версия для своего сервера (server/public): до калькулятора — sync.js (вход и данные пользователя с сервера)
import shutil
pub = here / 'server' / 'public'
pub.mkdir(exist_ok=True)
for f in ['market-core.js', 'market.js', 'sw.js', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'apple-touch-icon.png']:
    shutil.copy(here / 'site' / f, pub / f)
for f in ['sync.js', 'login.html']:
    shutil.copy(here / 'server' / f, pub / f)
shead = head.replace('<meta charset="utf-8">', '<meta charset="utf-8">\n<script src="sync.js"></script>', 1)
(pub / 'index.html').write_text(shead + body + tail, encoding='utf-8')
print('server/public/index.html готов')
