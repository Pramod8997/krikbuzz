# 10 — Reliability, Reconnection Storms, Database Overload & Operational Resilience

This document closes every remaining reliability gap around mass reconnections, PostgreSQL overload, infinite-loop data growth, Redis/AI blips, and memory leaks.

## 1. Reconnection Storm & Edge-Case Hardening

### 1.1 Bounded `pendingLiveQueue` (Prevents OOM During Slow Replay)
- During Phase 1 (`REPLAYING`) of the Buffer-Replay-Drain state machine, cap `socket.pendingLiveQueue` at `200` events.
- If a replay stalls long enough to exceed `200` queued live events, close the socket cleanly with code `4013` (`replay_overflow`) so the client reconnects fresh with its latest `lastSeq`—never allow unbounded per-socket memory growth.

### 1.2 Replay Cache-First + Single-Flight Coalescing
- **Primary path:** Serve `/ws?matchId=<id>&since=<seq>` and `GET /api/matches/:id/balls?since=<seq>` from the Redis Sorted Set ring buffer `krikbuzz:match:<id>:<epoch>:balls` (`ZRANGEBYSCORE` with `since + 1` to `+inf`).
- **Cache-miss stampede protection (Single-Flight):** If Redis is empty (e.g., fresh restart) and 50+ clients reconnect simultaneously with `?since=0`, coalesce concurrent Postgres `SELECT * FROM balls` queries per `(matchId, matchEpoch)` using an in-memory `Map<string, Promise<BallRow[]>>` so **only 1 SQL query hits PostgreSQL**, hydrates Redis, and resolves all 50 waiting connections together.

### 1.3 Missed `commentary_update` Reconciliation on Reconnect
- Because AI commentary arrives ~500–1200ms *after* a ball, a fan who disconnects right after receiving `seq = 18` (with fallback commentary) and reconnects with `since = 18` would miss the `commentary_update` for `seq = 18`.
- **Fix:** Whenever a ball's AI commentary is updated in Postgres, ALSO update that ball's member in the Redis ring buffer, and on reconnect replay include the latest commentary for `seq = since` (if `since > 0`) as a `commentary_update` frame right before `replay_complete`.

### 1.4 Client-Side Reconnect & Flap Protection (`apps/web`)
- **Exponential Backoff + Full Jitter:** `delay = Math.floor(Math.random() * Math.min(15_000, 500 * 2 ** attempt))` (min `250ms`). Reset `attempt = 0` only after the socket stays open for `>= 5 seconds` (prevents tight reconnect loops on immediate server-side closes).
- **Visibility & Network Hooks:**
  - Listen to `window.addEventListener("online", ...)` and `document.addEventListener("visibilitychange", ...)` (when tab returns to foreground) to trigger immediate health check / reconnect if the socket dropped while the phone screen was locked.
  - On `online`, verify socket liveness with an application-level `ping` frame; if no `pong` within `2500ms`, force-close and reconnect (catches silent iOS/Android half-open TCP sockets!).
- **No Unmounted / StrictMode Leaks:** Store the WS manager outside React component lifecycles (module-level singleton in Zustand store).

## 2. PostgreSQL Overload & Connection Pool Protection

### 2.1 Strict Connection Pool Budgets & Timeouts
- PostgreSQL default `max_connections` is `100`. With 2 Fastify instances (`api-1`, `api-2`), configure `pg.Pool` explicitly:
  - `max: 15` per API instance (total 30 connections, leaving 70 headroom for migrations, admin, and tests).
  - `idleTimeoutMillis: 30_000`
  - `connectionTimeoutMillis: 3_000` (fail fast with `503` instead of hanging HTTP requests forever).
  - Session-level `statement_timeout = '5000ms'` and `lock_timeout = '2000ms'` on every pool connection so a stuck transaction can NEVER wedge the entire database.

### 2.2 Hot Read Caching (Eliminating Read Amplification)
Never let `GET /api/matches` or `GET /api/matches/:id/leaderboard` run heavy `GROUP BY` / `SUM` queries on PostgreSQL per request:
- **Match Summary (`GET /api/matches`):** Cache serialized JSON in Redis (`krikbuzz:cache:matches`, TTL `5s`, explicitly invalidated/updated on every ball commit).
- **Leaderboard (`GET /api/matches/:id/leaderboard`):** Cache serialized JSON in Redis (`krikbuzz:cache:leaderboard:<id>:<epoch>`, TTL `10s`, explicitly rebuilt once per completed over right after prediction scoring).
- **Recent Chat (`GET /api/matches/:id/chat`):** Maintain a Redis List `krikbuzz:cache:chat:<id>` (`LPUSH` + `LTRIM 0 49`) so opening the chat tab hits Redis in `< 1ms` instead of scanning `chat_messages`.
- **Ask the Match Fact Sheet:** Cache the computed `MatchFactSheet` JSON in Redis keyed by `krikbuzz:factsheet:<id>:<epoch>:<lastSeq>` (TTL `60s`) so concurrent questions during the same ball never re-query and re-reduce all balls from Postgres.

