# Telegram Attendance Manager 2.0.6

## Runtime fixes

- Uses the named `TelegramBot` export so the production CommonJS bundle constructs the Telegram client correctly.
- Keeps the web dashboard online when Telegram initialization fails.
- Leaves optional Telegram and SMTP values blank in `.env.example`, preventing placeholder credentials from activating integrations.
- Adds a regression test confirming the Telegram client export is constructible.

## Upgrade from 2.0.4 or 2.0.5

Copy the existing `.env` file into this release, but leave `BOT_TOKEN` blank until a real BotFather token is available. Then run:

```bat
docker compose up -d --build --force-recreate
docker compose logs -f app
```
