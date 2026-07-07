# Windows 10/11 Setup

Choose **one** method. Docker is the easiest because it installs PostgreSQL and Node dependencies inside containers.

## Option A — Docker Desktop (recommended)

1. Start Docker Desktop and wait until it says the engine is running.
2. Open Command Prompt in this project directory.
3. Create the environment file:

```bat
copy .env.example .env
notepad .env
```

4. At minimum, replace these placeholders in `.env`:

```env
POSTGRES_PASSWORD=use-a-long-random-database-password
SESSION_SECRET=use-at-least-32-random-characters
ACCESS_USERS=(admin,use-a-strong-admin-password)
```

For a dashboard-only local test, these may temporarily remain blank:

```env
BOT_TOKEN=
MINI_APP_URL=
SMTP_HOST=
SMTP_USER=
SMTP_PASS=
SMTP_FROM=
```

5. Validate and start:

```bat
docker compose config
docker compose up --build
```

6. Open `http://localhost:3000`.

Do not run `npm install` when using Docker. The Docker image installs dependencies itself.

## Option B — Local Node.js

Requirements: Node.js 24 and PostgreSQL installed locally.

```bat
node -v
npm -v
npm ping
npm cache verify
if exist node_modules rmdir /s /q node_modules
npm ci --no-audit --no-fund --progress=false --loglevel=verbose
npm run db:migrate
npm run check
npm test
npm run build
npm start
```

If `npm ping` fails, inspect your proxy/VPN/firewall and verify that the registry is:

```bat
npm config get registry
npm config set registry https://registry.npmjs.org/
```

Do not delete `package-lock.json`; `npm ci` depends on it.

## Telegram limitation during local testing

The dashboard can run on `http://localhost:3000`, but Telegram Mini Apps require a public HTTPS address. Leave `MINI_APP_URL` empty until the application is exposed through an HTTPS domain or a trusted tunnel.


## Registry troubleshooting

Version 2.0.3 and newer remove private build-environment registry URLs from `package-lock.json` and force the public npm registry. Older packages that stall on an inaccessible private registry should be replaced with the latest release.

## v2.0.3 Docker build fix

This release keeps optional dependencies during the build so Rollup can install its Linux native package. Do not add `--omit=optional` to the build-stage `npm ci` command.


## v2.0.6 PostgreSQL 18 volume fix

PostgreSQL 18 stores cluster data beneath `/var/lib/postgresql/18/docker`. The Compose volume therefore mounts the parent directory `/var/lib/postgresql`.

For a failed fresh installation created by v2.0.3, remove the unused volume once before starting v2.0.6:

```bat
docker compose down -v --remove-orphans
docker compose up --build
```

`down -v` deletes the database volume. Do not use it after real attendance data has been stored; back up or migrate the database instead.
