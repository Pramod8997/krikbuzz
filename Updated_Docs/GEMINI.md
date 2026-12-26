---
description: Krikbuzz Live master engineering constitution, stack lock, immutable contracts, and verification workflow.
---

# Krikbuzz Live — Master Engineering Constitution

You are building **Krikbuzz Live**, a real-time, mobile-first AI cricket match centre engineered to score 100/100 on all core criteria plus +30/30 on all bonus features.

## 1. Tech Stack Lock (Do Not Deviate)
- **Monorepo:** pnpm workspaces (`apps/api`, `apps/web`, `packages/shared`)
- **Backend:** Node.js 22 LTS, TypeScript (strict), **Fastify v5 (`>= 5.12.10`)** (`fastify`, `@fastify/websocket`, `@fastify/cors`, `@fastify/helmet`, `@fastify/rate-limit`, `@fastify/jwt`, `@fastify/static`), `zod` for all validation
- **Database:** PostgreSQL 16 via `pg` + `drizzle-orm` (SQL migrations checked into `apps/api/drizzle/`)
- **Pub/Sub, Locks & Rate Limits:** Redis 7 via `ioredis` (separate `pub`, `sub`, and `cmd` clients)
- **AI SDK:** Official `@google/genai` SDK
  - High-volume / low-latency (ball commentary, chat moderation): `gemini-3.5-flash-lite` (configurable via `GEMINI_FAST_MODEL`)
  - Grounded Q&A & innings highlights: `gemini-helium` (configurable via `GEMINI_QA_MODEL`)
- **Frontend:** React 19, Vite 6, TypeScript (strict), Tailwind CSS v4 (`@tailwindcss/vite`, CSS-first `@theme`), `lucide-react` (`>= 1.96.0`, static named imports) + custom inline cricket SVGs (STRICT ZERO EMOJIS), Zustand (live store), `idb` (IndexedDB offline persistence), `vite-plugin-pwa` (Workbox service worker)
- **Push Notifications:** `web-push` (VAPID)
- **Load Balancer & Production Deployment:** Local/container stack via `docker-compose.yml` (`postgres`, `redis`, `api-1`, `api-2`, `nginx`, `web`) + production deployment blueprint for **Vercel** (`apps/web/vercel.json`) fronted by **Cloudflare** (`infra/cloudflare-worker/` + WebSockets/Tunnel/Cache rules)
- **Testing:** Vitest (unit + API contract), Playwright (mobile E2E + offline airplane-mode test), custom Node.js 50-client WS load harness (`scripts/load-test.ts`)

## 2. Architecture & Specification References
Before implementing any module, read the authoritative spec:
- @docs/01-ARCHITECTURE-AND-REALTIME.md
- @docs/02-DATABASE-SCHEMA.md
- @docs/03-API-AND-WS-CONTRACT.md
- @docs/04-CRICKET-ENGINE-AND-SIMULATOR.md
- @docs/05-AI-PIPELINE-AND-GUARDRAILS.md
- @docs/06-UI-UX-AND-BONUS-FEATURES.md
- @docs/07-EDGE-CASES-AND-TEST-PLAN.md
- @docs/09-SECURITY-AND-ABUSE-HARDENING.md
- @docs/10-RELIABILITY-RECONNECT-AND-DB-PROTECTION.md
- @docs/11-DESIGN-PATTERNS-AND-PERFORMANCE.md
- @docs/12-CLOUDFLARE-VERCEL-DEPLOYMENT.md
- @docs/13-OBSERVABILITY-CICD-AND-OPS.md
- @docs/14-FRONTEND-DESIGN-SYSTEM.md

## 3. Non-Negotiable Engineering Rules
1. **Never block the ball pipeline on AI or Push.** Persist ball to Postgres -> publish to Redis -> broadcast to WS clients in `< 100ms`. AI commentary, innings summaries, and Web Push run strictly asynchronously after broadcast.
2. **Never break the evaluator REST/WS contract.** Exact routes, query params, JSON keys, and status codes in `@docs/03-API-AND-WS-CONTRACT.md` are frozen. Extra fields may be added, but required fields must never be renamed, nested differently, or omitted.
3. **Single source of truth for cricket math.** Both backend and frontend import the pure scorecard reducer from `packages/shared/src/cricket/reducer.ts`.
4. **Zero hallucinated stats.** "Ask the match" MUST compute numbers via deterministic SQL/code first, pass only verified JSON facts to Gemini, and run a numeric post-verifier before returning `{ answer }`.
5. **Dual-instance safety.** All mutable state lives in PostgreSQL or Redis—never rely on single-process memory for locks, rate limits, prediction state, or simulator leadership.
6. **Security by default.** Never expose `GEMINI_API_KEY` or server secrets to `apps/web` (`VITE_*`), enforce `maxPayload: 16384`, Redis-backed rate limits, Helmet/CORS, evaluator-safe WS connection caps (`MAX_WS_PER_IP=100`), and prompt-injection delimiters per `@docs/09-SECURITY-AND-ABUSE-HARDENING.md`.
7. **Database & reconnect resilience.** Enforce explicit `pg.Pool` limits (`max: 15`, `statement_timeout: 5000ms`), Redis hot-read caching (`matches`, `leaderboard`, `chat`, `factsheet`, ball replay ring buffer) with single-flight coalescing, bounded `pendingLiveQueue` (200), recursive `setTimeout` simulator (never `setInterval`), and 3-epoch retention pruning per `@docs/10-RELIABILITY-RECONNECT-AND-DB-PROTECTION.md`.
8. **Clean patterns, sub-100ms latency & Cloudflare/Vercel readiness.** Follow Hexagonal architecture (Routes -> Services -> Repositories/Adapters), pre-serialized WS/Redis buffers, `TCP_NODELAY`, atomic Zustand selectors, lazy-loaded tabs, and ship `apps/web/vercel.json` + `infra/cloudflare-worker/` per `@docs/11-DESIGN-PATTERNS-AND-PERFORMANCE.md` and `@docs/12-CLOUDFLARE-VERCEL-DEPLOYMENT.md`.
9. **GitLab CI/CD parity.** `.gitlab-ci.yml` is pre-configured in the repo root; ensure root `package.json` exposes exact scripts `typecheck`, `lint`, `test:unit`, `test:contract`, `test:load`, `test:e2e`, and `@krikbuzz/api` exposes `db:migrate`.
10. **Broadcast Pro Hybrid UI & Zero-Emoji SVG Rule.** Implement the exact dual-theme design system in `@docs/14-FRONTEND-DESIGN-SYSTEM.md`. NEVER emit Unicode emojis anywhere in `apps/web/src/`, fallback commentary, or push notification payloads—use crisp `lucide-react` and custom geometric SVGs exclusively.
11. **Verify every phase.** Do not mark a phase complete until `pnpm typecheck`, `pnpm test`, and relevant Docker/contract checks pass with zero errors.
