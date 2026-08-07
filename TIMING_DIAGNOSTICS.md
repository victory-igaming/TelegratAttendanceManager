# Timing and connection diagnostics

Use this after deploying v2.6.2 if a Telegram or Mini App action still takes a long time to answer.

## 1. Confirm the web server and PostgreSQL are responsive

From the server:

```bash
curl -sS -w '\nHTTP %{http_code} total=%{time_total}s\n' http://127.0.0.1:${PORT:-3000}/api/health
```

Expected: HTTP 200 and a low `database.latencyMs` value. A high value points to PostgreSQL/network load rather than Telegram delivery.

## 2. Open Settings -> Bot -> Connection diagnostics

Interpret the values as follows:

- **Last delivery lag high, DB ping low:** Telegram polling/webhook delivery problem, server internet problem, or more than one process polling the same bot token.
- **Delivery lag low, processing high:** application/database work is slow after the update reaches the server.
- **Queue wait high:** a previous action from that same Telegram user is still being processed. v2.6.2 preserves the original event timestamp and processes that user's events in order.
- **Last polling error contains conflict/409:** another process is calling Telegram `getUpdates` with the same bot token. Run exactly one polling bot process, or use webhook mode.
- **DB ping high or database Problem:** inspect PostgreSQL load, locks, connectivity, and connection count.

## 3. Check the server log

v2.6.2 emits warnings such as:

```text
[telegram] delayed update: 65000ms between Telegram event and server handling
[express] SLOW POST /api/attendance/end-break 200 in 12000ms
```

These identify whether the delay happens before the Telegram message reaches the process or inside an HTTP action.

## 4. Check PM2 for duplicate polling processes

```bash
pm2 list
pm2 logs --lines 200
```

If `TELEGRAM_MODE=polling`, only one running process should own the bot token. Do not run multiple PM2 cluster instances that all poll the same token.

## 5. Verify the recorded event time

Attendance audit entries now contain:

- `actionAt`: timestamp used for the attendance record
- `processedAt`: timestamp when server processing reached the audit write
- `processingDelayMs`: difference between them

For the example where End Meal Break is tapped at 12:26 but processing finishes at 12:28, the break end record should use 12:26 while the audit entry can show about 120000 ms of processing/delivery delay.

## Important boundary

For Telegram reply-keyboard actions, Telegram supplies a server-side message timestamp, so the system can preserve the button action time even when delivery is late.

For Mini App HTTP actions, v2.6.2 preserves the time the request first reaches this Node server, before session/database work. The server intentionally does not trust an arbitrary browser clock as an attendance timestamp. If the browser itself cannot send the request for two minutes because the device has no network, that unsent local click time cannot be securely reconstructed by the server.
