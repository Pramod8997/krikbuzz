# 08 — Antigravity Phased Execution Prompts

## Phase 1 — Monorepo, Docker Infra, Shared Cricket Engine & DB Migrations
Prompt:
> Read @GEMINI.md, @docs/02-DATABASE-SCHEMA.md, @docs/04-CRICKET-ENGINE-AND-SIMULATOR.md, @docs/10-RELIABILITY-RECONNECT-AND-DB-PROTECTION.md, @docs/11-DESIGN-PATTERNS-AND-PERFORMANCE.md, and @docs/13-OBSERVABILITY-CICD-AND-OPS.md.
> Keep the existing root `.gitlab-ci.yml` intact and wire all root `package.json` scripts (`typecheck`, `lint`, `test:unit`, `test:contract`, `test:load`, `test:e2e`) and `apps/api` `db:migrate` to match it. Pin `fastify >= 5.12.10`.
> Scaffold the pnpm monorepo (`apps/api`, `apps/web`, `packages/shared`) and `docker-compose.yml` (Postgres 16, Redis 7, `api-1`, `api-2`, Nginx load balancer, web).
> Implement `packages/shared` with all Zod schemas, WS event types, and the pure `reduceMatchState` cricket engine.
> Implement PostgreSQL Drizzle schema, SQL migrations, and idempotent startup seeding (`demo` match, admin, fan).
> Write and run Vitest unit tests covering all cricket scoring edge cases (wides, no-balls, free hits, byes, leg-byes, run-outs, innings end, target chase). Do not proceed until `pnpm typecheck` and unit tests pass.

## Phase 2 — Auth, Core REST Contracts & Always-Live Dual-Instance Simulator
Prompt:
> Read @docs/01-ARCHITECTURE-AND-REALTIME.md, @docs/03-API-AND-WS-CONTRACT.md, @docs/04-CRICKET-ENGINE-AND-SIMULATOR.md, and @docs/09-SECURITY-AND-ABUSE-HARDENING.md.
> Implement Fastify v5 server in `apps/api` with:
> - `GET /api/health`
> - `POST /api/auth/signup`, `POST /api/auth/login` (bcrypt + JWT, strict server-side `fan`/`admin` roles)
> - `GET /api/matches`, `GET /api/matches/:id/balls?since=<seq>`
> - `POST /api/matches/:id/simulate` (admin only, 403 for fan)
> - Atomic Postgres `seq` assignment + Redis leader-elected `demo` match simulator (every 2.5s, looping cleanly with `match_epoch`).
> Write and run Supertest/Vitest contract tests for all endpoints above.

## Phase 3 — WebSocket Hub, Buffer-Replay-Drain & Redis Pub/Sub (G1)
Prompt:
> Read @docs/01-ARCHITECTURE-AND-REALTIME.md, @docs/07-EDGE-CASES-AND-TEST-PLAN.md, @docs/09-SECURITY-AND-ABUSE-HARDENING.md, and @docs/10-RELIABILITY-RECONNECT-AND-DB-PROTECTION.md.
> Implement `/ws?matchId=<id>&since=<seq>` using `@fastify/websocket` with the exact 3-phase Buffer-Replay-Drain state machine, pre-serialized room fan-out, slow-consumer protection, heartbeat ping/pong, and Redis Pub/Sub cross-instance broadcasting.
> Implement `scripts/load-test.ts` that spawns 50 concurrent WS clients, verifies `< 1s` latency across all clients, disconnects 15 clients mid-stream, reconnects with `?since=<seq>`, and asserts zero missed/duplicate/out-of-order balls. Run the load test against `api-1` + `api-2` behind Nginx and confirm 100% pass.

## Phase 4 — Predictions, Atomic Scoring, Leaderboard & Moderated Chat (M4 & M5)
Prompt:
> Read @docs/03-API-AND-WS-CONTRACT.md and @docs/05-AI-PIPELINE-AND-GUARDRAILS.md.
> Implement:
> - `POST /api/matches/:id/predictions` (1-based over lock check, DB unique constraint, 409 on duplicate/locked)
> - Automatic idempotent prediction scoring on over completion (`10` exact, `3` adjacent, `0` opposite) + WS `leaderboard_update` broadcast
> - `GET /api/matches/:id/leaderboard`
> - `POST /api/matches/:id/chat` + `GET /api/matches/:id/chat` with atomic Redis Lua rate limiter (5 msgs / 10s -> 429) and 2-tier moderation (deterministic filter + Gemini `gemini-3.5-flash-lite` -> 422 on abuse).
> Add full contract tests covering double-predictions, lock timing, scoring math, 429 rate limits, and 422 abuse blocking.

