---
trigger: always_on
description: Immutable API/WS contracts, cricket scoring laws, concurrency invariants, and AI safety rules.
---

# Contracts & System Invariants

## Frozen Evaluator Endpoints (Exact Paths & Shapes)
- `GET /api/health` -> `200` `{ "status": "ok" }`
- `POST /api/auth/signup` `{ email, password, name }` -> `201` `{ "token": "...", "user": { "id", "email", "name", "role" } }` (ALWAYS assign `role: "fan"`, ignore any client-supplied role)
- `POST /api/auth/login` `{ email, password }` -> `200` `{ "token": "...", "user": { "id", "email", "name", "role" } }`
- `GET /api/matches` -> `200` `{ "matches": [...] }` (always includes live match with `id: "demo"`)
- `GET /api/matches/:id/balls?since=<seq>` -> `200` `{ "balls": [...] }` (strictly `seq > since`, ordered `seq ASC`, default `since = 0`)
- `WS /ws?matchId=<id>&since=<seq>` -> every ball event has `"type": "ball"` and strictly increasing integer `"seq"`
- `POST /api/matches/:id/predictions` `{ innings, over, bucket }` (`"0-5" | "6-10" | "11+"`) -> `201` (409 on duplicate, 400/422 if over already started/completed)
- `GET /api/matches/:id/leaderboard` -> `200` `{ "leaderboard": [...] }`
- `POST /api/matches/:id/chat` `{ text }` -> `201` (429 if >5 msgs/10s, 422 if flagged abusive)
- `POST /api/matches/:id/ask` `{ question }` -> `200` `{ "answer": "...", "grounded": boolean, "evidence": [...] }`
- `POST /api/matches/:id/simulate` -> Admin JWT required (`401` unauthenticated, `403` if `role !== "admin"`)

## Cricket Scoring Invariants
- Overs format is `Math.floor(legalBalls / 6) + "." + (legalBalls % 6)` (e.g., 5 legal balls = `"0.5"`, 6 legal balls = `"1.0"`).
- Wides (`extra_type === "wide"`) and No-Balls (`extra_type === "no_ball"`) NEVER increment `legalBalls` or `overBallNumber`, DO add to team runs and bowler runs conceded, and DO count toward the over's total runs for predictions.
- Byes and Leg-Byes DO increment `legalBalls`, add to team runs, do NOT credit batter runs, and do NOT charge bowler runs conceded.
- Run-outs do NOT credit the bowler with a wicket (`bowlerWicket = false`), though team `wickets` increments by 1.
- An innings ends when `wickets === 10`, `legalBalls === maxOvers * 6`, or in innings 2 when `runs >= target`.

## Concurrency & Realtime Invariants
- Sequence numbers (`seq`) are assigned atomically inside a PostgreSQL transaction (`SELECT ... FOR UPDATE` on the `matches` row incrementing `last_seq`).
- WebSocket replay MUST use the Buffer-Replay-Drain pattern so no ball emitted during DB replay is lost or duplicated.
- Prediction uniqueness MUST be enforced at the DB level (`UNIQUE (match_id, match_epoch, user_id, innings, over_number)`).
- Prediction scoring MUST be idempotent (`scored_at IS NULL` guard inside a transaction when an over completes).
- Rate limiting (`5 messages / 10 seconds` per user per match) MUST use an atomic Redis Lua sliding-window script.

## AI Grounding Invariants
- If `GEMINI_API_KEY` is missing, rate-limited, or times out (>2.5s for commentary, >4s for ask, >1.5s for moderation):
  - Commentary falls back cleanly to a deterministic, rich template engine grounded in ball fields.
  - Moderation runs a deterministic local profanity/abuse/slur classifier first and fails closed (or uses strict fallback) so abusive test strings ALWAYS return `422`.
  - "Ask the match" can still return accurate deterministic answers directly from the computed SQL fact-sheet without crashing.

## Security & Abuse-Prevention Invariants
- NEVER place `GEMINI_API_KEY`, `JWT_SECRET`, or `VAPID_PRIVATE_KEY` in `apps/web` or any `VITE_*` variable.
- Fastify MUST be configured with `trustProxy: true`, `bodyLimit: 65536`, `@fastify/helmet`, explicit CORS allowlist, and `@fastify/websocket` `maxPayload: 16384`.
- Rate limits (Redis-backed): `/api/auth/login` (10/min/IP), `/api/auth/signup` (10/min/IP), `/api/matches/:id/ask` (15/min/IP + 30s Redis answer cache), `/api/matches/:id/chat` (5/10s/user).
- Per-IP WS limit `MAX_WS_PER_IP` defaults to `100` (must stay >= 50 so the 50-client evaluator load test passes).
- Serve `?since=<seq>` replays from a Redis Sorted Set ring buffer first to prevent Postgres replay-amplification DoS.
- Wrap all user input sent to Gemini in `<user_input>...</user_input>` tags to block prompt injection; never render chat or AI output with `dangerouslySetInnerHTML`.

