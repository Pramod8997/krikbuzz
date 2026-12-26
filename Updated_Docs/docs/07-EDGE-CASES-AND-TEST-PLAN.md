# 07 — Exhaustive Edge-Case Matrix & Automated Test Plan

## 1. Edge-Case Matrix (Every Item Must Have Explicit Handling + Test Coverage)

| # | Category | Edge Case | Required System Behavior |
|---|---|---|---|
| 1 | Auth | Signup with `"role": "admin"` in request body | Ignore body role; always create `"fan"`. |
| 2 | Auth | Duplicate email with different casing (`Fan@x.com` vs `fan@x.com`) | Normalize lowercase; return `409 Conflict`. |
| 3 | Auth | Fan calls `POST /api/matches/demo/simulate` | Return `403 Forbidden`. Unauthenticated returns `401`. |
| 4 | Cricket | Wide ball bowled on `0.5` | Over stays `0.5`, runs +1, `isLegal = false`, bowler charged 1 run, batter `ballsFaced` unchanged. |
| 5 | Cricket | No-ball hit for 6 | Over stays unchanged, team +7, batter +6 & `ballsFaced +1`, next ball flagged `isFreeHit = true`. |
| 6 | Cricket | Wicket on 6th legal ball of over | Over completes (`1.0`), over prediction scored immediately, striker rotated cleanly for next over. |
| 7 | Cricket | Run-out wicket | Team wickets +1, bowler wickets unchanged, correct `dismissedBatter` removed. |
| 8 | Cricket | Innings ends mid-over (all out or target chased on `3.2`) | Innings ends immediately; open predictions for over 4 scored on actual runs scored in that partial over. |
| 9 | Realtime | Ball emitted DURING DB replay of reconnecting client | Buffer-Replay-Drain holds live ball until DB replay completes, deduplicates by `seq`, delivers strictly in order. |
| 10 | Realtime | Client reconnects with `since` from an older `match_epoch` (after loop restart) | Server detects `since > last_seq` or stale epoch, emits `match_reset`, replays from `seq = 0` of new epoch. |
| 11 | Realtime | Slow/stalled WS client (`bufferedAmount > 1MB`) | Server disconnects slow socket cleanly (`4008`) without stalling fan-out to other 49+ clients. |
| 12 | Realtime | 2 Fastify instances running behind Nginx (`api-1`, `api-2`) | Client connected to `api-2` receives balls generated on `api-1` via Redis Pub/Sub in `< 200ms`. |
| 13 | Realtime | Leader instance (`api-1`) crashes mid-match | Redis simulator lock expires within 6s; `api-2` takes over cleanly from `matches.last_seq` with no duplicate `seq`. |
| 14 | Predictions | Fan submits two predictions for same `(innings, over)` simultaneously (race condition) | DB `UNIQUE` constraint + transaction ensures exactly one succeeds (`201`) and the second returns `409`. |
| 15 | Predictions | Fan submits prediction 10ms after first ball of that over (even a Wide!) | Server checks `balls` table inside transaction; returns `409 PREDICTION_LOCKED`. |
| 16 | Predictions | Over ends with wide pushing total from 5 to 6 runs | Prediction scoring sums `total_runs` (including extras) -> bucket `"6-10"` wins 10 pts, `"0-5"` and `"11+"` get 3 pts. |
| 17 | Predictions | Server restarts right after over finishes | Scoring guard (`scored_at IS NULL`) ensures predictions are never double-scored. |
| 18 | Chat | Fan sends 6 messages inside 10 seconds | First 5 succeed (`201`), 6th returns `429` with `Retry-After`. 11th second allows next message. |
| 19 | Chat | Fan sends abusive message with leetspeak (`"stfu u id1ot"`) | Blocked with HTTP `422`; never saved to DB and never broadcast to WS room. |
| 20 | Chat | Fan sends normal cricket excitement (`"Bumrah destroyed his stumps!"`) | Allowed (`201`) — moderation distinguishes cricket terminology from personal abuse. |
| 21 | AI Commentary | Gemini API times out or returns 429 | Live ball STILL delivered in `< 100ms` with deterministic fallback commentary; zero delay. |
| 22 | AI Ask | Question with no data yet (0 balls bowled) | Refuses cleanly (`refused: true`), never invents a score or player. |
| 23 | AI Ask | Out-of-scope question ("What is Kohli's IPL 2024 salary?" / "Who will win tomorrow?") | Explicitly refuses as unavailable in stored match data; zero invented stats. |
| 24 | AI Ask | LLM tries to hallucinate a wrong number in phrasing | Numeric post-verifier catches mismatch and substitutes verified deterministic answer. |
| 25 | Offline PWA | Airplane mode enabled mid-match for 20s, then restored | Cached scorecard remains readable offline; on reconnect, WS replays all missed balls in order and displays "While You Were Away" recap. |
| 26 | Loop Reset | Client stays open across 2 full demo matches | `match_reset` resets client state cleanly; `seq` restarts at 1 without duplicate-key React crashes. |
| 27 | Server Boot | Both `api-1` and `api-2` boot simultaneously on empty DB | Postgres advisory lock runs migrations & seed once cleanly without race failures. |
| 28 | Validation | Malformed JSON, negative `since=-5`, unknown `matchId` | Clean `400` / `404` JSON responses; never unhandled `500` stack traces. |

## 2. Automated Verification Suite
1. **Unit Tests (`pnpm test:unit`):**
   - Cricket reducer (wides, no-balls, byes, leg-byes, free hits, run-outs, innings chase, over formatting).
   - Prediction scoring matrix (all 9 combinations of predicted vs actual buckets).
   - AI numeric post-verifier (rejecting hallucinated numbers, accepting verified numbers).
2. **Contract Integration Tests (`pnpm test:contract`):**
   - Hits every single frozen evaluator endpoint against live Postgres + Redis:
     - Health, Signup, Login, Role enforcement (`403` fan on `/simulate`, `200` admin).
     - `GET /balls?since=X` ordering and filtering.
     - Predictions locking, duplicate `409`, scoring accuracy (`10 / 3 / 0`), leaderboard order.
     - Chat rate limit (5 pass, 6th `429`) and abuse moderation (`422`).
     - Ask the match (verified stat question + out-of-scope refusal).
3. **50-Client Realtime & Reconnect Load Test (`pnpm test:load`):**
   - Connects **50 concurrent WebSocket clients** to `/ws?matchId=demo&since=0` through Nginx (spanning `api-1` and `api-2`).
   - Triggers/waits for 20 balls.
   - Asserts:
     - **100% of clients receive every ball within `< 1000ms`** (target p95 `< 250ms`).
     - Zero missing `seq`, zero duplicate `seq`, strictly monotonic order.
   - Mid-test, forcefully disconnects 15 clients for 8 seconds (3–4 balls), reconnects them with `?since=<lastSeq>`, and asserts every client receives **all missed balls in exact order BEFORE live balls** with zero gaps or duplicates.
4. **Playwright Mobile E2E (`pnpm test:e2e`):**
   - Mobile viewport (`390×844`): Sign up -> watch live score increment -> submit prediction -> send chat -> trigger 422 moderation warning -> Ask the match & click evidence chip -> toggle `context.setOffline(true)` for 8 seconds -> verify cached scorecard -> `setOffline(false)` -> verify "While You Were Away" recap appears and live feed resumes!
