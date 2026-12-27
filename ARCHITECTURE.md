# Krikbuzz Live — System Architecture & Engineering Specification

This document details the real-time streaming protocol, storage model, AI guardrail pipeline, authentication boundaries, responsive frontend state engine, and scale characteristics of **Krikbuzz Live**.

---

## 1. Distributed System Topology

```mermaid
flowchart TB
    subgraph Clients["Edge & Clients (Mobile & Desktop PWA)"]
        Web["React 19 + Tailwind v4 SPA<br/>(Service Worker + Scoped IndexedDB)"]
    end

    subgraph Edge["Edge Routing & Security Layer"]
        CF["Cloudflare Worker / CDN / Vercel Edge<br/>(CSP, Helmet, Origin Validation)"]
        NGX["Nginx Reverse Proxy (Docker / Self-Hosted)<br/>(least_conn, limit_conn, Slowloris Guard)"]
    end

    subgraph Compute["Stateless Application Tier (Fastify v5 Node 22)"]
        API1["API Node 1<br/>REST + WS Hub + Per-Match Sim Leader"]
        API2["API Node 2<br/>REST + WS Hub (Horizontal Scale)"]
    end

    subgraph State["Low-Latency Memory & Persistence"]
        RED["Redis 7 (LRU)<br/>Pub/Sub • ZSET Ball Ring Buffer<br/>Lua Rate Limiter • Leader Locks • JTI Blocklist"]
        PG["PostgreSQL 16 (Supabase / PGlite)<br/>match_overs JSONB Arrays • matches<br/>chat_messages • predictions • users"]
    end

    subgraph AI["Guarded AI Plane"]
        GEM["Gemini API (gemini-3.5-flash-lite)<br/>Per-Match Open-Viewer Lock + Numeric Verifier"]
    end

    Web -->|"HTTPS REST + WSS /ws"| CF
    CF --> Edge
    NGX --> API1
    NGX --> API2
    CF -->|"Render Managed Routing"| API1
    API1 <-->|"Pub/Sub + Ring Buffer + Locks"| RED
    API2 <-->|"Pub/Sub + Ring Buffer + Locks"| RED
    API1 <-->|"pg.Pool (max: 15, 5s timeout)"| PG
    API2 <-->|"pg.Pool (max: 15, 5s timeout)"| PG
    API1 -.->|"Complex QA Only (Open Match)"| GEM
```

---

## 2. Real-Time WebSocket Engine (Buffer-Replay-Drain)

Every client connects over `/ws?matchId=<id>&since=<seq>&epoch=<epoch>` to receive ball-by-ball telemetry without gaps or duplicate frames across transient network drops, server restarts (`1001`), or airplane-mode offline periods.

```mermaid
sequenceDiagram
    autonumber
    participant C as Client (WS Store)
    participant H as Fastify WS Hub
    participant R as Redis Pub/Sub & ZSET
    participant DB as PostgreSQL (match_overs)

    C->>H: Connect /ws?matchId=demo&since=12&epoch=2
    H->>H: Check Origin allowlist, IP/Global caps & matchExists()
    H->>R: Subscribe channel krikbuzz:match:demo:events
    Note over H: Socket starts in REPLAYING state<br/>Live events enqueue in pendingLiveQueue (cap 200)

    H->>R: ZRANGEBYSCORE krikbuzz:match:demo:2:balls (12 +inf
    alt Cache Miss or Partial Gap
        H->>DB: singleFlight(SELECT balls FROM match_overs)
        H->>R: Rehydrate ZSET Ring Buffer (max 500 balls)
    end

    H-->>C: {"type":"replay_start","matchEpoch":2,"fromSeq":12}
    H-->>C: {"type":"ball","seq":13..N,...}
    H-->>C: {"type":"scorecard_sync","scorecard":...}
    H->>H: Sort & deduplicate pendingLiveQueue (seq > lastSentSeq)
    Note over H: Atomic flip: REPLAYING -> LIVE
    H-->>C: {"type":"replay_complete","lastSeq":N,"replayedCount":...}

    opt Client Missed >= 2 Balls Offline
        C->>C: Display "While You Were Away" Delta Recap Sheet
    end
```