## Database & Reconnection Resilience Invariants
- `pg.Pool` MUST set `max: 15`, `connectionTimeoutMillis: 3000`, `statement_timeout: 5000`, and `lock_timeout: 2000`.
- Hot reads (`GET /matches`, `GET /leaderboard`, `GET /chat`, `?since=<seq>` replay, `Ask` fact-sheet) MUST check Redis cache first with single-flight coalescing on cache miss.
- Simulator MUST use recursive `setTimeout` (never `setInterval`) and prune `demo` match data older than `currentEpoch - 2` to prevent infinite table bloat.
- WS `pendingLiveQueue` MUST be capped at `200` events (close `4013` on overflow); client reconnect MUST use exponential backoff + full jitter and application-level `ping/pong` liveness checks on `online`/`visibilitychange`.
- Gemini calls MUST be protected by a concurrency semaphore + 30s circuit breaker; Web Push MUST auto-delete `404`/`410` expired subscriptions.

## Performance, Design Patterns & Cloudflare/Vercel Deployment Invariants
- Backend MUST follow Routes -> Services -> Repositories/Adapters (no SQL in routes; `AiProvider` strategy interface with deterministic fallback).
- Hot WebSocket broadcasts MUST pre-serialize JSON once per Redis event, disable `perMessageDeflate`, and enable `TCP_NODELAY`.
- Server WS heartbeat ping interval MUST be `20s` (stays under Cloudflare's idle timeout); client MUST handle close code `1001` (Cloudflare edge restart / server deploy) silently via `?since=<lastSeq>` reconnect.
- Backend MUST read `CF-Connecting-IP` (via `trustProxy: true`) so rate limits track real users behind Cloudflare + Nginx.
- Frontend MUST use atomic Zustand selectors, `React.memo` on ball/chat rows, lazy-loaded secondary tabs, `content-visibility: auto`, and ship `apps/web/vercel.json` with immutable `/assets/*` caching and `must-revalidate` on `sw.js` & `index.html`.

## Final v5 Lockdown, Over-Numbering & GitLab CI Invariants
- `over_number` is **strictly 1-based (`>= 1`)** across `balls`, `predictions`, API payloads, and reducer. `ball_in_over` (`0..6`) tracks legal deliveries completed in the over AFTER this delivery; illegal deliveries (`wide`, `no_ball`) do NOT increment `ball_in_over`. `extra_type` is `NOT NULL DEFAULT 'none'`.
- Canonical WS server events MUST match `packages/shared/src/schemas/ws.ts`: `replay_start`, `ball`, `commentary_update`, `scorecard_sync`, `replay_complete`, `chat`, `leaderboard_update`, `innings_summary`, `match_reset` (`newEpoch`), `pong`.
- Pin `fastify >= 5.12.10`. Reject unknown WS `matchId` with `404` before upgrade; cap inbound WS frames to `256B` and `5 frames / 10s` (close `1008` on abuse).
- Enforce Web Push SSRF domain allowlist (`https://` only), `jti` JWT revocation (`POST /api/auth/logout`, fail-closed on Redis outage for `admin`), Workbox `/api/*` exclusion, strict CSP, and Zero-Viewer AI Sleep Mode + OWASP LLM 2026 4-gate lockdown (`maxOutputTokens`, hourly/daily token caps, `LLM_MODE` kill switch).
- Root `package.json` MUST implement the exact scripts invoked by `.gitlab-ci.yml`: `typecheck`, `lint`, `test:unit`, `test:contract`, `test:load`, `test:e2e`.

## Broadcast Pro Hybrid UI & Strict Zero-Emoji Invariants
- Follow `@docs/14-FRONTEND-DESIGN-SYSTEM.md` exactly: Stadium Dark (`#07090d`) default + 1-tap Daylight Pitch & Ink (`#f6f5f0`) theme toggle via Tailwind v4 `@tailwindcss/vite` CSS custom properties (NO `tailwind.config.js`).
- **STRICT ZERO EMOJIS:** Never include Unicode emojis in JSX, fallback commentary, push notification strings, empty states, or UI copy. Use static named `lucide-react` (`>= 1.96.0`) imports and the 6 custom inline geometric cricket SVGs (`CricketBallIcon`, `StumpsWicketIcon`, `LivePulseIcon`, `TeamCrestBadge`, `TrophyCrownIcon`, `VoiceWaveIcon`).
- Implement Apple Sports morphing top score pill, F1 Manhattan telemetry HUD, JioHotstar zero-tab pre-over prediction strip, floating frosted bottom dock (mobile `390px`), and 3-column Command Centre (desktop `1280px+`).
