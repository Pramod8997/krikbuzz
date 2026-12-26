# Krikbuzz Live — Real-Time AI Cricket Match Centre

Mobile-first real-time cricket match centre featuring sub-second WebSocket delivery, Buffer-Replay-Drain reconnects, Redis ring-buffer caching, atomic over predictions, 2-tier moderated fan chat, grounded AI Q&A with evidence links, and an offline-first Broadcast Pro Hybrid PWA scorecard.

## Quick Start

### Option A — Full Dual-Instance Stack (Docker Compose + Nginx + Postgres 16 + Redis 7)
```bash
cp .env.example .env
docker compose up --build
```
Open **http://localhost:8080**.

To also start the optional outbound Cloudflare Tunnel sidecar (`cloudflared`):
```bash
CLOUDFLARE_TUNNEL_TOKEN=<your-tunnel-token> docker compose --profile tunnel up --build
```

### Option B — Local Zero-Docker Dev / Test Mode
```bash
corepack pnpm install
# Terminal 1: API + Simulator (uses embedded PGlite when USE_EMBEDDED_DB=1)
USE_EMBEDDED_DB=1 corepack pnpm dev:api
# Terminal 2: Web PWA
corepack pnpm dev:web
```
Open **http://localhost:5173**.

### Seeded Demo Credentials
- **Demo Fan:** `fan@krikbuzz.live` / `Fan@1234`
- **Demo Admin:** `admin@krikbuzz.live` / `Admin@1234`

> **Production Boot Guard:** When `NODE_ENV=production`, the API refuses to start if `JWT_SECRET` is shorter than 32 characters or if `ADMIN_SEED_PASSWORD` is left at the default `Admin@1234`.

---

## System Architecture

```text
  Mobile / Desktop PWA ──▶ Cloudflare Edge / Worker (infra/cloudflare-worker)
                             ├── /*       ──▶ Vercel CDN (apps/web/vercel.json)
                             └── /api,/ws ──▶ Nginx (least_conn, CF-Connecting-IP, X-Request-ID)
                                                ├──▶ Fastify API-1 (dist/server.js, USER node) + Sim Leader*
                                                └──▶ Fastify API-2 (dist/server.js, USER node)
                                                       ├── PostgreSQL 16 (pool max 15, 5s stmt timeout)
                                                       ├── Redis 7 (200mb LRU, Pub/Sub, ring buffer, locks)
                                                       └── Gemini API (@google/genai + 4-gate lockdown)
```

---

## Environment Configuration (`.env.example`)

| Variable | Default / Example | Purpose |
|---|---|---|
| `NODE_ENV` | `development` | Enables strict production secret/password validation when set to `production`. |
| `DEMO_MODE` | `evaluation` | `evaluation` keeps evaluator routes open with abuse caps; `private` enforces auth on `/ask` and tighter limits. |
| `LLM_MODE` | `full` | Kill switch (`full` \| `ask_only` \| `deterministic_only`) controlling Gemini usage. |
| `CORS_ORIGIN` | `http://localhost:5173,http://localhost:8080` | Comma-separated CORS origin allowlist enforced in production. |
| `ALLOWED_ORIGINS` | `http://localhost:5173,http://localhost:8080` | Allowed browser `Origin` values during WebSocket upgrade (missing `Origin` allowed for CLI/load clients). |
| `MAX_WS_PER_IP` | `100` | Per-IP WebSocket cap enforced in both Nginx (`limit_conn ws_per_ip 100`) and Fastify WS hub (must remain `>= 50` for load tests). |
| `MAX_WS_GLOBAL` | `500` | Instance-wide active WebSocket cap returning HTTP `503` when saturated. |
| `MAX_TOTAL_USERS` | `500` | Prototype signup cap (`429 DEMO_CAPACITY_REACHED`). |
| `MAX_SIGNUPS_PER_IP_DAY` | `25` | Daily signup cap per IP (`25` eval / `5` private). |
| `MAX_PUSH_SUBS_GLOBAL` | `200` | Maximum stored Web Push subscriptions. |
| `METRICS_TOKEN` | *(empty)* | Optional bearer token for internal `/internal/metrics` Prometheus endpoint (blocked externally by Nginx/Cloudflare). |
| `CLOUDFLARE_TUNNEL_TOKEN` | *(empty)* | Token for the `cloudflared` compose service (`--profile tunnel`). |