### 2.3 Infinite Demo Loop Retention & Table Bloat Prevention
Because the `demo` match loops forever (1 ball every 2.5s = ~34,560 balls/day):
- Whenever `match_epoch` increments on loop restart, run an async background prune keeping only the **last 3 epochs** for `demo`:
  - `DELETE FROM balls WHERE match_id = 'demo' AND match_epoch < $1 - 2`
  - `DELETE FROM predictions WHERE match_id = 'demo' AND match_epoch < $1 - 2`
  - `DELETE FROM chat_messages WHERE match_id = 'demo' AND match_epoch < $1 - 2`
  - `DELETE FROM innings_summaries WHERE match_id = 'demo' AND match_epoch < $1 - 2`
- Also delete expired Redis ring-buffer keys for epochs `< currentEpoch - 2`. This guarantees disk, RAM, and index sizes stay constant forever.

### 2.4 Non-Overlapping Simulator Scheduling
- NEVER use `setInterval` for the demo simulator (if a DB commit or GC pause takes >2.5s, `setInterval` stacks overlapping ticks and causes lock contention).
- ALWAYS use a **recursive `setTimeout`** loop: finish committing and publishing the current ball -> measure elapsed time -> schedule the next tick for `Math.max(200, intervalMs - elapsed)`.

## 3. Dependency Fault Tolerance (Redis, Gemini & Web Push)

### 3.1 Redis Disconnect Resilience
- Configure `ioredis` with `maxRetriesPerRequest: 2`, `enableReadyCheck: true`, and reconnect backoff (`Math.min(times * 200, 3000)`).
- If Redis is temporarily unreachable:
  - `GET /api/health` reports `redis: "degraded"` (returns `200` if Postgres is healthy, or `503` if Postgres is down).
  - Read caches gracefully fall back to PostgreSQL (with single-flight coalescing).
  - Ball broadcasts fall back to local-instance WS fan-out so connected fans on that node still see live balls.
  - Chat rate limiter falls back to an in-memory sliding window map (bounded to 10k keys) instead of crashing with `500`.

### 3.2 Gemini Concurrency Cap & Circuit Breaker
- Cap concurrent in-flight Gemini requests per instance (`p-limit` or semaphore: `max 5` for commentary, `max 5` for moderation, `max 3` for ask) so a sudden burst of 50 fans cannot exhaust sockets or trigger cascading 429s.
- Simple circuit breaker: if Gemini returns 5 consecutive errors/timeouts within 30s, open circuit for `30s` and immediately serve deterministic fallback commentary / Tier-1 moderation / deterministic fact-sheet Ask answers without waiting for timeouts.

### 3.3 Web Push Dead-Subscription Cleanup & Batching
- Run wicket push notifications asynchronously in bounded batches of `25` (`Promise.allSettled`).
- If `web-push` returns HTTP `404` or `410` (expired/revoked browser subscription), immediately `DELETE FROM push_subscriptions WHERE endpoint = $1` so dead endpoints never slow down future wicket alerts.

### 3.4 IndexedDB Quota & Schema Versioning (`apps/web`)
- Cap IndexedDB stored balls to the current `matchEpoch` (clear old epoch balls on `match_reset`).
- Wrap all IndexedDB writes in `try/catch` (`QuotaExceededError` / Safari private-mode restrictions) so storage errors NEVER crash live WebSocket updates.

### 3.5 Docker Healthchecks & Startup Ordering (`docker-compose.yml`)
- `postgres`: `pg_isready` healthcheck every 3s.
- `redis`: `redis-cli ping` healthcheck every 3s.
- `api-1` and `api-2`: `depends_on` with `condition: service_healthy` for both `postgres` and `redis`, plus own `/api/health` healthcheck.
- `nginx`: `depends_on` `api-1` and `api-2` with `service_healthy`, configured with `proxy_next_upstream error timeout http_502 http_503;` so if one API container restarts, Nginx automatically routes traffic to the surviving instance!
