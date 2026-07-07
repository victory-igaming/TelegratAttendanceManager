# TelegramAttendanceManager

TelegramAttendanceManager is a React + Vite frontend with a TypeScript/Express backend, Drizzle ORM, and PostgreSQL.

This remake is structured to run directly on Node.js without Docker. Docker files are kept only as optional deployment helpers in `optional-docker/`.

## Project structure

```text
TelegramAttendanceManager/
├── client/                 # React + Vite frontend
│   ├── public/
│   ├── src/
│   ├── index.html
│   └── vite.config.ts
├── server/                 # TypeScript backend
│   ├── index.ts
│   ├── db.ts
│   ├── routes.ts
│   ├── attendance.ts
│   ├── bot.ts
│   ├── mail.ts
│   └── storage.ts
├── shared/                 # Shared schema/types/routes
│   ├── schema.ts
│   └── routes.ts
├── drizzle/
│   └── migrations/
├── script/
│   ├── build.ts
│   └── migrate.ts
├── package.json
├── drizzle.config.ts
├── tsconfig.json
├── .env.example
├── .env
└── optional-docker/
```

## Requirements

- Node.js 20+
- PostgreSQL
- Telegram bot token from BotFather

## Setup without Docker

```bash
npm install
cp .env.example .env
```

Edit `.env` and set:

```env
DATABASE_URL=postgresql://attendance:your-password@127.0.0.1:5432/attendance
SESSION_SECRET=replace-with-at-least-32-random-characters
ACCESS_USERS=(admin,replace-with-a-strong-password)
BOT_TOKEN=your-telegram-bot-token
PORT=3000
APP_TIMEZONE=Asia/Colombo
```

Create your PostgreSQL database, then run:

```bash
npm run db:migrate
npm run dev
```

Open:

```text
http://127.0.0.1:3000
```

## Production build

```bash
npm run build
npm start
```

## Database commands

```bash
npm run db:migrate   # runs reviewed SQL migration from drizzle/migrations
npm run db:push      # pushes Drizzle schema changes
```

## Scripts

```json
{
  "dev": "cross-env NODE_ENV=development tsx server/index.ts",
  "build": "tsx script/build.ts",
  "start": "node dist/index.cjs",
  "db:push": "drizzle-kit push",
  "db:migrate": "tsx script/migrate.ts"
}
```

## Notes

- Do not run multiple Telegram polling instances with the same bot token, or Telegram will show polling conflict errors.
- For production HTTPS, webhook mode is recommended.
- Docker is optional only; use `optional-docker/` if you specifically want container deployment.