---

## Cloudflare & Vercel Production Deployment

1. **Frontend on Vercel (`apps/web/vercel.json`):**
   - Configures monorepo build (`pnpm --filter @krikbuzz/shared build && pnpm --filter @krikbuzz/web build`), SPA rewrite excluding static assets/`sw.js`/`manifest.webmanifest`, `Cache-Control: public, max-age=31536000, immutable` on `/assets/*`, `must-revalidate` on `sw.js` / `manifest.webmanifest` / `index.html`, and `X-Content-Type-Options`, `Referrer-Policy`, and `X-Frame-Options` headers.
   - Keep `VITE_API_BASE_URL` and `VITE_WS_BASE_URL` empty when using unified single-domain Cloudflare routing (or set both for split-domain `*.vercel.app` deployments and list the origin in `CORS_ORIGIN` and `ALLOWED_ORIGINS`).
2. **Unified Cloudflare Worker Router (`infra/cloudflare-worker/`):**
   - `wrangler.toml` + `src/index.ts` route `/api/*` and `/ws*` (preserving WebSocket `Upgrade` headers and bypassing edge cache) to `BACKEND_ORIGIN`, route `/*` to `VERCEL_ORIGIN`, block `/internal/*`, `/.env`, `/.git`, `/docs`, `/swagger` (`404`), and propagate `CF-Connecting-IP` and `CF-Ray` (`X-Request-ID`).
3. **Cloudflare Dashboard Checklist:**
   - SSL/TLS **`Full (Strict)`**, **Rocket Loader `OFF`**, **WebSockets `ON`**, HTTP/3 + Brotli enabled, Cache Bypass on `/api/*` & `/ws*`, and WAF challenge skip on `/ws` & `/api/health`.
4. **Nginx Hardening (`nginx/nginx.conf`):**
   - `least_conn` across `api-1:3001` & `api-2:3001` with `proxy_next_upstream error timeout http_502 http_503;`, `limit_conn ws_per_ip 100` on `/ws`, Slowloris timeouts (`10s`), `128k` body limit, `405` on `PUT`/`DELETE`/`PATCH`/`TRACE`, `404` on `/internal/metrics`, `/.env`, `/.git`, `/docs`, `/swagger`, `CF-Connecting-IP` real-IP extraction for trusted internal subnets, and `X-Request-ID` (`$http_cf_ray` fallback `$request_id`).

---

## GitLab CI/CD Parity (`.gitlab-ci.yml`)

Every MR and `main` commit runs the 6-stage pipeline in `.gitlab-ci.yml`:
1. **`validate`**: `pnpm typecheck`, `pnpm lint` (enforces zero Unicode emojis in `apps/web/src` and `apps/api/src`), `pnpm test:unit` (JUnit + Cobertura).
2. **`build`**: Compiles `@krikbuzz/shared`, `@krikbuzz/api`, `@krikbuzz/web` and enforces the `< 120 KiB` (`125000` bytes) gzipped initial JS entry budget.
3. **`test`**: Boots `postgres:16-alpine` + `redis:7-alpine`, runs `pnpm --filter @krikbuzz/api db:migrate`, `pnpm test:contract`, and `ws_dual_instance_load_test` (`API_URLS` + `WS_URLS` across `api-1` and `api-2` with 50 WS clients and 15 mid-stream `?since=` reconnects).
4. **`verify`**: Runs Playwright mobile E2E (`390x844`) including live updates, prediction, chat `422` moderation, Ask Evidence chips, and offline -> online "While You Were Away" catch-up.
5. **`security`**: `pnpm audit --audit-level=high`, `fastify >= 5.12.10` check, `apps/web/dist` secret scan, and GitLab Secret Detection.
6. **`deploy`**: Vercel preview/production, Cloudflare Worker (`wrangler deploy`), and hardened API Docker image push.

---

## Walkthrough Engineering Answers

