-- 1. USERS & ROLES (M1)
CREATE TABLE IF NOT EXISTS users (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email         TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  name          TEXT NOT NULL,
  role          TEXT NOT NULL DEFAULT 'fan' CHECK (role IN ('fan', 'admin')),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_users_email ON users (LOWER(email));

-- 2. MATCHES (M2)
CREATE TABLE IF NOT EXISTS matches (
  id              TEXT PRIMARY KEY,
  title           TEXT NOT NULL,
  team_a          TEXT NOT NULL,
  team_b          TEXT NOT NULL,
  team_a_short    TEXT NOT NULL,
  team_b_short    TEXT NOT NULL,
  format_overs    INTEGER NOT NULL DEFAULT 5,
  status          TEXT NOT NULL DEFAULT 'live' CHECK (status IN ('scheduled', 'live', 'innings_break', 'completed')),
  match_epoch     INTEGER NOT NULL DEFAULT 1,
  last_seq        INTEGER NOT NULL DEFAULT 0,
  current_innings INTEGER NOT NULL DEFAULT 1 CHECK (current_innings IN (1, 2)),
  state_json      JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. BALLS (M2, M3, M6)
CREATE TABLE IF NOT EXISTS balls (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id           TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  match_epoch        INTEGER NOT NULL DEFAULT 1,
  seq                INTEGER NOT NULL,
  innings            INTEGER NOT NULL CHECK (innings IN (1, 2)),
  over_number        INTEGER NOT NULL CHECK (over_number >= 1),
  ball_in_over       INTEGER NOT NULL CHECK (ball_in_over >= 0 AND ball_in_over <= 6),
  is_legal           BOOLEAN NOT NULL DEFAULT TRUE,
  striker_name       TEXT NOT NULL,
  non_striker_name   TEXT NOT NULL,
  bowler_name        TEXT NOT NULL,
  runs_off_bat       INTEGER NOT NULL DEFAULT 0 CHECK (runs_off_bat >= 0 AND runs_off_bat <= 6),
  extra_runs         INTEGER NOT NULL DEFAULT 0 CHECK (extra_runs >= 0),
  extra_type         TEXT NOT NULL CHECK (extra_type IN ('none', 'wide', 'no_ball', 'bye', 'leg_bye')),
  total_runs         INTEGER NOT NULL,
  is_wicket          BOOLEAN NOT NULL DEFAULT FALSE,
  wicket_type        TEXT CHECK (wicket_type IN ('bowled', 'caught', 'lbw', 'run_out', 'stumped', 'hit_wicket')),
  dismissed_batter   TEXT,
  fielder_name       TEXT,
  shot_zone          TEXT,
  delivery_speed_kph NUMERIC(5,1),
  commentary         TEXT NOT NULL DEFAULT '',
  commentary_source  TEXT NOT NULL DEFAULT 'fallback' CHECK (commentary_source IN ('pending', 'fallback', 'ai')),
  score_snapshot     JSONB NOT NULL,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (match_id, match_epoch, seq)
);

CREATE INDEX IF NOT EXISTS idx_balls_replay ON balls (match_id, match_epoch, seq ASC);
CREATE INDEX IF NOT EXISTS idx_balls_innings_over ON balls (match_id, match_epoch, innings, over_number);

-- 4. PREDICTIONS (M4)
CREATE TABLE IF NOT EXISTS predictions (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id       TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  match_epoch    INTEGER NOT NULL DEFAULT 1,
  user_id        UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  innings        INTEGER NOT NULL CHECK (innings IN (1, 2)),
  over_number    INTEGER NOT NULL CHECK (over_number >= 1),
  bucket         TEXT NOT NULL CHECK (bucket IN ('0-5', '6-10', '11+')),
  actual_runs    INTEGER,
  actual_bucket  TEXT CHECK (actual_bucket IN ('0-5', '6-10', '11+')),
  points_awarded INTEGER,
  scored_at      TIMESTAMPTZ,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (match_id, match_epoch, user_id, innings, over_number)
);

CREATE INDEX IF NOT EXISTS idx_predictions_scoring ON predictions (match_id, match_epoch, innings, over_number) WHERE scored_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_predictions_leaderboard ON predictions (match_id, match_epoch, user_id);

-- 5. CHAT MESSAGES (M5)
CREATE TABLE IF NOT EXISTS chat_messages (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id    TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  match_epoch INTEGER NOT NULL DEFAULT 1,
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  user_name   TEXT NOT NULL,
  text        TEXT NOT NULL CHECK (LENGTH(text) BETWEEN 1 AND 500),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_chat_match_recent ON chat_messages (match_id, created_at DESC);

-- 6. INNINGS SUMMARIES (G2)
CREATE TABLE IF NOT EXISTS innings_summaries (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id     TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  match_epoch  INTEGER NOT NULL DEFAULT 1,
  innings      INTEGER NOT NULL CHECK (innings IN (1, 2)),
  headline     TEXT NOT NULL,
  highlights   JSONB NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (match_id, match_epoch, innings)
);

-- 7. PUSH SUBSCRIPTIONS (Bonus 1)
CREATE TABLE IF NOT EXISTS push_subscriptions (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    UUID REFERENCES users(id) ON DELETE CASCADE,
  match_id   TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  endpoint   TEXT NOT NULL UNIQUE,
  p256dh     TEXT NOT NULL,
  auth       TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
