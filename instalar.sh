#!/bin/sh
# Instala o actualiza todo. Antes: cp .env.example .env  y completalo.
set -eu
cd "$(dirname "$0")"
[ -f .env ] || { echo "Falta el archivo .env (copiá .env.example y completalo)."; exit 1; }
grep -qE '^DB_PASSWORD=.+' .env || { echo "Completá DB_PASSWORD en .env"; exit 1; }
docker compose up -d --build
if grep -qE '^TELEGRAM_BOT_TOKEN=.+' .env; then
  echo "Configurando el bot (tarda un minuto)..."
  i=0
  until docker compose exec -T n8n wget -qO- http://127.0.0.1:5678/healthz/readiness >/dev/null 2>&1; do
    i=$((i+1)); [ $i -lt 90 ] || { echo "n8n no arrancó. Mirá: docker compose logs n8n"; exit 1; }
    sleep 2
  done
  docker compose exec -T n8n node /bot/configurar.js
  docker compose restart n8n
  echo "Bot listo: escribile en Telegram."
else
  echo "Sin TELEGRAM_BOT_TOKEN: se instaló solo la app."
fi
echo "App: http://localhost:8090 (o la IP de este equipo)"
