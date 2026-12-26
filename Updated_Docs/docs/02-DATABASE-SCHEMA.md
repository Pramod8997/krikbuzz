# 02 — PostgreSQL Database Schema & Constraints

All tables use `UUID` primary keys (except `matches.id` which is `TEXT` so `"demo"` is directly addressable) and UTC `TIMESTAMPTZ` timestamps.

```sql
-- 1. USERS & ROLES (M1)
CREATE TABLE users (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email         TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  name          TEXT NOT NULL,
  role          TEXT NOT NULL DEFAULT 'fan' CHECK (role IN ('fan', 'admin')),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_users_email ON users (LOWER(email));

-- 2. MATCHES (M2)
CREATE TABLE matches (
  id              TEXT PRIMARY KEY,              -- e.g., 'demo'
  title           TEXT NOT NULL,                 -- e.g., 'India vs Australia — T20 Live'
  team_a          TEXT NOT NULL,
  team_b          TEXT NOT NULL,
  team_a_short    TEXT NOT NULL,                 -- 'IND'
  team_b_short    TEXT NOT NULL,                 -- 'AUS'
  format_overs    INTEGER NOT NULL DEFAULT 5,    -- 5-over fast T5 demo so innings summaries & full loops trigger frequently!
  status          TEXT NOT NULL DEFAULT 'live' CHECK (status IN ('scheduled', 'live', 'innings_break', 'completed')),
  match_epoch     INTEGER NOT NULL DEFAULT 1,    -- increments every time demo match loops
  last_seq        INTEGER NOT NULL DEFAULT 0,    -- atomic counter locked via FOR UPDATE
  current_innings INTEGER NOT NULL DEFAULT 1 CHECK (current_innings IN (1, 2)),
  state_json      JSONB NOT NULL DEFAULT '{}'::jsonb, -- latest materialized scorecard snapshot
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. BALLS (M2, M3, M6)
CREATE TABLE balls (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id           TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  match_epoch        INTEGER NOT NULL DEFAULT 1,
  seq                INTEGER NOT NULL,           -- strictly increasing 1, 2, 3... per (match_id, match_epoch)
  innings            INTEGER NOT NULL CHECK (innings IN (1, 2)),
  over_number        INTEGER NOT NULL CHECK (over_number >= 1), -- 1-based over number (Over 1 = 0.1..1.0, matches predictions.over_number)
  ball_in_over       INTEGER NOT NULL CHECK (ball_in_over >= 0 AND ball_in_over <= 6), -- legal balls completed in this over AFTER this delivery (illegal wides/no-balls keep current 0..5 count)
  is_legal           BOOLEAN NOT NULL DEFAULT TRUE,
  striker_name       TEXT NOT NULL,
  non_striker_name   TEXT NOT NULL,
  bowler_name        TEXT NOT NULL,
  runs_off_bat       INTEGER NOT NULL DEFAULT 0 CHECK (runs_off_bat >= 0 AND runs_off_bat <= 6),
  extra_runs         INTEGER NOT NULL DEFAULT 0 CHECK (extra_runs >= 0),
  extra_type         TEXT NOT NULL DEFAULT 'none' CHECK (extra_type IN ('none', 'wide', 'no_ball', 'bye', 'leg_bye')),
  total_runs         INTEGER NOT NULL,           -- runs_off_bat + extra_runs
  is_wicket          BOOLEAN NOT NULL DEFAULT FALSE,
  wicket_type        TEXT CHECK (wicket_type IN ('bowled', 'caught', 'lbw', 'run_out', 'stumped', 'hit_wicket')),
  dismissed_batter   TEXT,
  fielder_name       TEXT,
  shot_zone          TEXT,                       -- e.g., 'deep mid-wicket', 'cover', 'fine leg'
  delivery_speed_kph NUMERIC(5,1),
  commentary         TEXT,                       -- populated async by Gemini (or immediate deterministic fallback)
  commentary_source  TEXT NOT NULL DEFAULT 'pending' CHECK (commentary_source IN ('pending', 'fallback', 'ai')),
  score_snapshot     JSONB NOT NULL,             -- { runs, wickets, overs, legalBalls, runRate, target, reqRunRate }
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (match_id, match_epoch, seq)
);

-- Hot query index for replay: GET /balls?since=X and WS reconnect
CREATE INDEX idx_balls_replay ON balls (match_id, match_epoch, seq ASC);
CREATE INDEX idx_balls_innings_over ON balls (match_id, match_epoch, innings, over_number);

-- 4. PREDICTIONS (M4)
CREATE TABLE predictions (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id       TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  match_epoch    INTEGER NOT NULL DEFAULT 1,
  user_id        UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  innings        INTEGER NOT NULL CHECK (innings IN (1, 2)),
  over_number    INTEGER NOT NULL CHECK (over_number >= 1), -- 1-based over number for API clarity (Over 1, Over 2...)
  bucket         TEXT NOT NULL CHECK (bucket IN ('0-5', '6-10', '11+')),
  actual_runs    INTEGER,
  actual_bucket  TEXT CHECK (actual_bucket IN ('0-5', '6-10', '11+')),
  points_awarded INTEGER,                        -- 10, 3, or 0
  scored_at      TIMESTAMPTZ,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (match_id, match_epoch, user_id, innings, over_number)
);

CREATE INDEX idx_predictions_scoring ON predictions (match_id, match_epoch, innings, over_number) WHERE scored_at IS NULL;
CREATE INDEX idx_predictions_leaderboard ON predictions (match_id, match_epoch, user_id);

-- 5. CHAT MESSAGES (M5)
CREATE TABLE chat_messages (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id    TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  match_epoch INTEGER NOT NULL DEFAULT 1,
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  user_name   TEXT NOT NULL,
  text        TEXT NOT NULL CHECK (LENGTH(text) BETWEEN 1 AND 500),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_chat_match_recent ON chat_messages (match_id, created_at DESC);

-- 6. INNINGS SUMMARIES (G2)
CREATE TABLE innings_summaries (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id     TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  match_epoch  INTEGER NOT NULL DEFAULT 1,
  innings      INTEGER NOT NULL CHECK (innings IN (1, 2)),
  headline     TEXT NOT NULL,
  highlights   JSONB NOT NULL,                   -- exact array of 3 strings with ball seq references
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (match_id, match_epoch, innings)
);

-- 7. PUSH SUBSCRIPTIONS (Bonus 1)
CREATE TABLE push_subscriptions (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    UUID REFERENCES users(id) ON DELETE CASCADE,
  match_id   TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  endpoint   TEXT NOT NULL UNIQUE,
  p256dh     TEXT NOT NULL,
  auth       TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
```

## Seeding Rules (Idempotent Startup Script)
On server boot (under a Postgres advisory lock so `api-1` and `api-2` don't race):
1. Upsert default admin user: `admin@krikbuzz.live` / password from `ADMIN_SEED_PASSWORD` (default `Admin@1234`, hashed with `bcryptjs` cost 10), `role = 'admin'`.
2. Upsert default fan user for quick demo login: `fan@krikbuzz.live` / `Fan@1234`, `role = 'fan'`.
3. Upsert match `id = 'demo'` (`IND vs AUS — Krikbuzz T5 Live`, `format_overs = 5` — 5 overs per innings means 30–35 balls per innings = ~65 seconds per innings, so evaluators see over transitions, prediction scoring, innings summaries, and full match chases within 2 minutes!).
