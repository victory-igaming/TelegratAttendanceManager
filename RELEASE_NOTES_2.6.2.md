# Telegram Attendance Manager v2.6.2

## Attendance timing and connection-delay fix

This release fixes attendance records being shifted forward when Telegram, PostgreSQL, the session store, or network verification is slow.

### What changed

- Telegram attendance actions now use the Telegram message event timestamp as the action time. A button tapped at 12:26 can therefore be recorded at 12:26 even if the server does not finish processing until 12:28.
- Mini App actions capture the HTTP request arrival time before PostgreSQL-backed session middleware and use that time for shift/break records.
- Start Shift, End Shift, Start Break, and End Break all accept and persist the trusted action timestamp.
- Ending a shift closes an active break with the same action timestamp, preventing extra break minutes from being added while the server is delayed.
- Telegram status/menu calculations use the timestamp of the user's message, so a delayed status response does not silently add processing-delay minutes.
- Mini App action responses calculate status at request-arrival time for the same reason.
- Telegram messages from the same user are serialized to prevent slow asynchronous handlers from completing attendance actions out of order.
- Telegram profile-photo refresh is non-blocking and can no longer delay an attendance action.
- Polling defaults are reduced to a 300 ms interval with a 20 second long-poll timeout. Both values are configurable.
- Group sync no longer stops and restarts a healthy polling loop.
- Department break-menu generation no longer runs a separate break-count query for every break type.
- Office network settings and network rows are loaded in parallel.
- PostgreSQL connection/query timeouts are bounded and configurable.
- Daily and monthly reports now treat a completed break's stored duration as authoritative and use one consistent rule for active-break display.

### Diagnostics

Settings -> Bot now includes Connection diagnostics with:

- PostgreSQL ping latency and timeout settings
- Telegram mode and polling state
- Telegram message delivery lag
- Per-user queue wait
- Server processing time
- Maximum observed lag/queue wait
- Last polling error

The server also logs API requests taking 5 seconds or longer with a `SLOW` warning. Attendance audit entries contain `actionAt`, `processedAt`, and `processingDelayMs` so delayed processing can be verified after the fact.

### Environment options

```env
TELEGRAM_POLL_INTERVAL_MS=300
TELEGRAM_POLL_TIMEOUT_SECONDS=20
TELEGRAM_SLOW_UPDATE_MS=5000
DB_CONNECTION_TIMEOUT_MS=5000
DB_QUERY_TIMEOUT_MS=20000
```

### Database migration

No database schema migration is required for v2.6.2.

### Production checks

Only one process should poll a Telegram bot token. If multiple PM2/Node instances use polling with the same token, Telegram can report polling conflicts and updates may be delayed. Check Settings -> Bot -> Connection diagnostics and the server log for polling errors.

For a stable public HTTPS endpoint, webhook mode is also supported and avoids long-poll ownership conflicts.
