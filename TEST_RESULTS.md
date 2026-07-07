# Release Test Results

Release: **Telegram Attendance Manager 2.0.6**  
Verification date: **2026-07-04**

## Commands executed

```text
npm ci --no-audit --no-fund
npm run check
npm test
npm run build
npm audit --omit=dev
npm audit
npm prune --omit=dev
node --check dist/index.cjs
```

## Results

- Clean installation from the public npm registry: passed.
- TypeScript: passed with zero errors.
- Automated tests: 13 passed, 0 failed.
- Telegram client named-export constructor regression test: passed.
- Legacy database upgrade: passed.
- Empty-database installation: passed.
- Attendance state machine: passed.
- Smoke-break occurrence limit and shared allowance accounting: passed.
- Office-network rejection and IPv4/IPv6 CIDR handling: passed.
- PIN hashing and Telegram Mini App signature/expiry validation: passed.
- Excel workbook structure: passed.
- Express 5 production SPA fallback: passed.
- Production client/server build: passed.
- Dependency audit: 0 known vulnerabilities, including development dependencies.
- Production dependency pruning: passed.
- Compiled `dist/index.cjs` JavaScript syntax check: passed.
- Production bundle uses the constructible named `TelegramBot` export: passed.
- Optional Telegram and SMTP credentials are blank by default: passed.
- Telegram initialization failure is non-fatal to the web dashboard: implemented and build-verified.

## Windows Docker evidence

The user-supplied Windows Docker log independently confirmed:

- Docker image build completed.
- PostgreSQL 18 initialized successfully.
- Database health check passed.
- Reviewed database migration completed.

The remaining runtime failure in 2.0.4 was isolated to Telegram CommonJS/ESM interop and is corrected in 2.0.6.

## External integration boundary

Real Telegram delivery, SMTP delivery, the production reverse proxy, the real office public IP, and the production PostgreSQL host require private credentials and infrastructure. They were not marked as live-tested. Follow `DEPLOYMENT.md` before employee rollout.
