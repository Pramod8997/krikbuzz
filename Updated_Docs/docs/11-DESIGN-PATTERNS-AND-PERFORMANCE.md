# 11 — Software Design Patterns, Latency Engineering & Broadcast UI Polish

This specification enforces clean, maintainable engineering patterns, sub-100ms API/UI performance budgets, and flagship sports-broadcast visual craft.

## 1. Core Architectural & Design Patterns (Backend & Shared)

Structure `apps/api/src/` using **Modular Hexagonal Architecture (Routes -> Services -> Repositories / Adapters)** so every layer is cleanly testable and swappable:

| Pattern | Where Implemented | Exact Responsibility |
|---|---|---|
| **Event Sourcing / Pure Reducer** | `packages/shared/src/cricket/reducer.ts` | Match state is a pure deterministic fold over `balls[]`. Guarantees identical math across API, Ask AI, and Offline PWA. |
| **Repository Pattern** | `apps/api/src/repositories/` (`matchRepo`, `ballRepo`, `predictionRepo`, `chatRepo`, `userRepo`) | Encapsulates all Drizzle/SQL queries and Postgres transactions (`FOR UPDATE`, advisory locks). Services never write raw SQL. |
| **Strategy Pattern** | `apps/api/src/ai/providers/` | `AiProvider` interface implemented by `GeminiAiProvider` (`@google/genai`) and `DeterministicFallbackProvider`. Enables instant zero-latency fallback and offline unit testing. |
| **Circuit Breaker + Bulkhead** | `apps/api/src/ai/resilience.ts` | Concurrency semaphore (Bulkhead: 5 commentary / 5 mod / 3 ask) + 30s Circuit Breaker prevents LLM latency spikes from starving Fastify's event loop. |
| **Observer / Pub-Sub Mediator** | `apps/api/src/realtime/wsHub.ts` | `WsHub` decouples event producers (Simulator, Chat, AI, Predictions) from WebSocket delivery via Redis Pub/Sub channels. |
| **State Machine Pattern** | `apps/api/src/realtime/clientSession.ts` | Explicit per-connection `REPLAYING -> DRAINING -> LIVE -> CLOSED` state machine for Buffer-Replay-Drain. |
| **Single-Flight Coalescer** | `apps/api/src/cache/singleFlight.ts` | Deduplicates concurrent identical cache-miss DB fetches (`Map<key, Promise>`) into 1 Postgres query. |
| **Leader Election Pattern** | `apps/api/src/simulator/leaderLock.ts` | Redis `SET NX PX` + Lua compare-and-renew ensures exactly one simulator leader across dual instances. |
| **Command Pattern (Admin Sim)** | `apps/api/src/simulator/commands.ts` | Cleanly handles `step`, `pause`, `resume`, `reset`, `set_speed`, and `forceEvent` from `POST /api/matches/:id/simulate`. |

## 2. Backend Latency & Response-Time Optimizations

Target SLAs: **`GET /api/health` < 10ms**, **cached REST p95 < 40ms**, **ball commit-to-WS fan-out < 100ms** (well under the 1,000ms requirement).

1. **Fastify Schema Serialization:** Attach response JSON schemas to hot routes (`/api/health`, `/api/matches`, `/api/matches/:id/balls`, `/api/matches/:id/leaderboard`) so Fastify compiles `fast-json-stringify` serializers (2–5x faster than `JSON.stringify`).
2. **Pre-Serialized Broadcast Buffers:** In `WsHub`, encode `Buffer.from(JSON.stringify(event))` ONCE per Redis message per API instance, then iterate `for (const client of room) client.send(buf)` — eliminates redundant UTF-8 serialization across 50–2,000 sockets.
3. **Zero-Copy Cached Responses:** Store pre-serialized JSON strings in Redis for `/api/matches`, `/api/matches/:id/leaderboard`, and `/api/matches/:id/balls` ring-buffer entries; send them directly with `reply.type("application/json").send(cachedJson)` without JSON `parse -> stringify` churn!
4. **PostgreSQL Query Efficiency:**
   - Use covering composite indexes (`idx_balls_replay`, `idx_predictions_scoring`).
   - Run `ball INSERT` + `matches.last_seq UPDATE` + `over prediction scoring` inside ONE short transaction (`< 12ms`), and strictly NEVER execute HTTP/AI/Redis network calls inside a Postgres transaction!
