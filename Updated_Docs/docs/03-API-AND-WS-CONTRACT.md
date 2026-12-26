# 03 — API & WebSocket Contract Specification

All REST responses use `application/json`. Protected endpoints require `Authorization: Bearer <jwt>`.

## 1. Authentication & Health

### `GET /api/health`
- **Auth:** Public
- **Response `200`:**
  ```json
  { "status": "ok", "instance": "api-1", "db": "ok", "redis": "ok" }
  ```

### `POST /api/auth/signup`
- **Body:** `{ "email": "fan@example.com", "password": "Password123!", "name": "Aarav" }`
- **Validation:** Valid email (normalized lowercase + trimmed), password >= 6 chars, name 1–80 chars. Ignore any `role` field in body; ALWAYS persist `role: "fan"`.
- **Errors:** `400` validation error, `409` email already exists.
- **Response `201`:**
  ```json
  {
    "token": "<jwt-hs256-24h>",
    "user": { "id": "uuid", "email": "fan@example.com", "name": "Aarav", "role": "fan" }
  }
  ```

### `POST /api/auth/login`
- **Body:** `{ "email": "fan@example.com", "password": "Password123!" }`
- **Validation:** Password length `6..72` chars (prevents bcrypt CPU DoS).
- **Errors:** `401` invalid credentials (constant-time bcrypt compare with dummy hash on unknown email), `429` rate limit or admin brute-force lockout.
- **Response `200`:** Same shape as signup (`fan` JWT TTL `24h`, `admin` JWT TTL `2h`; includes `jti`, `iss`, `aud`).

### `POST /api/auth/logout`
- **Auth:** Bearer JWT
- **Behavior:** Revokes the token's `jti` in Redis for its remaining TTL (`krikbuzz:revoked:jti:<jti>`).
- **Response `200`:** `{ "ok": true }`

## 2. Matches & Ball Feed

### `GET /api/matches`
- **Auth:** Public
- **Response `200`:**
  ```json
  {
    "matches": [
      {
        "id": "demo",
        "title": "India vs Australia — Live T5",
        "teamA": "India",
        "teamB": "Australia",
        "teamAShort": "IND",
        "teamBShort": "AUS",
        "status": "live",
        "matchEpoch": 1,
        "lastSeq": 18,
        "currentInnings": 1,
        "scorecard": { "...": "..." }
      }
    ]
  }
  ```

### `GET /api/matches/:id/balls?since=<seq>`
- **Auth:** Public
- **Query Params:** `since` (non-negative integer, default `0`). Optional `epoch` (defaults to current `match_epoch`).
- **Response `200`:**
  ```json
  {
    "matchId": "demo",
    "matchEpoch": 1,
    "lastSeq": 18,
    "balls": [
      {
        "seq": 19,
        "matchId": "demo",
        "matchEpoch": 1,
        "innings": 1,
        "over": 3,
        "ballInOver": 1,
        "overDisplay": "2.1",
        "isLegal": true,
        "striker": "V. Kohli",
        "nonStriker": "R. Sharma",
        "bowler": "M. Starc",
        "runsOffBat": 4,
        "extraRuns": 0,
        "extraType": "none",
        "totalRuns": 4,
        "isWicket": false,
        "wicketType": null,
        "dismissedBatter": null,
        "commentary": "Crisp cover drive off Starc's length ball races to the fence for four!",
        "commentarySource": "ai",
        "score": {
          "runs": 28,
          "wickets": 1,
          "overs": "2.1",
          "legalBalls": 13,
          "runRate": 12.92,
          "target": null,
          "reqRunRate": null
        },
        "createdAt": "2026-12-26T16:20:00.000Z"
      }
    ]
  }
  ```

## 3. Predictions & Leaderboard (M4)

### Over Numbering Convention (CRITICAL — Avoid Off-By-One Bugs)
- Predictions use **1-based over numbers** (`over: 1` = the 1st over `0.1` to `0.6`, `over: 2` = the 2nd over `1.1` to `1.6`, ..., `over: 5` = the 5th over `4.1` to `4.6`).
- **Lock Rule:** An over `N` is **OPEN** for predictions ONLY while `currentInnings === innings` (or `innings === 2` before innings 2 starts) AND zero balls (legal OR illegal!) have been bowled for `(innings, over_number = N)`. The instant the first delivery of over `N` is persisted, over `N` is **LOCKED** (`409` or `400` `{ "error": "PREDICTION_LOCKED", "message": "Over 3 has already started" }`).
- **Scoring Rule:** Immediately after the 6th legal ball of over `N` (or if the innings ends during over `N`):
  - Compute `actualRuns = SUM(total_runs)` for all balls (including wides/no-balls) in `(innings, over_number = N)`.
  - Bucket mapping: `0..5 -> "0-5"`, `6..10 -> "6-10"`, `>= 11 -> "11+"`.
  - Bucket index: `"0-5": 0, "6-10": 1, "11+": 2`.
  - Distance `d = Math.abs(predictedIdx - actualIdx)`:
    - `d === 0` -> `10` points
    - `d === 1` -> `3` points
    - `d === 2` -> `0` points