### Real-Time Resilience Guarantees
1. **Strict Origin & Capacity Enforcement:** Pre-upgrade hooks reject disallowed `Origin` headers (`403`) while allowing non-browser load/test clients that omit `Origin`, and enforce `MAX_WS_PER_IP` + `MAX_WS_GLOBAL` (`503`).
2. **Slow-Consumer Protection:** Each socket monitors `bufferedAmount > 1 MB` (`4008`) and caps buffered replay queues at `200` frames (`4013`), preventing one stalled mobile client from exhausting heap memory.
3. **Single-Buffer Broadcast Serialization:** When Redis delivers a match event, the WS Hub serializes the JSON `Buffer` once per server instance and fans it out across all `LIVE` sockets in the match room with `perMessageDeflate: false` and `TCP_NODELAY`.
4. **Epoch-Aware Reset Recovery:** When a match loops or resets, `match_epoch` increments atomically; reconnecting clients carrying stale `epoch` or `since > lastSeq` automatically receive `match_reset` and replay cleanly from `seq = 0`.
5. **Graceful Disconnects & Heartbeat Liveness:** Server pings sockets every `20s`; client runs a `15s` heartbeat (`2.5s` pong timeout), auto-reconnects silently on `1001` server restarts, and backs off with full jitter (`max 15s`).

---

## 3. Database Architecture & Over-by-Over Storage Model

### Why `match_overs` JSONB Arrays Instead of Ball Rows
In high-frequency match tracking, inserting 1 Postgres row per delivery creates 60–250+ heap tuples, duplicate score snapshots, UUID primary keys, and B-tree index bloat per match. Krikbuzz Live compacts delivery history into **one row per `(match_id, match_epoch, innings, over_number)`**:

| Table | Primary Key / Unique Constraint | Storage & Concurrency Role |
|---|---|---|
| `matches` | `PRIMARY KEY (id)` | Match metadata, `config_json` (`MatchConfig` teams/rosters), `auto_sim`, live `state_json` scorecard, and atomic `match_epoch` + `last_seq` lock anchor. |
| `match_overs` | `PRIMARY KEY (match_id, match_epoch, innings, over_number)` | Stores deliveries inside a single `balls JSONB` array per over alongside `over_runs`, `over_wickets`, `bowler_name`, and `is_complete`. ~6x–8x fewer Postgres rows and instant PK checks (`SELECT 1 FROM match_overs`) for over-lock validation. |
| `predictions` | `UNIQUE (match_id, match_epoch, user_id, innings, over_number)` | Enforces one pre-over pick (`0-5`, `6-10`, `11+`) per user/over inside transactions (`SELECT ... FOR UPDATE`), settled idempotently with `WHERE scored_at IS NULL`. |
| `chat_messages` | `PRIMARY KEY (id)` + `(match_id, created_at DESC)` + `(match_id, id)` | Strictly partitioned logically per `match_id` (`ON DELETE CASCADE`), preserved across match epoch loops (capped to latest 200 per match), and cached in Redis `krikbuzz:cache:chat:<matchId>`. |
| `innings_summaries` | `UNIQUE (match_id, match_epoch, innings)` | Grounded end-of-innings headline and 3 key highlights. |
| `users` | `PRIMARY KEY (id)` + `LOWER(email)` + partial `UNIQUE(username)` | Supports local email, custom Admin ID (`username`), `auth_provider` (`local` / Google OAuth schema hook), and nullable `password_hash`. |
| `push_subscriptions` | `PRIMARY KEY (id)` + `UNIQUE(endpoint)` | SSRF-allowlisted Web Push endpoints (`fcm`, Mozilla, Apple, Windows). |

### Atomic Ball Commit & Prediction Settlement Flow
Inside [`stepSimulation()`](./apps/api/src/simulator/demoSimulator.ts):
1. Locks target `matches` row (`FOR UPDATE`), computes canonical cricket rules via shared pure [`reduceMatchState()`](./packages/shared/src/cricket/reducer.ts).
2. Appends delivery to `match_overs` (`ON CONFLICT DO UPDATE SET balls = COALESCE(match_overs.balls, '[]'::jsonb) || EXCLUDED.balls`) and updates `matches.last_seq` & `state_json`.
3. On the 6th legal delivery (or innings completion), settles all `scored_at IS NULL` predictions for `(match_id, match_epoch, innings, over_number)` (`10` pts exact bucket, `3` pts adjacent bucket, `0` otherwise) and broadcasts `leaderboard_update`.
4. Retains only the last 2 epochs of `match_overs`/`predictions`/`innings_summaries` on reset while preserving `chat_messages` across loops.