5. **TCP & Compression Tuning:**
   - Enable `TCP_NODELAY` (`socket.setNoDelay(true)`) on WebSocket connections so small ball frames flush immediately without Nagle's 40ms delay.
   - Disable `perMessageDeflate` on `@fastify/websocket` (CPU overhead on small 400-byte JSON ball frames hurts p99 fan-out latency; enable Brotli/Gzip only on REST JSON responses > 1 KiB via `@fastify/compress`).
   - Set Fastify `keepAliveTimeout: 65000` (> Nginx/Cloudflare idle keep-alive) to avoid spurious HTTP 502 resets.

## 3. Frontend Rendering Speed & Core Web Vitals (Vercel)

Target Web Vitals on mobile 4G: **LCP < 1.2s**, **INP < 50ms**, **CLS = 0.00**, **Initial JS Bundle < 120 KiB gzipped**.

1. **Atomic Zustand Selectors (Zero Cascade Re-renders):**
   - Split store slices: `scorecard`, `ballsBySeq`, `ballOrder`, `chatMessages`, `leaderboard`, `predictions`, `connectionState`.
   - Components subscribe ONLY to primitive or narrow selectors (e.g., `useMatchStore(s => s.scorecard.runs)`). When a new ball arrives, React re-renders the compact scoreboard + appends 1 memoized `<BallRow />` (`React.memo`) in `< 4ms`—chat, leaderboard, and older balls do not re-render.
2. **Code Splitting & Lazy Tab Chunks:**
   - Eagerly load only the Live Scoreboard + Live Feed shell on initial paint.
   - `React.lazy()` non-initial tabs (`ScorecardTab`, `PredictTab`, `ChatTab`, `AskAiTab`) and Voice/Push helpers so Time-to-Interactive on mobile is instant.
   - Vite `manualChunks`: isolate `react-vendor`, `ui-icons`, and `idb` for maximum long-term browser cache hits.
3. **List Performance:**
   - Apply CSS `content-visibility: auto; contain-intrinsic-size: 84px;` on `<BallRow />` and `<ChatMessage />` items (or lightweight windowing once > 100 items) so scrolling 200+ deliveries stays locked at 60 FPS on mid-range Android phones.
4. **Optimistic UI & Perceived Zero-Latency:**
   - **Predictions:** Selecting a bucket (`0-5`, `6-10`, `11+`) highlights immediately with a crisp spring scale + subtle haptic (`navigator.vibrate?.(15)`) while `POST /predictions` resolves; reverts cleanly with toast on `409`.
   - **Chat:** Shows pending state immediately; transitions cleanly to server-confirmed message or surfaces inline amber/rose banner on `422` moderation / `429` cooldown.
   - **Offline Hydration:** Hydrate Zustand directly from IndexedDB BEFORE the first network call resolves -> **0ms perceived cold start** on repeat visits!

## 4. Broadcast Pro Hybrid Visual Craft & SVG-Only Execution
All visual tokens, dual-theme CSS custom properties (**Stadium Dark** + **Daylight Pitch & Ink**), Apple Sports morphing score pill, F1 Manhattan telemetry HUD, JioHotstar zero-tab pre-over predictions, and strict **Zero-Emoji / SVG-Only** iconography (`lucide-react >= 1.96.0` static named imports + 6 custom geometric cricket SVGs) are locked in **`@docs/14-FRONTEND-DESIGN-SYSTEM.md`**.
