-- 0002: Multi-match configuration, over-by-over JSONB array storage, and flexible Admin ID / OAuth columns

ALTER TABLE users ADD COLUMN IF NOT EXISTS username TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username_unique ON users (username) WHERE username IS NOT NULL;
ALTER TABLE users ALTER COLUMN password_hash DROP NOT NULL;
ALTER TABLE users ADD COLUMN IF NOT EXISTS auth_provider TEXT NOT NULL DEFAULT 'local';
ALTER TABLE users ADD COLUMN IF NOT EXISTS provider_subject TEXT;

ALTER TABLE matches ADD COLUMN IF NOT EXISTS config_json JSONB;
ALTER TABLE matches ADD COLUMN IF NOT EXISTS auto_sim BOOLEAN NOT NULL DEFAULT TRUE;

CREATE TABLE IF NOT EXISTS match_overs (
  match_id     TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  match_epoch  INTEGER NOT NULL DEFAULT 1,
  innings      INTEGER NOT NULL CHECK (innings IN (1, 2)),
  over_number  INTEGER NOT NULL CHECK (over_number >= 1),
  bowler_name  TEXT NOT NULL,
  over_runs    INTEGER NOT NULL DEFAULT 0,
  over_wickets INTEGER NOT NULL DEFAULT 0,
  is_complete  BOOLEAN NOT NULL DEFAULT FALSE,
  balls        JSONB NOT NULL DEFAULT '[]'::jsonb,
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (match_id, match_epoch, innings, over_number)
);

CREATE INDEX IF NOT EXISTS idx_match_overs_lookup
  ON match_overs (match_id, match_epoch, innings, over_number);

CREATE INDEX IF NOT EXISTS idx_chat_match_id_msg
  ON chat_messages (match_id, id);

-- Migrate any active-epoch legacy balls rows into compact over arrays before reclaiming table space
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'balls'
  ) THEN
    INSERT INTO match_overs (match_id, match_epoch, innings, over_number, bowler_name, over_runs, over_wickets, is_complete, balls, updated_at)
    SELECT
      b.match_id,
      b.match_epoch,
      b.innings,
      b.over_number,
      MAX(b.bowler_name) AS bowler_name,
      COALESCE(SUM(b.total_runs), 0)::int AS over_runs,
      COALESCE(SUM(CASE WHEN b.is_wicket THEN 1 ELSE 0 END), 0)::int AS over_wickets,
      COUNT(*) FILTER (WHERE b.is_legal) >= 6 AS is_complete,
      jsonb_agg(
        jsonb_build_object(
          'seq', b.seq,
          'matchId', b.match_id,
          'matchEpoch', b.match_epoch,
          'innings', b.innings,
          'over', b.over_number,
          'ballInOver', b.ball_in_over,
          'isLegal', b.is_legal,
          'striker', b.striker_name,
          'nonStriker', b.non_striker_name,
          'bowler', b.bowler_name,
          'runsOffBat', b.runs_off_bat,
          'extraRuns', b.extra_runs,
          'extraType', b.extra_type,
          'totalRuns', b.total_runs,
          'isWicket', b.is_wicket,
          'wicketType', b.wicket_type,
          'dismissedBatter', b.dismissed_batter,
          'fielderName', b.fielder_name,
          'shotZone', b.shot_zone,
          'deliverySpeedKph', b.delivery_speed_kph,
          'commentary', b.commentary,
          'commentarySource', b.commentary_source,
          'score', b.score_snapshot,
          'createdAt', b.created_at
        )
        ORDER BY b.seq ASC
      ) AS balls,
      NOW() AS updated_at
    FROM balls b
    JOIN matches m ON m.id = b.match_id AND m.match_epoch = b.match_epoch
    GROUP BY b.match_id, b.match_epoch, b.innings, b.over_number
    ON CONFLICT (match_id, match_epoch, innings, over_number) DO NOTHING;

    DROP TABLE IF EXISTS balls;
  END IF;
END $$;
