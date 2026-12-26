# 01 — System Architecture, Realtime Replay & 100k Scaling

## 1. High-Level Topology (Dual-Instance Ready — Satisfies G1)

```text
                        ┌──────────────────────────┐
   Mobile / Desktop ──▶ │  Nginx Reverse Proxy     │
   HTTP + WS Clients    │  (least_conn /ws & /api) │
                        └─────┬──────────────┬─────┘
                              │              │
                     ┌────────▼──────┐ ┌─────▼─────────┐
                     │ Fastify API-1 │ │ Fastify API-2 │
                     │ + WS Hub      │ │ + WS Hub      │
                     │ + Sim Worker* │ │ + Sim Worker* │
                     └────┬─────┬────┘ └────┬─────┬────┘
                          │     │           │     │
         ┌────────────────┘     │           │     └────────────────┐
         ▼                      ▼           ▼                      ▼
┌─────────────────┐      ┌──────────────────────┐        ┌──────────────────┐
│ PostgreSQL 16   │      │ Redis 7              │        │ Gemini API       │
│ (Source of      │      │ • Pub/Sub channels   │        │ (@google/genai)  │
│  Truth: balls,  │      │ • Sim leader lock    │        │ • Commentary     │
│  users, preds,  │      │ • Chat rate limiter  │        │ • Moderation     │
│  chat, summary) │      │ • Match cache        │        │ • Ask / Summary  │
└─────────────────┘      └──────────────────────┘        └──────────────────┘
* Only ONE instance holds the Redis SET NX EX leader lock for the `demo` simulator at any time.
```

## 2. The Buffer-Replay-Drain WebSocket Protocol (Solves M3 & Walkthrough Q1)

**Problem:** If a reconnecting client connects with `/ws?matchId=demo&since=40`, and while the server queries PostgreSQL for balls `41..52`, the simulator emits ball `53` on Redis Pub/Sub:
- Naive approach A (query DB first, then subscribe): **misses ball 53**.
- Naive approach B (subscribe first, emit live immediately while DB query runs): **delivers 53 before 41..52** (out of order).

**Solution — Per-Connection 3-Phase State Machine:**
Every WS connection tracks `state: "REPLAYING" | "LIVE"`, `pendingLiveQueue: BallEvent[]`, and `lastSentSeq: number`.

1. **Phase 1 — Subscribe & Buffer:**
   - Immediately register the socket in the in-memory `matchRooms.get(matchId)` set in state `"REPLAYING"`.
   - First validate `matchId` against existing matches (`demo`) BEFORE completing upgrade (reject unknown `matchId` with HTTP `404` to prevent Redis channel exhaustion).
   - Any live Redis Pub/Sub event arriving for this match while `state === "REPLAYING"` is pushed into `socket.pendingLiveQueue` (NOT sent yet, capped at `200` events—close with code `4013` on overflow).
2. **Phase 2 — Replay From Postgres:**
   - Parse `since = Number(query.since ?? 0)` and optional `epoch = Number(query.epoch ?? currentEpoch)`.
   - **Match Loop Edge Case:** If client sends `since > currentMatch.last_seq` OR `clientEpoch !== currentMatch.epoch`, send `{ "type": "match_reset", "matchId", "newEpoch": currentMatch.epoch, "reason": "loop_restarted" }` and set `since = 0`.
   - Query PostgreSQL: `SELECT * FROM balls WHERE match_id = $1 AND match_epoch = $2 AND seq > $3 ORDER BY seq ASC`.
   - Send `{ "type": "replay_start", "matchId": matchId, "matchEpoch": currentMatch.epoch, "fromSeq": since, "count": rows.length }`.
   - Stream each ball in order as `{ "type": "ball", "seq": row.seq, ... }`, updating `lastSentSeq = row.seq`.
   - If `since > 0` and ball `since` received async AI commentary, emit its latest `{ "type": "commentary_update", ... }` frame, then send `{ "type": "scorecard_sync", "matchEpoch": currentMatch.epoch, "scorecard": ..., "inningsSummaries": ..., "activePredictionWindow": ... }`.
3. **Phase 3 — Drain & Flip to Live:**
   - Sort `pendingLiveQueue` by `seq ASC`.
   - For every event in `pendingLiveQueue`: if `event.seq > lastSentSeq`, send it and update `lastSentSeq = event.seq`; if `event.seq <= lastSentSeq`, discard (deduplicated!).
   - Clear `pendingLiveQueue` and atomically set `state = "LIVE"`.
   - Send `{ "type": "replay_complete", "matchEpoch": currentMatch.epoch, "lastSeq": lastSentSeq, "replayedCount": rows.length }`.