### `POST /api/matches/:id/predictions`
- **Auth:** Bearer JWT (`fan` or `admin`)
- **Body:** `{ "innings": 1, "over": 4, "bucket": "6-10" }`
- **Errors:** `400` malformed payload (invalid bucket, `over < 1` or `over > formatOvers`, invalid `innings`); `409` with `{ "error": "PREDICTION_DUPLICATE" }` or `{ "error": "PREDICTION_LOCKED" }` (first ball—even a Wide—of that over is already persisted).
- **Response `201`:** `{ "prediction": { "id", "matchId", "innings", "over", "bucket", "createdAt" } }`

### `GET /api/matches/:id/leaderboard`
- **Auth:** Public (if Bearer token present, also include `currentUserRank`)
- **Response `200`:**
  ```json
  {
    "matchId": "demo",
    "leaderboard": [
      {
        "rank": 1,
        "userId": "uuid",
        "name": "Aarav",
        "points": 23,
        "predictionsCount": 3,
        "exactHits": 2,
        "streak": 2
      }
    ]
  }
  ```

## 4. Fan Chat (M5)

### `POST /api/matches/:id/chat`
- **Auth:** Bearer JWT
- **Body:** `{ "text": "What a yorker by Bumrah!" }`
- **Rate Limit:** 5 messages per 10 seconds per `(userId, matchId)` via Redis sliding window. Exceeding returns `429` with `Retry-After` header and `{ "error": "RATE_LIMITED", "retryAfterSec": 4 }`.
- **Moderation:** Runs BEFORE persisting/broadcasting. Abusive/hate/harassment/profanity returns `422` `{ "error": "MODERATION_BLOCKED", "reason": "Message violates community guidelines" }`.
- **Response `201`:** `{ "message": { "id", "matchId", "userId", "userName", "text", "createdAt" } }`

### `GET /api/matches/:id/chat?limit=50`
- **Auth:** Public. Returns last 50 messages ordered chronologically (`createdAt ASC`).

## 5. Ask the Match (M6b)

### `POST /api/matches/:id/ask`
- **Auth:** Public or Bearer JWT in `DEMO_MODE=evaluation` (requires Bearer JWT when `REQUIRE_AUTH_FOR_ASK=true` / `DEMO_MODE=private`).
- **Semantics:** Valid answers return `{ answer, grounded: true, refused: false, evidence: [...] }`; out-of-scope or insufficient-data refusals return `{ answer, grounded: true, refused: true, evidence: [] }` (never returns ungrounded answers).
- **Body:** `{ "question": "Who is the top scorer so far?" }`
- **Response `200`:**
  ```json
  {
    "answer": "V. Kohli is the top scorer so far with 24 runs off 11 balls (strike rate 218.18).",
    "grounded": true,
    "refused": false,
    "evidence": [
      { "type": "batter_stat", "label": "V. Kohli: 24(11)", "seq": 19 }
    ]
  }
  ```

## 6. Admin Simulation Control (M1 + Contract)

### `POST /api/matches/:id/simulate`
- **Auth:** Bearer JWT — MUST have `role === "admin"` (`401` if no/invalid token, `403` if `role === "fan"`).
- **Optional Body:**
  ```json
  {
    "action": "step" | "pause" | "resume" | "reset" | "set_speed",
    "intervalMs": 2000,
    "forceEvent": "four" | "six" | "wicket" | "wide" | "no_ball" | null
  }
  ```
- **Default behavior (empty body `{}`):** Immediately generates and broadcasts 1 deterministic ball (great for automated contract tests!) and returns `200` `{ "ok": true, "ball": { ... } }`.

## 7. Web Push Subscription (Bonus 1)
- `GET /api/push/vapid-public-key` -> `{ "publicKey": "..." }`
- `POST /api/push/subscribe` -> saves subscription for match wicket alerts.

## 8. Canonical WebSocket Message Union (`/ws?matchId=<id>&since=<seq>`)
Single source of truth (`packages/shared/src/schemas/ws.ts`). All server->client JSON frames include `"type"`:
- `{ "type": "replay_start", "matchId": "demo", "matchEpoch": 1, "fromSeq": 14, "count": 5 }`
- `{ "type": "ball", "seq": 19, ...BallPayload }` (REQUIRED exact `type` & integer `seq`)
- `{ "type": "commentary_update", "seq": 19, "commentary": "...", "commentarySource": "ai" }`
- `{ "type": "scorecard_sync", "matchEpoch": 1, "scorecard": {...}, "inningsSummaries": [...], "activePredictionWindow": {...} }`
- `{ "type": "replay_complete", "matchEpoch": 1, "lastSeq": 19, "replayedCount": 5 }`
- `{ "type": "chat", "message": {...} }`
- `{ "type": "leaderboard_update", "overScored": 2, "actualRuns": 9, "actualBucket": "6-10", "leaderboard": [...] }`
- `{ "type": "innings_summary", "innings": 1, "headline": "...", "highlights": ["...", "...", "..."] }`
- `{ "type": "match_reset", "matchId": "demo", "newEpoch": 2, "reason": "loop_restarted" }`
- `{ "type": "pong", "ts": 1766760000000 }` (reply to client liveness `{ "type": "ping", "ts": ... }`)
