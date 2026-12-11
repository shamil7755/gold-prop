#!/bin/sh
# Выкатить калькулятор на сервер: python build.py, затем sh server/deploy.sh (из папки app)
cd "$(dirname "$0")" && tar -cf - server.mjs public | ssh hyper2 'tar -xf - -C /mnt/different-project/gold-prop && systemctl restart gold-prop && systemctl is-active gold-prop'