---

## 4. Zero-Waste AI Pipeline & 4-Gate Guardrails

```mermaid
flowchart LR
    Q["Fan Action / Ball Event"] --> G0{"Is Feature Ask QA<br/>vs Background Ball/Summary?"}

    G0 -->|"Ball Commentary"| T["Multi-Variant Broadcast Templates<br/>(AI_COMMENTARY_MODE=off: 0 Tokens)"]
    G0 -->|"Chat Message"| M1["Tier-1 Deterministic Filter + Fast Banter Allow<br/>(Blocks slurs, leetspeak, regional abuse, URLs -> 422)"]
    M1 -->|"Ambiguous Long Rant"| M2["Optional Tier-2 Gemini Fast Filter"]

    G0 -->|"Ask Question"| A1{"Gate 1: Injection / Empty<br/>or Off-Topic Trivia?"}
    A1 -->|"Yes"| R1["Deterministic Refusal (0 Tokens)<br/>Out of Scope / Insufficient Data"]
    A1 -->|"No"| A2{"Deterministic SQL Fact Matcher<br/>(stats, bowler, batter, score, boundaries)"}
    A2 -->|"Exact Match"| R2["Instant Verified Match Answer<br/>+ Clickable SEQ Evidence (0 Tokens)"]
    A2 -->|"Complex Query"| A3{"Per-Match Open-Viewer Lock<br/>+ Redis Budget & 60s Circuit Breaker"}
    A3 -->|"Locked / Idle"| R1
    A3 -->|"Active Match"| GEM["Gemini 3.5 Flash Lite<br/>(<user_input> Isolation)"]
    GEM --> V["Gate 4: Regex Numeric Post-Verifier<br/>+ Leakage Stripper"]
    V -->|"All Numbers Verified"| R3["Verified Match Data + SEQ Chips"]
    V -->|"Hallucinated Number"| R1
```

### Cost & Multi-Match Isolation Controls
- **Per-Match Open-Viewer Lock:** [`MetricsRegistry`](./apps/api/src/metrics.ts) tracks `wsActiveByMatch` and `lastRestPollByMatch` independently per `matchId`. Calling `GET /api/matches` on the lobby does **not** wake background matches. Matches with 0 viewers cannot trigger background Gemini commentary, summaries, or simulator DB writes.
- **Multi-Template Commentary Engine:** [`buildDeterministicCommentary()`](./packages/shared/src/cricket/reducer.ts) rotates 6–8 dynamic phrasings per event (boundaries, shot zones, wickets, pace telemetry, chase tension) deterministically by `seq` and run state, eliminating recurring per-ball LLM requests.
- **Fast Deterministic QA + Safe Fallback:** Simple questions (`"stats"`, `"what is bowler's name"`, `"who is batting"`, `"highest over"`, `"extras"`) resolve in sub-5ms without API latency; genuine out-of-scope queries (`"who is the god of cricket"`, salaries, weather) refuse cleanly; only unrecognized match-specific analytical queries escalate to `gemini-3.5-flash-lite` under Redis hour/day caps (`MAX_AI_CALLS_PER_HOUR`, `MAX_AI_TOKENS_PER_DAY`) and immediate `429` 60-second circuit backoff.

---

## 5. Multi-Match Lifecycle, Auth & RBAC Matrix

