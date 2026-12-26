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
