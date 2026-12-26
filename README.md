# Krikbuzz Live — Real-Time AI Cricket Match Centre

Mobile-first real-time cricket match centre featuring sub-second WebSocket delivery, Buffer-Replay-Drain reconnects, atomic over predictions, moderated fan chat, grounded AI Q&A with evidence links, and an offline-first PWA scorecard.

## Quick Start

### Option A — Full Dual-Instance Stack (Docker Compose + Nginx + Postgres 16 + Redis 7)
```bash
cp .env.example .env
docker compose up --build
```
Open **http://localhost:8080**.

### Option B — Local Zero-Docker Dev / Test Mode
```bash
pnpm install
# Terminal 1: API + Simulator (uses embedded PGlite when USE_EMBEDDED_DB=1)
USE_EMBEDDED_DB=1 pnpm dev:api
# Terminal 2: Web PWA
pnpm dev:web
```

### Seeded Demo Credentials
- **Demo Fan:** `fan@krikbuzz.live` / `Fan@1234`
- **Demo Admin:** `admin@krikbuzz.live` / `Admin@1234`

---

## System Architecture

```text
  Mobile / Desktop PWA ──▶ Nginx (least_conn /api & /ws)
                              ├──▶ Fastify API-1 + WS Hub + Sim Leader*
                              └──▶ Fastify API-2 + WS Hub
                                     ├── PostgreSQL 16 (balls, users, predictions, chat, summaries)
                                     ├── Redis 7 (Pub/Sub fan-out, sim lock, chat sliding-window)
                                     └── Gemini API (@google/genai + numeric post-verifier)
```

---

## Walkthrough Engineering Answers

### 1. Reconnect Without Losing or Duplicating a Ball (Buffer-Replay-Drain)
Each WebSocket connection runs a 3-phase state machine in [`apps/api/src/ws/hub.ts`](apps/api/src/ws/hub.ts):
1. **Subscribe & Buffer:** The socket immediately joins `matchRooms` in `REPLAYING` state so live Redis Pub/Sub events queue in `pendingLiveQueue` instead of racing ahead of replay.
2. **Replay from Postgres:** The server reads `balls WHERE match_id = $1 AND match_epoch = $2 AND seq > $3 ORDER BY seq ASC` (emitting `match_reset` first if `epoch` changed or `since > last_seq`) and tracks `lastSentSeq`.
3. **Drain & Flip:** `pendingLiveQueue` is sorted by `seq`, events with `seq <= lastSentSeq` are discarded, remaining newer balls are sent in order, and `state` atomically flips to `LIVE`. The client also deduplicates by `seq` and persists its cursor in IndexedDB, rendering a **"While You Were Away"** recap on reconnect.

### 2. Zero-Hallucination "Ask the Match" & AI Guardrails
In [`apps/api/src/ai/services.ts`](apps/api/src/ai/services.ts), the LLM never performs arithmetic or reads raw ungrounded history:
1. **Deterministic Fact Sheet:** Every query first folds stored `balls` through the shared `reduceMatchState` pure reducer to build a verified `MatchFactSheet` with `evidenceSeqs`.
2. **Scope & Refusal:** Zero-ball states and out-of-scope prompts (salaries, weather, future winners, prompt injections) return `refused: true` immediately.
3. **Numeric Post-Verifier:** Every number (`/\b\d+(?:\.\d+)?\b/g`) in the model's JSON answer is checked against the verified `Set<string>` of numbers extracted from `MatchFactSheet`. Any unverified number is rejected and replaced with the deterministic grounded answer.
4. **Non-Blocking Commentary:** Live balls ship immediately with a deterministic fallback commentary line; Gemini enhancement runs via `setImmediate` and broadcasts `commentary_update`.

### 3. What Breaks First at 100,000 Concurrent Fans?
1. **OS File Descriptors & Single-Node WS Fan-Out (~10k–30k connections):** Default `ulimit -n` and single-thread JSON serialization saturate CPU/RAM. *Fix:* Scale stateless WS edge pods (`ulimit -n 1048576`), pre-serialize each ball once per hub (already implemented), and terminate TLS at L4/edge load balancers.
2. **Reconnect Thundering Herd on PostgreSQL:** 40k phones dropping during a network blip hammer `SELECT * FROM balls` simultaneously. *Fix:* Serve recent replay windows from a Redis Sorted Set ring buffer (`ZRANGEBYSCORE`) with PgBouncer and client reconnect jitter.
3. **Prediction Deadline Hot-Row Contention & Leaderboard Scans:** *Fix:* Partition prediction ingestion and maintain live standings in a Redis Sorted Set (`ZINCRBY`/`ZREVRANGE`) flushed to Postgres on over settlement.
4. **Chat Fan-Out & Moderation Quotas:** *Fix:* Shard chat into sub-rooms (~1k users), batch frames every 250ms, and enforce Tier-1 deterministic filtering before LLM escalation.

---

## Verification Commands
```bash
pnpm typecheck
pnpm test:unit
pnpm test:contract
pnpm test:load
```