| Capability | Guest / Fan (`role = "fan"`) | Admin (`role = "admin"`) | Storage & Enforcement Layer |
|---|---|---|---|
| Browse Matches Hub & Switch Live Match | Allowed | Allowed | Isolated client store + `/ws?matchId=...` + IndexedDB key per match |
| Real-Time Ball Feed, Scorecard & Ask AI | Allowed | Allowed | Read-only SQL/Redis + deterministic/grounded Ask endpoints |
| Pre-Over Predictions & Fan Chat | Authenticated Bearer JWT (`24h` fan expiry) | Allowed | Redis Lua sliding window (`5 msgs / 10s`) + Postgres `UNIQUE` constraints |
| Custom Admin ID Login (`ADMIN_USERNAME`) | N/A | Dual `email` OR `username` lookup (`2h` admin expiry) | Constant-time `scrypt` + Redis brute-force lockout (`5` fails -> `15m` lock) |
| Create / Edit / Delete Matches (`POST/PATCH/DELETE /api/matches`) | Rejected (`401`/`403`) & **Hidden from UI** | Allowed via Admin Console | `requireAdmin` DB role verify + `DELETE ... CASCADE` + Redis/WS cleanup |
| Live Scoring Keypad (`0..6, W, Wd, Nb, Undo`, Auto-Sim) | Rejected (`401`/`403`) & **Hidden from UI** | Allowed via Admin Console | Atomic transaction in `demoSimulator.ts` |
| Delete / Clear Match Chat (`DELETE /chat/:id`) | Rejected (`401`/`403`) & **Hidden from UI** | Allowed via Admin Console & Chat row action | Postgres `DELETE` + Redis chat flush + WS `chat_deleted` broadcast |

Cross-origin CORS explicitly permits `GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS` for configured `CORS_ORIGIN` / `ALLOWED_ORIGINS`, while Helmet enforces strict CSP (`script-src 'self'`, `object-src 'none'`, `frame-ancestors 'none'`) and HSTS.

---

## 6. Responsive Frontend Architecture (`@krikbuzz/web`)

1. **Zero-Overlap Flex Viewport Shell (`App.tsx`):** Locks `h-dvh flex flex-col overflow-hidden` so `<header>` stays a compact single-row `shrink-0` bar (~52px) and mobile bottom `<nav>` renders strictly in-flow (`shrink-0`) rather than floating over chat inputs or Ask answers.
2. **Adaptive RWD Views:**
   - **Mobile (`< 1024px`):** Dedicated single-focus views (`Matches`, `Live`, `Scorecard`, `Predict`, `Chat`, `Ask AI`) with a 1-row slim live score strip on secondary tabs.
   - **Laptop/Desktop (`>= 1024px`):** 3-column Broadcast Command Theatre (`Telemetry + Unified Prediction Arena + Leaderboard` | `Broadcast Hero + Over Ribbon + Capped 10-Ball Feed / Scorecard / Stats` | `Match-Scoped Fan Chat / Conversational Ask AI`) plus optional full-width `Matches Hub`.
3. **Code Splitting & Bundle Discipline:** Heavy interactive tabs (`PredictTab`, `ChatTab`, `AskTab`), `MatchesHubView`, `AdminConsoleModal`, and `AuthModal` are lazy-loaded via `React.lazy`, keeping the core initial gzip payload under budget (`~115 kB` across React vendor + shared reducer + index JS/CSS; main `index` entry `~18 kB` gzip).

---

## 7. Scaling Characteristics & Failure Modes at 100k Concurrent Fans

1. **Single-Instance Socket Descriptors & Serialization Ceiling:** Above ~15k–30k open WebSockets per container, OS file descriptors and per-connection memory dominate. *Mitigation:* Stateless horizontally scaled Fastify WS hubs behind Cloudflare/Nginx (`least_conn`), shared pre-serialized `Buffer` broadcast frames, zero per-socket compression overhead, and `ulimit -n` tuning.
2. **Reconnect Stampede Against PostgreSQL:** Simultaneous mobile drops on cellular handoff would overload relational connections. *Mitigation:* Redis Sorted Set ring buffer (`ZRANGEBYSCORE`) absorbs 100% of hot `?since=` catch-ups; `singleFlight()` coalesces concurrent cache-miss Postgres reads per `(matchId, matchEpoch)`; `pg.Pool` enforces `max: 15` and `statement_timeout = 5000ms`.
3. **Leaderboard & Over-Settlement Contention:** Re-aggregating thousands of prediction rows on every request degrades tail latency. *Mitigation:* Settlement runs once per over inside the existing ball commit transaction, updating a Redis-cached `leaderboard` snapshot (`10s` TTL) broadcast via `leaderboard_update`.
4. **LLM Quota Exhaustion Under Chat/Ask Floods:** *Mitigation:* Zero Gemini usage for commentary by default, deterministic Tier-1 abuse/banter fast paths, Redis per-user sliding windows, deterministic Ask SQL resolver handling common fan queries locally, and immediate `429` circuit breaking.
