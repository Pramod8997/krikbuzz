# Krikbuzz Live — Real-Time AI Cricket Match Centre

![TypeScript](./assets/badges/typescript.svg)
![Fastify](./assets/badges/fastify.svg)
![React](./assets/badges/react.svg)
![PostgreSQL](./assets/badges/postgresql.svg)
![Redis](./assets/badges/redis.svg)
![Playwright](./assets/badges/playwright.svg)

> **Live Production App:** [krikbuzz-live-mu-ten.vercel.app](https://krikbuzz-live-mu-ten.vercel.app)  
> **Live API Health:** [krikbuzz-api-dq0d.onrender.com/api/health](https://krikbuzz-api-dq0d.onrender.com/api/health)  
> **Deep Architecture & Scale Spec:** [`ARCHITECTURE.md`](./ARCHITECTURE.md)

**Krikbuzz Live** is a multi-match, broadcast-grade real-time cricket match centre engineered around an Apple TV / JioTV dark-glass interface, zero-loss WebSocket delivery, compact over-by-over Postgres storage, match-isolated fan chat, and strictly grounded zero-waste AI insights.

---

## Visual Showcase

### Laptop Command Theatre (`1280x800`) & Grounded Ask AI
| Broadcast Command Theatre (3 Independent Scroll Panes) | Grounded "Ask the Match" with Clickable `SEQ #` Evidence |
|---|---|
| ![Desktop Command Theatre](./assets/screenshots/desktop-command-theatre.png) | ![Desktop Ask AI](./assets/screenshots/desktop-ask-ai.png) |

### Multi-Match Hub & Role-Gated Admin Console
| Multi-Match Hub (`IND vs AUS`, `ENG vs NZ`, `SA vs PAK`) | Admin Live Scoring Keypad (`0..6, W, Wd, Nb, Undo`) |
|---|---|
| ![Matches Hub](./assets/screenshots/desktop-matches-hub.png) | ![Admin Command Console](./assets/screenshots/desktop-admin-console.png) |

### Mobile Broadcast Flow (`390x844` Zero-Overlap Dock)
| Live Match Broadcast | Match-Scoped Fan Chat | Conversational Ask AI |
|---|---|---|
| ![Mobile Live](./assets/screenshots/mobile-live.png) | ![Mobile Fan Chat](./assets/screenshots/mobile-chat.png) | ![Mobile Ask AI](./assets/screenshots/mobile-ask.png) |

---

## Why Krikbuzz Live Stands Out

- **Zero-Loss Real-Time Streaming:** WebSocket hub uses a strict **Buffer-Replay-Drain** state machine backed by Redis Sorted Sets (`ZRANGEBYSCORE`, 500-ball ring buffer), `singleFlight` cache-miss coalescing, heartbeat ping/pong (`15s`/`2.5s`), full-jitter backoff, and offline IndexedDB catch-up (*"While You Were Away"* delta modal).
- **Concurrent Multi-Match Streaming & Gemini Isolation:** Seeds three live fixtures (`IND vs AUS`, `ENG vs NZ`, `SA vs PAK`) plus custom Admin matches streaming simultaneously in the top **Live Channels Strip** when viewers are active (`metrics.isSimDemandActive()`), while keeping background commentary local (`AI_COMMENTARY_MODE=off`) so Gemini tokens are only spent on explicit open-match interactions.
- **Over-by-Over JSONB Array Storage (`match_overs`):** Instead of bloating PostgreSQL/Supabase with hundreds of individual ball rows per match, deliveries append atomically inside compact over arrays (`PRIMARY KEY (match_id, match_epoch, innings, over_number)`), cutting storage footprint by ~6x–8x while preserving strict transactional `seq` ordering and pre-over prediction locks.
- **Two-Tier Chat Moderation & Smart Deterministic Ask:** Live commentary rotates 6–8 dynamic broadcast templates locally, Tier-1 moderation deterministically blocks wildcard-censored profanity (`f*ck`, `s**t`), stretched characters, leetspeak, sexual harassment, and regional slurs (`422`) with zero tokens before escalating non-lexicon messages to Redis-cached Tier-2 Gemini classification (`LLM_MODE=ask_only`), and common fan questions (`"stats"`, `"what is bowler's name"`, `"who is batting"`, `"highest over"`) answer deterministically in milliseconds while complex queries run through a 4-gate numeric-verified Gemini pipeline.
- **Zero-Overlap Adaptive RWD & Strict Admin Hiding:** Both mobile and laptop viewports lock to `100dvh` (`h-dvh flex flex-col overflow-hidden`) so the Last Ball list never piles down the page (capped at 10 recent balls with an on-demand expand toggle), in-flow bottom navigation never covers inputs, and Admin controls (`Admin Console`, match CRUD, message delete) never render in the DOM for guests or fans.
- **Match-Isolated Persistent Fan Chat:** Messages persist per `match_id` across match epoch resets, cache cleanly in Redis (`krikbuzz:cache:chat:<matchId>`), rate-limit via atomic Redis Lua sliding windows (`5 msgs / 10s`), and clear cleanly when switching or deleting matches.

---

## Architecture at a Glance

```mermaid
flowchart LR
    UI["Mobile & Laptop PWA<br/>(React 19 + IndexedDB + SW)"] <-->|"HTTPS / WSS"| API["Fastify v5 Hub<br/>(REST + WS Buffer-Replay-Drain<br/>+ Multi-Match Sim Leader)"]
    API <-->|"Pub/Sub • ZSET Ring Buffer<br/>Lua Rate Limits • JTI Revoke"| Redis["Redis 7"]
    API <-->|"match_overs JSONB Arrays<br/>chat_messages • predictions"| PG["PostgreSQL 16<br/>(Supabase / Embedded PGlite)"]
    API -.->|"Open-Match Complex QA Only<br/>+ 4-Gate Numeric Verifier"| Gemini["Gemini 3.5 Flash Lite"]
```

For sequence diagrams, database lock strategies, guardrail mechanics, and 100k-viewer scaling notes, read [`ARCHITECTURE.md`](./ARCHITECTURE.md).

---

## Monorepo Structure

```text
.
├── apps/
│   ├── api/                 # Fastify v5 API, WS Hub, Postgres/PGlite migrations (match_overs), Redis & Gemini pipeline
│   └── web/                 # React 19 + Tailwind v4 + Vite PWA (Apple TV / JioTV Broadcast UI)
├── packages/
│   └── shared/              # Deterministic cricket reducer, multi-template commentary bank, Zod & WS contracts
├── tests/
│   └── e2e/                 # Playwright Chrome mobile (390x844) + desktop (1280x800) + Admin & overlap tests
├── infra/cloudflare-worker/ # Optional Cloudflare Edge router + WebSocket passthrough + security blocks
├── nginx/                   # Reverse proxy config (least_conn, rate/conn limits, header hardening)
├── scripts/                 # Zero-emoji/secret lint guard & 50-client WS load/reconnect stress test
├── assets/
│   ├── badges/              # Local zero-dependency SVG status badges
│   └── screenshots/         # Verified mobile & desktop UI captures
├── render.yaml              # Render Blueprint (API + Key Value)
├── docker-compose.yml       # Dual-instance API + Nginx + PostgreSQL 16 + Redis 7 (+ optional Cloudflared)
├── ARCHITECTURE.md          # Complete technical architecture & scaling design
└── .github/workflows/ci.yml # CI/CD (typecheck, lint, unit, bundle check, contract, load test, Playwright E2E)
```

---

## Quick Start

### Option A — Instant Zero-Docker Local Dev (Embedded PGlite + In-Memory Bus)
```bash
corepack pnpm install

# Terminal 1: API + Multi-Match Simulator (embedded Postgres + in-memory bus)
USE_EMBEDDED_DB=1 corepack pnpm dev:api

# Terminal 2: Web PWA
corepack pnpm dev:web
```
Open **http://localhost:5173** (`Demo Fan`: `fan@krikbuzz.live` / `Fan@1234`, or local dev admin `admin@krikbuzz.live` / `Admin@1234` unless overridden via `.env`).

### Option B — Full Dual-Instance Docker Stack (Nginx + Postgres 16 + Redis 7)
```bash
cp .env.example .env
# Edit JWT_SECRET (32+ chars) and ADMIN_SEED_PASSWORD before production use
docker compose up --build
```
Open **http://localhost:8080**. To enable optional Cloudflare Tunnel sidecar:
```bash
CLOUDFLARE_TUNNEL_TOKEN=<your-tunnel-token> docker compose --profile tunnel up --build
```

---

## Key Environment Variables

See [`.env.example`](./.env.example) for the complete template:

| Variable | Default / Example | Description |
|---|---|---|
| `NODE_ENV` | `development` | Enables strict production checks (rejects weak `JWT_SECRET` or default `Admin@1234`). |
| `DATABASE_URL` | `postgres://...` | PostgreSQL connection string (`USE_EMBEDDED_DB=1` enables in-process PGlite locally). |
| `REDIS_URL` | `redis://localhost:6379` | Redis endpoint for Pub/Sub, ring buffer, locks, and Lua rate limiting. |
| `ADMIN_USERNAME` | *(optional)* | Custom non-email Admin login ID mapped alongside `admin@krikbuzz.live`. |
| `ADMIN_SEED_PASSWORD` | `Admin@1234` | Password synced to the seeded admin account on migration/startup. |
| `GOOGLE_CLIENT_ID` | *(optional)* | Enables `POST /api/auth/google` verified ID-token sign-in when configured. |
| `LLM_MODE` | `ask_only` | AI kill switch: `ask_only` (Ask AI + Tier-2 moderation) \| `full` \| `deterministic_only`. |
| `AI_COMMENTARY_MODE` | `off` | Controls per-ball LLM enrichment: `off` (zero-token templates) \| `events_only` \| `all`. |
| `GEMINI_API_KEY` | *(optional)* | Gemini key used solely for guarded complex QA on active matches. |
| `GEMINI_QA_MODEL` | `gemini-3.5-flash-lite` | Fast low-token Gemini model for grounded complex match Q&A. |
| `CORS_ORIGIN` / `ALLOWED_ORIGINS` | `http://localhost:5173` | Production CORS & WebSocket origin allowlists. |

---

## Verification & Quality Benchmarks

All suites run automatically in [`.github/workflows/ci.yml`](./.github/workflows/ci.yml) and were verified against both local and live production (`Vercel + Render + Supabase`) environments:

| Check | Command | Verified Result |
|---|---|---|
| **Static Types & Lint** | `corepack pnpm typecheck && corepack pnpm lint` | Passed (`shared`, `api`, `web`; zero Unicode emojis, zero client secrets) |
| **Production Bundle** | `corepack pnpm build` | Main `index` entry `18.08 kB` gzip (`react-vendor` + `shared` + `index` + CSS `~110 kB` total) |
| **Unit Suite** | `corepack pnpm test:unit` | **17/17 passed** (cricket reducer, varied commentary bank, Ask intents, wildcard/regional moderation, SSRF, env guards) |
| **Contract Suite** | `corepack pnpm test:contract` | **5/5 passed** (frozen endpoints, CORS `PATCH`/`DELETE`, `match_overs` array replay, 3-match concurrent sim, custom Admin ID, chat isolation) |
| **WS Load & Reconnect** | `corepack pnpm test:load` | **50 clients x 20 balls, 15 mid-stream reconnects, 0 gaps/dups** (`p50=12ms`, `p95=17ms`, `max=19ms`) |
| **Chrome E2E Suite** | `PW_CHANNEL=chrome corepack pnpm test:e2e` | **3/3 passed live** (Mobile `390x844` non-overlap + offline recap, Desktop `1280x800` Theatre + Ask, Admin Match CRUD + Chat isolation) |

---

## Production Deployment Stack

- **Database:** Supabase PostgreSQL (`ap-south-1` / pooled IPv4 connection + automated `0001_init.sql` & `0002_multi_match_overs.sql` migrations)
- **Backend & Key Value:** Render Free Web Service + Key Value via [`render.yaml`](./render.yaml)
- **Frontend PWA:** Vercel Hobby via [`apps/web/vercel.json`](./apps/web/vercel.json) (SPA rewrites, immutable `/assets/*` caching, strict `must-revalidate` on `sw.js`)