## Phase 5 — Non-Blocking AI Commentary, Ask-with-Evidence & Innings Summaries (M6 & G2)
Prompt:
> Read @docs/05-AI-PIPELINE-AND-GUARDRAILS.md, @docs/09-SECURITY-AND-ABUSE-HARDENING.md, and @docs/10-RELIABILITY-RECONNECT-AND-DB-PROTECTION.md.
> Implement `apps/api/src/ai/` using `@google/genai`:
> 1. Async non-blocking ball commentary (`gemini-3.5-flash-lite` + deterministic fallback) broadcasting `commentary_update`.
> 2. `POST /api/matches/:id/ask` with deterministic `MatchFactSheet` builder, `gemini-helium` structured responder, hard numeric post-verifier guardrail, refusal on unanswerable queries, and clickable `evidence` array.
> 3. Async G2 Innings Summary (headline + 3 verified highlights) persisted in `innings_summaries` and broadcast via WS.
> Write unit and integration tests verifying zero hallucinated stats and clean refusals on out-of-scope questions.

## Phase 6 — Mobile-First Broadcast UI, "While You Were Away" & Bonus Features (M7 + Bonus)
Prompt:
> Read @docs/06-UI-UX-AND-BONUS-FEATURES.md, @docs/10-RELIABILITY-RECONNECT-AND-DB-PROTECTION.md, @docs/11-DESIGN-PATTERNS-AND-PERFORMANCE.md, @docs/12-CLOUDFLARE-VERCEL-DEPLOYMENT.md, and @docs/14-FRONTEND-DESIGN-SYSTEM.md.
> Build `apps/web` (React 19 + Vite 6 + Tailwind v4 `@tailwindcss/vite` + Zustand + `lucide-react >= 1.96.0` + custom inline cricket SVGs — STRICT ZERO EMOJIS anywhere in code or copy) implementing the **Broadcast Pro Hybrid** design (Stadium Dark + 1-tap Daylight Pitch & Ink toggle, Apple Sports morphing top score pill, F1 Manhattan telemetry HUD, JioHotstar zero-tab pre-over prediction drawer, 390px mobile floating glass dock + 1280px 3-column desktop Command Centre):
> - Sticky live scoreboard (`tabular-nums`), Interactive Match Timeline, Live Feed with async AI commentary updates, Full Scorecard, Prediction Arena + Leaderboard, Realtime Fan Chat (handling 429 & 422 gracefully), and Ask the Match with clickable Evidence chips.
> - "While You Were Away" instant catch-up recap sheet after reconnects.
> - Bonus 1: Web Push VAPID wicket notifications (`/api/push/*` + SW listener + bell toggle).
> - Bonus 2: Offline-first PWA (`vite-plugin-pwa` + IndexedDB caching of scorecard/balls/leaderboard + offline banner + seamless online catch-up).
> - Bonus 3: Voice "Ask the Match" (Web Speech API mic button + live transcript + optional TTS).
> - Full WCAG AA accessibility, `aria-live` score/wicket announcements, loading/empty/error states.

## Phase 7 — Final Hardening, Playwright E2E, Demo Walkthrough Docs
Prompt:
> Read @docs/07-EDGE-CASES-AND-TEST-PLAN.md, @docs/09-SECURITY-AND-ABUSE-HARDENING.md, @docs/12-CLOUDFLARE-VERCEL-DEPLOYMENT.md, and @docs/13-OBSERVABILITY-CICD-AND-OPS.md.
> Implement `/internal/metrics` (Prometheus), `CF-Ray` -> `X-Request-ID` tracing, `cloudflared` tunnel sidecar profile in `docker-compose.yml`, and verify every job in `.gitlab-ci.yml` passes cleanly.
> Also generate `apps/web/vercel.json`, `infra/cloudflare-worker/` unified edge router (`wrangler.toml` + `src/index.ts`), and `nginx.conf` with `CF-Connecting-IP` real-IP handling.
> Write Playwright mobile E2E tests including the airplane-mode offline -> online catch-up test.
> Run the entire verification suite (`pnpm typecheck`, `pnpm test:unit`, `pnpm test:contract`, `pnpm test:load`, `pnpm test:e2e`) against `docker compose up --build`.
> Generate a crisp `README.md` with one-command startup, seeded demo credentials, architecture diagram, and concise written answers to the 3 walkthrough questions (reconnect replay, zero-hallucination guardrails, and 100k-fan bottlenecks).