### 1. Reconnect Without Losing or Duplicating a Ball (Buffer-Replay-Drain)
Each WebSocket connection in [`apps/api/src/ws/hub.ts`](apps/api/src/ws/hub.ts) runs a 3-phase state machine:
1. **Subscribe & Buffer:** The socket registers in `matchRooms` in `REPLAYING` state and subscribes to Redis Pub/Sub *before* querying replay history, queueing live events in a bounded `pendingLiveQueue` (capped at `200` events, closing with `4013` on overflow).
2. **Cache-First Replay + Single-Flight:** Replay reads the Redis Sorted Set ring buffer (`krikbuzz:match:<id>:<epoch>:balls`, capped at 500) first, falling back to Postgres via an in-memory single-flight coalescer on cache miss. If `since > lastSeq` or `epoch` changed, it emits `match_reset` and replays from `seq = 0`. It also reconciles any `commentary_update` for `seq === since`.
3. **Drain & Flip:** `pendingLiveQueue` is sorted by `seq`, items `<= lastSentSeq` are skipped, remaining balls flush in order, and the socket transitions to `LIVE`. On the client (`apps/web/src/store/matchStore.ts`), reconnects use exponential backoff + full jitter, handle `1001` cleanly, verify liveness on `online`/`visibilitychange` via `ping`/`pong`, persist state in IndexedDB, and render the **"While You Were Away"** catch-up sheet when `replayedCount >= 2`.

### 2. Zero-Hallucination "Ask the Match" & AI Guardrails
In [`apps/api/src/ai/services.ts`](apps/api/src/ai/services.ts):
1. **Deterministic Fact Sheet:** Every query reduces stored balls through the shared `reduceMatchState` pure engine into a cached `MatchFactSheet` with exact `evidenceSeqs`.
2. **4-Gate OWASP Lockdown & Refusals:** Prompt-injection patterns, zero-ball states, and out-of-scope prompts (salaries, weather, future winners) return `refused: true` immediately. User input is wrapped in `<user_input>...</user_input>`, `LLM_MODE` acts as a kill switch, hourly/daily token caps and a bulkhead semaphore + 30s circuit breaker bound cost/latency, and output Markdown links/leakage are stripped.
3. **Numeric Post-Verifier:** Every number (`/\b\d+(?:\.\d+)?\b/g`) in Gemini's structured JSON answer is verified against the `Set<string>` extracted from `MatchFactSheet`; any unverified number causes deterministic fallback substitution.
4. **Non-Blocking Commentary & AI Sleep Mode:** Live balls ship immediately with deterministic fallback commentary; async Gemini commentary enrichment runs only when active viewers are present.

### 3. What Breaks First at 100,000 Concurrent Fans?
1. **OS File Descriptors & Single-Node WS Fan-Out (~10k–30k connections):** Default `ulimit -n` and per-socket serialization saturate CPU/RAM. *Mitigation:* Scale stateless WS edge pods with `ulimit -n 1048576`, pre-serialize one `Buffer` per Redis event per hub, disable `perMessageDeflate`, enable `TCP_NODELAY`, and terminate TLS at Cloudflare Edge.
2. **Reconnect Thundering Herd on PostgreSQL:** Tens of thousands of mobile clients dropping and reconnecting simultaneously hammer `SELECT * FROM balls`. *Mitigation:* Serve `?since=` replays from the Redis Sorted Set ring buffer (`ZRANGEBYSCORE`), coalesce cache misses with single-flight, enforce `pg.Pool` `max: 15` + `5s` `statement_timeout`, and apply client full-jitter backoff.
3. **Prediction Hot-Row Contention & Leaderboard Scans:** *Mitigation:* Pre-warm and cache `leaderboard` in Redis (rebuilt once per over settlement) and partition prediction writes by match/epoch.
4. **Chat Fan-Out & Moderation Quotas:** *Mitigation:* Shard chat rooms, enforce Redis Lua sliding-window limits (`5 / 10s`), and filter Tier-1 abuse deterministically before LLM escalation.

---

## Verification Commands
```bash
corepack pnpm typecheck
corepack pnpm lint
corepack pnpm build
corepack pnpm test:unit
corepack pnpm test:contract
corepack pnpm test:load
corepack pnpm test:e2e
```
