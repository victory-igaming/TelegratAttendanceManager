# Telegram Attendance Manager v2

A TypeScript attendance platform built around Telegram, a secure Telegram Mini App, PostgreSQL, and a React administration dashboard.

## What v2 adds

- Start Shift and End Shift
- Meal, smoke, short, and custom break types
- A shared break allowance per shift
- Maximum occurrences per break type, such as three smoke breaks
- Automatic overage calculation and reporting
- Office IPv4/IPv6 CIDR verification
- Secure Telegram Mini App authentication
- Shared workstation Telegram accounts with real employee code/PIN verification
- One active employee per workstation and one active shift/break per employee
- Shift and break Excel reports
- Telegram update idempotency
- PostgreSQL-backed sessions
- Audit logs and reviewed database migration
- Masked bot/webhook secrets in the administration API

## Identity model

The employee is always the real person whose attendance is recorded. A personal Telegram account may map directly to an employee. A shared Telegram account is registered as a workstation; the employee on duty must verify with their employee code and private PIN before starting a shift.

## Important network limitation

Telegram callback messages do not contain the employee device IP address. When office-network enforcement is enabled, all attendance actions are performed through `/attendance`, the Telegram Mini App. The browser request reaches this server directly, allowing the trusted reverse proxy and application to validate the source address against configured office CIDRs.

See [DEPLOYMENT.md](DEPLOYMENT.md) for the full production procedure.


## Quick start

```bash
cp .env.example .env
# Fill every required value, then:
npm ci
npm run db:migrate
npm run check
npm test
npm run build
npm start
```

For a Docker-based installation, set `POSTGRES_PASSWORD`, `SESSION_SECRET`, and `ACCESS_USERS`, then run:

```bash
docker compose up --build
```

Use the Docker Compose defaults for local evaluation only. Production still requires HTTPS, rotated secrets, backups, a correctly configured reverse proxy, and the checks in `DEPLOYMENT.md`.

## Release verification

Version 2.0.6 is delivered with automated tests for the attendance state machine, smoke-break limits, shared allowance accounting, office CIDRs, Telegram Mini App authentication, migrations, Excel reports, and production SPA routing. See `IMPLEMENTATION_SUMMARY.md` for the exact scope and remaining production-only checks.


### PostgreSQL 18 Docker note

The Docker volume is mounted at `/var/lib/postgresql`, as required by the PostgreSQL 18 official image layout. For an unsuccessful fresh setup made with an older package, run `docker compose down -v --remove-orphans` once before starting this release. Do not remove volumes containing real data.
