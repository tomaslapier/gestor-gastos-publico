# Gestor de gastos

App web para llevar gastos, ingresos y transferencias en pesos y dólares, con un bot
de Telegram que carga movimientos escritos o por audio ("5 lucas de nafta con el banco").

Incluye la app (Node + PostgreSQL) y el bot (un flujo de n8n que usa Gemini).
Está pensado para Argentina: ARS y USD, y habla en español rioplatense.

## Qué necesitás

- Un equipo que quede prendido (mini PC, servidor, Raspberry Pi de 64 bits) con
  [Docker](https://docs.docker.com/engine/install/) y unos 2 GB de RAM libres.
- Para el bot:
  - Un bot de Telegram: escribile a [@BotFather](https://t.me/BotFather), mandá `/newbot` y copiá el token.
  - Tu ID de Telegram: te lo dice [@userinfobot](https://t.me/userinfobot).
  - Una clave de Gemini: se crea en [Google AI Studio](https://aistudio.google.com/apikey).

## Instalación

```sh
git clone https://github.com/tomaslapier/gestor-gastos-publico.git
cd gestor-gastos-publico
cp .env.example .env
nano .env          # completá los datos
./instalar.sh
```

Abrí `http://IP-DE-TU-EQUIPO:8090`. Desde **Ajustes** cambiá las cuentas y categorías
de ejemplo por las tuyas. La categoría `Tarjeta` se usa para las cuotas: no le cambies el nombre.

En el celular podés usar "Agregar a la pantalla de inicio".

## Importante: seguridad

- **La app no tiene usuario ni contraseña.** Usala solo en tu red de casa o por una VPN
  (por ejemplo Tailscale). No abras el puerto a internet.
- El bot solo responde a los IDs que pongas en `TELEGRAM_USER_IDS`.
- Lo que le escribís o decís al bot, junto con los nombres de tus cuentas, saldos y
  últimos movimientos, se envía a Google (Gemini) para interpretarlo.
- n8n queda accesible solo desde el propio equipo (`http://localhost:5678`).

## Mantenimiento

- Cambiaste el `.env` o actualizaste con `git pull`: corré `./instalar.sh` de nuevo.
- Respaldo de los datos: `docker compose exec -T postgres pg_dump -U finanzas finanzas > respaldo.sql`
- La contraseña de la base queda fija en la primera instalación.

## Licencia

MIT: podés usarlo, modificarlo y compartirlo.
