# Telegram Attendance Manager v2 — Deployment Guide

## 1. Rotate the old repository credentials first

The original repository contained a tracked `.env` file. Treat every value that was stored there as compromised, even after removing the file:

- Change the PostgreSQL password.
- Revoke and regenerate the SMTP/Gmail application password.
- Replace the session secret.
- Replace all administrator passwords.
- Rotate the Telegram bot token if it was ever placed in that file.
- Purge the old `.env` object from Git history before making the repository public again.

This upgraded package does not contain the old `.env` file.

## 2. Requirements

- Node.js 24
- PostgreSQL
- A public HTTPS domain for the Telegram Mini App
- A Telegram bot created through BotFather
- A static office public IP or trusted CIDR range when network enforcement is required

## 3. Environment configuration

Windows users should also read `WINDOWS_SETUP.md` or run `START_DOCKER_WINDOWS.cmd`.

Copy `.env.example` to `.env` on the server and replace every placeholder.

Important settings:

- `DATABASE_URL`: PostgreSQL connection string.
- `SESSION_SECRET`: At least 32 random characters.
- `ACCESS_USERS`: Admin credentials in `(username,password)` format.
- `BOT_TOKEN`: Telegram BotFather token. Leave blank until a real token is available; placeholder values must not be used.
- `TELEGRAM_MODE`: `polling` for one local/private instance, or `webhook` for production.
- `TELEGRAM_WEBHOOK_SECRET`: A long random value used to authenticate Telegram webhook requests.
- `MINI_APP_URL`: Public HTTPS URL ending in `/attendance`.
- `TRUST_PROXY`: Exact number of trusted proxies in front of Express. Usually `1` for a single Nginx/Cloudflare-compatible origin proxy setup. Do not enable broad forwarded-header trust without controlling the proxy path.
- `RUN_SCHEDULER`: Enable on only one replica to avoid duplicate reports.

## 4. Install, migrate, test, and build

```bash
npm ci
npm run db:migrate
npm run check
npm test
npm run build
```

The migration upgrades the original schema in place, preserves legacy breaks, adds shift/workstation/network tables, creates the default Smoke Break, and safely closes older duplicate active breaks if the legacy application created them.

Take a PostgreSQL backup before applying it to production.


## Docker Compose option

The included `docker-compose.yml` starts PostgreSQL 18 and the application together. Define at least these values before running it:

Linux/macOS:

```bash
export POSTGRES_PASSWORD='replace-with-a-long-random-password'
export SESSION_SECRET='replace-with-at-least-32-random-characters'
export ACCESS_USERS='(admin,replace-with-a-strong-password)'
docker compose up --build
```

Windows Command Prompt: copy `.env.example` to `.env`, replace the required placeholders, then run `docker compose up --build`. Do not use the Unix `export` or `cp` commands in Command Prompt.

The application container runs the reviewed migration at startup. Use only one migrating application replica and take a database backup before upgrading an existing installation.

## 5. Start the application

```bash
NODE_ENV=production npm start
```

With PM2:

```bash
pm2 start dist/index.cjs --name telegram-attendance-manager
pm2 save
```

Health endpoint:

```text
GET /api/health
```

## 6. Configure the Mini App

1. Deploy the application using HTTPS.
2. Sign in to the admin dashboard.
3. Open **Settings → Policy**.
4. Set the Mini App URL to `https://your-domain.example/attendance`.
5. Keep network enforcement disabled until at least one correct office CIDR is configured and tested.
6. Restart the process after changing the bot token, because the Telegram client is created during application startup.

## 7. Configure office networks safely

Open **Settings → Networks** and enter the public egress address seen by the attendance server.

Examples:

```text
203.0.113.25/32
2001:db8:1234::/48
```

Do not enter a private Wi-Fi address such as `192.168.1.10/24` when the server is hosted on the public internet. The hosted server normally sees the office router's public egress IP, not the device's private LAN address.

After confirming the CIDR from an office device, enable **Require approved office network**.

## 8. Personal employees

Open **Employees** and create or approve each employee:

- Assign a unique employee code.
- Set the real employee name and department.
- Add their personal Telegram numeric user ID when they use their own Telegram account.
- Activate the employee.

New Telegram identities discovered by the bot are inactive until an administrator approves them.

## 9. Shared sales computers / Telegram accounts

For each shared computer:

1. Open **Settings → Workstations**.
2. Create a workstation such as `Sales PC 01`.
3. Enter the Telegram numeric user ID signed in on that computer.
4. Create every real employee in **Employees** and set a private 4–12 digit PIN.
5. The employee opens the Mini App, enters their code and PIN, and starts their shift.
6. The workstation remains bound to that real employee until End Shift.

The database prevents two employees from occupying one workstation and prevents one employee from having two simultaneous shifts.

## 10. Break policy

Open **Settings → Policy** to configure the total allowance per shift, for example 60 minutes.

Open **Settings → Breaks** to configure:

- Recommended/max duration
- Maximum uses per shift
- Whether the break consumes the shared allowance

The default Smoke Break is 10 minutes, up to three times per shift, and counts toward the shared allowance.

## 11. Telegram webhook mode

Use webhook mode on a stable HTTPS deployment. Configure Telegram to send updates to:

```text
https://your-domain.example/api/telegram/webhook
```

When calling Telegram's `setWebhook`, pass the same secret stored in `TELEGRAM_WEBHOOK_SECRET` as `secret_token`. The application rejects webhook requests without the matching `X-Telegram-Bot-Api-Secret-Token` header.

Do not run polling and webhook delivery at the same time.

## 12. Reports

The dashboard provides shift history and an Excel export containing two sheets:

- Shifts
- Breaks

Scheduled reports can be sent to configured Telegram IDs and email addresses. Run the scheduler on one application replica only.

## 13. Production checks

Before allowing employees to use the system:

- Confirm `/api/health` works through HTTPS.
- Confirm the admin session cookie is secure.
- Test Start Shift from office Wi-Fi.
- Confirm Start Shift is rejected from mobile data when network enforcement is enabled.
- Test a personal Telegram employee.
- Test a shared workstation employee code/PIN flow.
- Test Smoke Break limits and total allowance overage.
- Export and inspect the Excel report.
- Test database backup and restore.