4. **Live Steady State & Backpressure:**
   - Heartbeat ping every 20s; terminate dead sockets missing 2 consecutive pongs.
   - If `ws.bufferedAmount > 1_048_576` (1 MB slow client), close socket with code `4008` ("slow consumer") so one stalled phone never blocks fan-out for other fans; the client immediately reconnects with its `lastSeq`.

## 3. Redis Pub/Sub Channels (G1 Multi-Instance Fan-Out)
- Channel naming: `krikbuzz:match:<matchId>:events`
- Every Fastify instance maintains ONE shared `redisSub` connection subscribed to active match channels (reference-counted per `matchId` so Redis isn't spammed with duplicate subscriptions).
- When `api-1` persists a ball, commentary update, chat message, leaderboard update, or innings summary:
  1. Commit to PostgreSQL.
  2. `redisPub.publish("krikbuzz:match:demo:events", JSON.stringify(event))`.
  3. Both `api-1` and `api-2` receive the message in `< 5ms` and fan out to all local WS sockets in `matchRooms.get(matchId)`.
- **Pre-serialized Fan-out Optimization:** Serialize the JSON string ONCE per Redis event per instance and pass the pre-encoded string/Buffer to all connected sockets (`for (const client of room) client.send(encodedPayload)`).

## 4. Multi-Instance Simulator Leader Election
Because `api-1` and `api-2` run identical code, both must NOT run the `demo` ball simulator simultaneously:
- Redis key: `krikbuzz:lock:simulator:demo` with value `<instanceId>` and TTL `6000ms` (`SET key val NX PX 6000`).
- Every 2 seconds, each instance tries to acquire or renew (via Lua compare-and-expire script) the lock.
- Only the lock holder emits the next delivery. If `api-1` crashes, `api-2` acquires the lock within 6 seconds and seamlessly resumes from `matches.last_seq` in PostgreSQL with zero duplicate `seq` numbers.

## 5. Walkthrough Q3: What Breaks First at 100,000 Concurrent Fans?
Document this explicitly in `README.md` and architecture diagrams:

| Bottleneck (In Order of Failure) | Why It Breaks at 100k | Production Fix |
|---|---|---|
| **1. OS File Descriptors & Single-Node Event Loop (~10k–30k WS)** | Default `ulimit -n` is 1,024–65,535; 100k TLS WS sockets consume ~4–8 GB RAM and saturate 1 Node.js thread on JSON fan-out. | Horizontal WS edge fleet (e.g., 10–15 stateless WS gateway pods × 10k conns each) with tuned `ulimit -n 1048576`, `somaxconn`, and L4 load balancing (NLB/Envoy). |
| **2. Thundering Herd on Reconnect (Postgres Connection Exhaustion)** | A 3-second stadium/telecom blip drops 40k phones simultaneously; all 40k reconnect with `?since=N` and hammer PostgreSQL `SELECT * FROM balls`. | **Redis Streams / Sorted Set Ring Buffer** (`ZRANGEBYSCORE match:demo:balls (since +inf`) serves 99.9% of reconnect replays from RAM in `< 2ms`; Postgres is only hit for cold/deep history, fronted by PgBouncer. Add randomized client reconnect jitter (`500ms + random(0..2500ms)`). |
| **3. Prediction & Leaderboard Hot-Row Contention** | 50k fans submit predictions in the final 10 seconds before an over starts; `GET /leaderboard` recalculates `SUM(points)` on every request. | Buffer prediction writes via Kafka/Redis Streams or batch inserts; maintain live leaderboard in a **Redis Sorted Set (`ZINCRBY` / `ZREVRANGE`)** updated atomically when an over completes, persisted asynchronously to Postgres. |
| **4. Chat & AI Fan-Out Storm** | 100k fans typing in one global chat room generates thousands of msg/s × 100k recipients = `10^8` frames/s + LLM moderation rate limits. | Shard chat into regional/sub-rooms of ~1,000 fans, batch chat frames every 250ms, run local fast toxicity classifier (ONNX/Perspective) before LLM escalation, and cache AI commentary/Ask answers by normalized question intent + `last_seq`. |
