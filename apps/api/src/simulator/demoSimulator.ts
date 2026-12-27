import {
  buildDeterministicCommentary,
  buildMatchConfig,
  DEFAULT_DEMO_CONFIG,
  formatOverDisplay,
  formatOvers,
  getBucket,
  reduceMatchState,
  scorePrediction,
  type BallEvent,
  type ExtraType,
  type LeaderboardEntry,
  type MatchConfig,
  type MatchScorecard,
  type WicketType,
} from "@krikbuzz/shared";
import type { Database, Queryable } from "../db.ts";
import type { RedisBus } from "../redis.ts";
import { enhanceBallCommentaryAsync, generateInningsSummaryAsync } from "../ai/services.ts";
import { sendWicketPushNotifications } from "../push.ts";
import { getEnv } from "../config/env.ts";
import { metrics } from "../metrics.ts";

export type SimForceEvent =
  | "zero"
  | "one"
  | "two"
  | "three"
  | "four"
  | "six"
  | "wicket"
  | "wide"
  | "no_ball";

export function rowToMatchConfig(row: {
  id: string;
  title: string;
  team_a: string;
  team_b: string;
  team_a_short: string;
  team_b_short: string;
  format_overs: number;
  config_json?: Partial<MatchConfig> | null;
}): MatchConfig {
  const cfg = row.config_json;
  if (cfg && Array.isArray(cfg.teamAPlayers) && Array.isArray(cfg.teamBPlayers)) {
    return buildMatchConfig({
      id: row.id,
      title: row.title,
      teamA: row.team_a,
      teamB: row.team_b,
      teamAShort: row.team_a_short,
      teamBShort: row.team_b_short,
      formatOvers: Number(row.format_overs),
      teamAPlayers: cfg.teamAPlayers,
      teamBPlayers: cfg.teamBPlayers,
      teamABowlers: cfg.teamABowlers,
      teamBBowlers: cfg.teamBBowlers,
    });
  }
  if (row.id === "demo") {
    return {
      ...DEFAULT_DEMO_CONFIG,
      title: row.title || DEFAULT_DEMO_CONFIG.title,
      teamA: row.team_a || DEFAULT_DEMO_CONFIG.teamA,
      teamB: row.team_b || DEFAULT_DEMO_CONFIG.teamB,
      teamAShort: row.team_a_short || DEFAULT_DEMO_CONFIG.teamAShort,
      teamBShort: row.team_b_short || DEFAULT_DEMO_CONFIG.teamBShort,
      formatOvers: Number(row.format_overs || DEFAULT_DEMO_CONFIG.formatOvers),
    };
  }
  return buildMatchConfig({
    id: row.id,
    title: row.title,
    teamA: row.team_a,
    teamB: row.team_b,
    teamAShort: row.team_a_short,
    teamBShort: row.team_b_short,
    formatOvers: Number(row.format_overs || 5),
  });
}

export async function loadMatchBalls(q: Queryable, matchId: string, matchEpoch: number): Promise<BallEvent[]> {
  const { rows } = await q.query<{ balls: BallEvent[] | string }>(
    `SELECT balls FROM match_overs WHERE match_id = $1 AND match_epoch = $2 ORDER BY innings ASC, over_number ASC`,
    [matchId, matchEpoch]
  );
  const all: BallEvent[] = [];
  for (const r of rows) {
    const arr = typeof r.balls === "string" ? (JSON.parse(r.balls) as BallEvent[]) : r.balls;
    if (Array.isArray(arr)) {
      for (const b of arr) all.push(b);
    }
  }
  return all.sort((a, b) => a.seq - b.seq);
}

const SHOT_ZONES = ["cover", "mid-wicket", "long-on", "third man", "square leg", "point", "straight"];
const FIELDERS = ["M. Marsh", "S. Smith", "G. Maxwell", "P. Cummins", "V. Kohli", "R. Jadeja", "H. Pandya"];

function pickRandom<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

export function computeDeliveryOverPosition(
  preLegalBalls: number,
  isLegal: boolean
): { overNumber: number; ballInOver: number; overDisplay: string } {
  const overNumber = Math.floor(preLegalBalls / 6) + 1;
  const postLegalBalls = preLegalBalls + (isLegal ? 1 : 0);
  const ballInOver = postLegalBalls - (overNumber - 1) * 6;
  return {
    overNumber,
    ballInOver,
    overDisplay: formatOverDisplay(overNumber, ballInOver),
  };
}

function generateDeliveryOutcome(
  isFreeHit: boolean,
  forceEvent?: SimForceEvent | null
): {
  runsOffBat: number;
  extraRuns: number;
  extraType: ExtraType;
  isLegal: boolean;
  isWicket: boolean;
  wicketType: WicketType | null;
} {
  if (forceEvent === "zero") return { runsOffBat: 0, extraRuns: 0, extraType: "none", isLegal: true, isWicket: false, wicketType: null };
  if (forceEvent === "one") return { runsOffBat: 1, extraRuns: 0, extraType: "none", isLegal: true, isWicket: false, wicketType: null };
  if (forceEvent === "two") return { runsOffBat: 2, extraRuns: 0, extraType: "none", isLegal: true, isWicket: false, wicketType: null };
  if (forceEvent === "three") return { runsOffBat: 3, extraRuns: 0, extraType: "none", isLegal: true, isWicket: false, wicketType: null };
  if (forceEvent === "four") return { runsOffBat: 4, extraRuns: 0, extraType: "none", isLegal: true, isWicket: false, wicketType: null };
  if (forceEvent === "six") return { runsOffBat: 6, extraRuns: 0, extraType: "none", isLegal: true, isWicket: false, wicketType: null };
  if (forceEvent === "wide") return { runsOffBat: 0, extraRuns: 1, extraType: "wide", isLegal: false, isWicket: false, wicketType: null };
  if (forceEvent === "no_ball") return { runsOffBat: 1, extraRuns: 1, extraType: "no_ball", isLegal: false, isWicket: false, wicketType: null };
  if (forceEvent === "wicket") {
    return {
      runsOffBat: 0,
      extraRuns: 0,
      extraType: "none",
      isLegal: true,
      isWicket: true,
      wicketType: isFreeHit ? "run_out" : pickRandom(["bowled", "caught", "lbw", "run_out"]),
    };
  }

  const r = Math.random();
  if (r < 0.26) return { runsOffBat: 0, extraRuns: 0, extraType: "none", isLegal: true, isWicket: false, wicketType: null };
  if (r < 0.56) return { runsOffBat: 1, extraRuns: 0, extraType: "none", isLegal: true, isWicket: false, wicketType: null };
  if (r < 0.67) return { runsOffBat: 2, extraRuns: 0, extraType: "none", isLegal: true, isWicket: false, wicketType: null };
  if (r < 0.82) return { runsOffBat: 4, extraRuns: 0, extraType: "none", isLegal: true, isWicket: false, wicketType: null };
  if (r < 0.89) return { runsOffBat: 6, extraRuns: 0, extraType: "none", isLegal: true, isWicket: false, wicketType: null };
  if (r < 0.94) {
    return {
      runsOffBat: 0,
      extraRuns: 0,
      extraType: "none",
      isLegal: true,
      isWicket: true,
      wicketType: isFreeHit ? "run_out" : pickRandom(["bowled", "caught", "lbw", "run_out"]),
    };
  }
  if (r < 0.98) return { runsOffBat: 0, extraRuns: 1, extraType: "wide", isLegal: false, isWicket: false, wicketType: null };
  return { runsOffBat: Math.random() < 0.4 ? 4 : 0, extraRuns: 1, extraType: "no_ball", isLegal: false, isWicket: false, wicketType: null };
}

export async function getLeaderboard(
  db: Database,
  matchId: string,
  matchEpoch: number,
  currentUserId?: string
): Promise<{ leaderboard: LeaderboardEntry[]; currentUserRank: LeaderboardEntry | null }> {
  const { rows } = await db.query<{
    user_id: string;
    name: string;
    points_awarded: number;
  }>(
    `SELECT p.user_id, u.name, p.points_awarded
     FROM predictions p
     JOIN users u ON u.id = p.user_id
     WHERE p.match_id = $1 AND p.match_epoch = $2 AND p.scored_at IS NOT NULL
     ORDER BY p.innings ASC, p.over_number ASC`,
    [matchId, matchEpoch]
  );

  const byUser = new Map<string, { userId: string; name: string; points: number; predictionsCount: number; exactHits: number; streak: number }>();
  for (const r of rows) {
    let entry = byUser.get(r.user_id);
    if (!entry) {
      entry = { userId: r.user_id, name: r.name, points: 0, predictionsCount: 0, exactHits: 0, streak: 0 };
      byUser.set(r.user_id, entry);
    }
    const pts = Number(r.points_awarded);
    entry.points += pts;
    entry.predictionsCount += 1;
    if (pts === 10) {
      entry.exactHits += 1;
      entry.streak += 1;
    } else {
      entry.streak = 0;
    }
  }

  const sorted = [...byUser.values()].sort(
    (a, b) => b.points - a.points || b.exactHits - a.exactHits || a.userId.localeCompare(b.userId)
  );

  let currentRank = 1;
  const leaderboard: LeaderboardEntry[] = sorted.map((item, idx) => {
    if (idx > 0 && item.points < sorted[idx - 1].points) {
      currentRank = idx + 1;
    }
    return { rank: currentRank, ...item };
  });

  const currentUserRank = currentUserId ? leaderboard.find((e) => e.userId === currentUserId) ?? null : null;
  return { leaderboard, currentUserRank };
}

export async function stepSimulation(
  db: Database,
  redis: RedisBus,
  matchId: string,
  forceEvent?: SimForceEvent | null
): Promise<{ ball: BallEvent | null; scorecard: MatchScorecard }> {
  const txOut = await db.withTx(async (tx) => {
    const matchRes = await tx.query<{
      id: string;
      title: string;
      team_a: string;
      team_b: string;
      team_a_short: string;
      team_b_short: string;
      format_overs: number;
      config_json: Partial<MatchConfig> | null;
      match_epoch: number;
      last_seq: number;
      status: string;
      current_innings: number;
      state_json: MatchScorecard;
    }>(
      `SELECT id, title, team_a, team_b, team_a_short, team_b_short, format_overs, config_json, match_epoch, last_seq, status, current_innings, state_json
       FROM matches WHERE id = $1 FOR UPDATE`,
      [matchId]
    );

    if (matchRes.rows.length === 0) {
      throw new Error(`Match ${matchId} not found`);
    }
    const matchRow = matchRes.rows[0];
    const config = rowToMatchConfig(matchRow);
    const matchEpoch = Number(matchRow.match_epoch);

    const existingBalls = await loadMatchBalls(tx, matchId, matchEpoch);
    const preScorecard =
      Number(matchRow.last_seq) > 0 && matchRow.state_json?.innings1
        ? matchRow.state_json
        : reduceMatchState(config, existingBalls);

    if (preScorecard.status === "completed") {
      return { ball: null, scorecard: preScorecard, matchEpoch, scoredOver: null, inningsJustEnded: null };
    }

    const activeInnings: 1 | 2 = preScorecard.innings1.isComplete ? 2 : 1;
    const innState = activeInnings === 1 ? preScorecard.innings1 : preScorecard.innings2;
    const nextSeq = Number(matchRow.last_seq) + 1;

    const outcome = generateDeliveryOutcome(innState.isFreeHit, forceEvent);
    const totalRuns = outcome.runsOffBat + outcome.extraRuns;
    const postLegalBalls = innState.legalBalls + (outcome.isLegal ? 1 : 0);
    const { overNumber, ballInOver, overDisplay } = computeDeliveryOverPosition(innState.legalBalls, outcome.isLegal);
    const postRuns = innState.runs + totalRuns;
    const postWickets = innState.wickets + (outcome.isWicket ? 1 : 0);
    const postOvers = formatOvers(postLegalBalls);
    const postRunRate = postLegalBalls > 0 ? Math.round(((postRuns * 6) / postLegalBalls) * 100) / 100 : 0;
    const target = activeInnings === 2 ? preScorecard.target : null;
    const ballsRem = activeInnings === 2 ? Math.max(0, config.formatOvers * 6 - postLegalBalls) : 0;
    const reqRunRate =
      activeInnings === 2 && target !== null && ballsRem > 0 && postRuns < target
        ? Math.round((((target - postRuns) * 6) / ballsRem) * 100) / 100
        : null;

    const scoreSnapshot = {
      runs: postRuns,
      wickets: postWickets,
      overs: postOvers,
      legalBalls: postLegalBalls,
      runRate: postRunRate,
      target,
      reqRunRate,
    };

    const shotZone = outcome.runsOffBat > 0 ? pickRandom(SHOT_ZONES) : null;
    const fielderName =
      outcome.isWicket && (outcome.wicketType === "caught" || outcome.wicketType === "run_out")
        ? pickRandom([...FIELDERS, ...config.teamABowlers, ...config.teamBBowlers])
        : null;
    const isSpinner =
      innState.currentBowler.includes("Yadav") ||
      innState.currentBowler.includes("Patel") ||
      innState.currentBowler.includes("Zampa") ||
      innState.currentBowler.includes("Maxwell") ||
      innState.currentBowler.includes("Rashid") ||
      innState.currentBowler.includes("Santner") ||
      innState.currentBowler.includes("Maharaj");
    const speedKph = isSpinner
      ? Math.round((84.5 + Math.random() * 8.5) * 10) / 10
      : Math.round((134.2 + Math.random() * 13.4) * 10) / 10;

    const dismissedBatter = outcome.isWicket ? innState.striker : null;
    const commentary = buildDeterministicCommentary({
      seq: nextSeq,
      striker: innState.striker,
      bowler: innState.currentBowler,
      runsOffBat: outcome.runsOffBat,
      extraRuns: outcome.extraRuns,
      extraType: outcome.extraType,
      totalRuns,
      isWicket: outcome.isWicket,
      wicketType: outcome.wicketType,
      dismissedBatter,
      fielderName,
      shotZone,
      deliverySpeedKph: speedKph,
      score: { runs: postRuns, wickets: postWickets, overs: postOvers },
      battingShort: innState.battingTeamShort,
    });

    const nowIso = new Date().toISOString();
    const candidateBall: BallEvent = {
      seq: nextSeq,
      matchId,
      matchEpoch,
      innings: activeInnings,
      over: overNumber,
      ballInOver,
      overDisplay,
      isLegal: outcome.isLegal,
      striker: innState.striker,
      nonStriker: innState.nonStriker,
      bowler: innState.currentBowler,
      runsOffBat: outcome.runsOffBat,
      extraRuns: outcome.extraRuns,
      extraType: outcome.extraType,
      totalRuns,
      isWicket: outcome.isWicket,
      wicketType: outcome.wicketType,
      dismissedBatter,
      fielderName,
      shotZone,
      deliverySpeedKph: speedKph,
      commentary,
      commentarySource: "fallback",
      score: scoreSnapshot,
      createdAt: nowIso,
    };

    const nextScorecard = reduceMatchState(config, [...existingBalls, candidateBall]);
    const postInn = activeInnings === 1 ? nextScorecard.innings1 : nextScorecard.innings2;
    const inningsJustEnded =
      postInn.isComplete && !(activeInnings === 1 ? preScorecard.innings1.isComplete : preScorecard.innings2.isComplete);
    const overCompleted = (outcome.isLegal && postLegalBalls % 6 === 0) || inningsJustEnded;

    const overRes = await tx.query<{ over_runs: number }>(
      `INSERT INTO match_overs (
        match_id, match_epoch, innings, over_number, bowler_name, over_runs, over_wickets, is_complete, balls, updated_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, NOW())
      ON CONFLICT (match_id, match_epoch, innings, over_number) DO UPDATE SET
        bowler_name = EXCLUDED.bowler_name,
        over_runs = match_overs.over_runs + EXCLUDED.over_runs,
        over_wickets = match_overs.over_wickets + EXCLUDED.over_wickets,
        is_complete = match_overs.is_complete OR EXCLUDED.is_complete,
        balls = COALESCE(match_overs.balls, '[]'::jsonb) || EXCLUDED.balls,
        updated_at = NOW()
      RETURNING over_runs`,
      [
        matchId,
        matchEpoch,
        activeInnings,
        overNumber,
        candidateBall.bowler,
        totalRuns,
        outcome.isWicket ? 1 : 0,
        overCompleted,
        JSON.stringify([candidateBall]),
      ]
    );

    await tx.query(
      `UPDATE matches
       SET last_seq = $1, current_innings = $2, status = $3, state_json = $4::jsonb, updated_at = NOW()
       WHERE id = $5`,
      [nextSeq, nextScorecard.currentInnings, nextScorecard.status, JSON.stringify(nextScorecard), matchId]
    );

    let scoredOver: { overNumber: number; actualRuns: number; actualBucket: ReturnType<typeof getBucket> } | null = null;
    if (overCompleted) {
      const actualRuns = Number(overRes.rows[0]?.over_runs ?? 0);
      const actualBucket = getBucket(actualRuns);

      const pendingPreds = await tx.query<{ id: string; bucket: "0-5" | "6-10" | "11+" }>(
        `SELECT id, bucket FROM predictions
         WHERE match_id = $1 AND match_epoch = $2 AND innings = $3 AND over_number = $4 AND scored_at IS NULL
         FOR UPDATE`,
        [matchId, matchEpoch, activeInnings, overNumber]
      );
      for (const pred of pendingPreds.rows) {
        const { points } = scorePrediction(pred.bucket, actualRuns);
        await tx.query(
          `UPDATE predictions
           SET actual_runs = $1, actual_bucket = $2, points_awarded = $3, scored_at = NOW()
           WHERE id = $4 AND scored_at IS NULL`,
          [actualRuns, actualBucket, points, pred.id]
        );
      }
      scoredOver = { overNumber, actualRuns, actualBucket };
    }

    return {
      ball: candidateBall,
      scorecard: nextScorecard,
      matchEpoch,
      scoredOver,
      inningsJustEnded: inningsJustEnded ? activeInnings : null,
    };
  });

  if (txOut.ball) {
    await redis.pushBallToRingBuffer(matchId, txOut.matchEpoch, txOut.ball);
    await redis.delCache("krikbuzz:cache:matches");
    await redis.publish(`krikbuzz:match:${matchId}:events`, JSON.stringify({ type: "ball", ...txOut.ball }));

    if (txOut.scoredOver) {
      const { leaderboard } = await getLeaderboard(db, matchId, txOut.matchEpoch);
      await redis.setCache(`krikbuzz:cache:leaderboard:${matchId}:${txOut.matchEpoch}`, JSON.stringify({ leaderboard }), 10);
      await redis.publish(
        `krikbuzz:match:${matchId}:events`,
        JSON.stringify({
          type: "leaderboard_update",
          overScored: txOut.scoredOver.overNumber,
          actualRuns: txOut.scoredOver.actualRuns,
          actualBucket: txOut.scoredOver.actualBucket,
          leaderboard,
        })
      );
    }

    const ball = txOut.ball;
    setImmediate(() => {
      enhanceBallCommentaryAsync(db, redis, ball).catch(() => {});
      if (ball.isWicket) {
        sendWicketPushNotifications(db, ball).catch(() => {});
      }
      if (txOut.inningsJustEnded) {
        generateInningsSummaryAsync(db, redis, matchId, txOut.matchEpoch, txOut.inningsJustEnded).catch(() => {});
      }
    });
  }

  return { ball: txOut.ball, scorecard: txOut.scorecard };
}

export async function undoLastBall(db: Database, redis: RedisBus, matchId: string): Promise<MatchScorecard> {
  const txOut = await db.withTx(async (tx) => {
    const matchRes = await tx.query<{
      id: string;
      title: string;
      team_a: string;
      team_b: string;
      team_a_short: string;
      team_b_short: string;
      format_overs: number;
      config_json: Partial<MatchConfig> | null;
      match_epoch: number;
    }>(
      `SELECT id, title, team_a, team_b, team_a_short, team_b_short, format_overs, config_json, match_epoch
       FROM matches WHERE id = $1 FOR UPDATE`,
      [matchId]
    );
    if (matchRes.rows.length === 0) throw new Error(`Match ${matchId} not found`);
    const matchRow = matchRes.rows[0];
    const matchEpoch = Number(matchRow.match_epoch);
    const config = rowToMatchConfig(matchRow);

    const existingBalls = await loadMatchBalls(tx, matchId, matchEpoch);
    if (existingBalls.length === 0) {
      return { matchEpoch, remaining: [], scorecard: reduceMatchState(config, []) };
    }

    const removed = existingBalls[existingBalls.length - 1];
    const remaining = existingBalls.slice(0, -1);

    const overRes = await tx.query<{ balls: BallEvent[] | string }>(
      `SELECT balls FROM match_overs WHERE match_id = $1 AND match_epoch = $2 AND innings = $3 AND over_number = $4`,
      [matchId, matchEpoch, removed.innings, removed.over]
    );
    if (overRes.rows.length > 0) {
      const raw = overRes.rows[0].balls;
      const arr = typeof raw === "string" ? (JSON.parse(raw) as BallEvent[]) : raw;
      const nextArr = arr.filter((b) => b.seq !== removed.seq);
      if (nextArr.length === 0) {
        await tx.query(
          `DELETE FROM match_overs WHERE match_id = $1 AND match_epoch = $2 AND innings = $3 AND over_number = $4`,
          [matchId, matchEpoch, removed.innings, removed.over]
        );
      } else {
        const runsSum = nextArr.reduce((s, b) => s + b.totalRuns, 0);
        const wktsSum = nextArr.reduce((s, b) => s + (b.isWicket ? 1 : 0), 0);
        await tx.query(
          `UPDATE match_overs SET balls = $5::jsonb, over_runs = $6, over_wickets = $7, is_complete = FALSE, updated_at = NOW()
           WHERE match_id = $1 AND match_epoch = $2 AND innings = $3 AND over_number = $4`,
          [matchId, matchEpoch, removed.innings, removed.over, JSON.stringify(nextArr), runsSum, wktsSum]
        );
      }
    }

    const nextScorecard = reduceMatchState(config, remaining);
    await tx.query(
      `UPDATE matches SET last_seq = $1, current_innings = $2, status = $3, state_json = $4::jsonb, updated_at = NOW() WHERE id = $5`,
      [nextScorecard.lastSeq, nextScorecard.currentInnings, nextScorecard.status, JSON.stringify(nextScorecard), matchId]
    );
    return { matchEpoch, remaining, scorecard: nextScorecard };
  });

  await redis.hydrateBallRingBuffer(matchId, txOut.matchEpoch, txOut.remaining);
  await redis.delCache("krikbuzz:cache:matches");
  await redis.publish(
    `krikbuzz:match:${matchId}:events`,
    JSON.stringify({
      type: "scorecard_sync",
      matchEpoch: txOut.matchEpoch,
      scorecard: txOut.scorecard,
      inningsSummaries: [],
      activePredictionWindow: txOut.scorecard.activePredictionWindow ?? null,
    })
  );
  return txOut.scorecard;
}

export async function resetMatchEpoch(db: Database, redis: RedisBus, matchId: string): Promise<number> {
  const newEpoch = await db.withTx(async (tx) => {
    const mRes = await tx.query<{
      id: string;
      title: string;
      team_a: string;
      team_b: string;
      team_a_short: string;
      team_b_short: string;
      format_overs: number;
      config_json: Partial<MatchConfig> | null;
    }>(
      `SELECT id, title, team_a, team_b, team_a_short, team_b_short, format_overs, config_json
       FROM matches WHERE id = $1 FOR UPDATE`,
      [matchId]
    );
    const config = mRes.rows.length > 0 ? rowToMatchConfig(mRes.rows[0]) : DEFAULT_DEMO_CONFIG;
    const initialScorecard = reduceMatchState(config, []);

    const res = await tx.query<{ match_epoch: number }>(
      `UPDATE matches
       SET match_epoch = match_epoch + 1, last_seq = 0, current_innings = 1, status = 'live', state_json = $1::jsonb, updated_at = NOW()
       WHERE id = $2
       RETURNING match_epoch`,
      [JSON.stringify(initialScorecard), matchId]
    );
    return Number(res.rows[0].match_epoch);
  });

  await redis.delCache("krikbuzz:cache:matches");
  await redis.pruneEpochKeys(matchId, newEpoch - 2);
  await redis.publish(
    `krikbuzz:match:${matchId}:events`,
    JSON.stringify({ type: "match_reset", matchId, newEpoch, reason: "loop_restarted" })
  );

  // Retain only last 2 epochs for match overs/predictions/summaries, and keep match chat capped per match
  const minKeepEpoch = newEpoch - 1;
  if (minKeepEpoch > 1) {
    for (const table of ["match_overs", "predictions", "innings_summaries"] as const) {
      await db.query(`DELETE FROM ${table} WHERE match_id = $1 AND match_epoch < $2`, [matchId, minKeepEpoch]);
    }
  }
  await db.query(
    `DELETE FROM chat_messages
     WHERE match_id = $1
       AND id NOT IN (
         SELECT id FROM chat_messages WHERE match_id = $1 ORDER BY created_at DESC LIMIT 200
       )`,
    [matchId]
  );

  return newEpoch;
}

const SHOWCASE_MATCH_IDS = new Set(["demo", "eng-nz", "sa-pak"]);

export class DemoSimulator {
  private timer: NodeJS.Timeout | null = null;
  private intervalMs: number;
  private paused = false;
  private ticking = false;
  private stopped = false;
  private readonly db: Database;
  private readonly redis: RedisBus;
  private readonly instanceId: string;

  constructor(db: Database, redis: RedisBus, instanceId: string) {
    this.db = db;
    this.redis = redis;
    this.instanceId = instanceId;
    this.intervalMs = getEnv().SIMULATOR_INTERVAL_MS;
  }

  start(): void {
    if (this.timer) return;
    this.stopped = false;
    this.scheduleNext(this.intervalMs);
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
  }

  setIntervalMs(ms: number): void {
    this.intervalMs = Math.max(300, Math.min(60000, ms));
  }

  private scheduleNext(delayMs: number): void {
    if (this.stopped) return;
    this.timer = setTimeout(async () => {
      const started = Date.now();
      try {
        await this.tick();
      } catch {
        // Keep simulator loop alive across transient errors
      }
      const elapsed = Date.now() - started;
      if (!this.stopped) {
        this.scheduleNext(Math.max(200, this.intervalMs - elapsed));
      }
    }, delayMs);
    this.timer.unref?.();
  }

  private async tick(): Promise<void> {
    if (this.paused || this.ticking || this.stopped) return;
    this.ticking = true;
    try {
      const { rows } = await this.db.query<{
        id: string;
        status: string;
        updated_at: string;
        last_seq: number;
      }>(`SELECT id, status, updated_at, last_seq FROM matches WHERE auto_sim = TRUE ORDER BY (id = 'demo') DESC, id ASC`);

      for (const match of rows) {
        if (match.status === "scheduled") continue;
        // Tick all live auto_sim matches concurrently whenever at least one viewer is active
        // (background simulation uses 0 Gemini tokens; only open matches can trigger Gemini features)
        const needsInitialSeed = SHOWCASE_MATCH_IDS.has(match.id) && Number(match.last_seq) < 2;
        if (!metrics.isSimDemandActive() && !needsInitialSeed) {
          continue;
        }
        const isLeader = await this.redis.acquireSimLock(`krikbuzz:lock:simulator:${match.id}`, this.instanceId, 6000);
        if (!isLeader) continue;

        const ageMs = Date.now() - new Date(match.updated_at).getTime();
        if (match.status === "innings_break") {
          if (ageMs < 6000) continue;
          await stepSimulation(this.db, this.redis, match.id);
          continue;
        }
        if (match.status === "completed") {
          // Loop default showcase matches indefinitely when active; custom matches stay completed
          if (SHOWCASE_MATCH_IDS.has(match.id) && ageMs >= 10000) {
            await resetMatchEpoch(this.db, this.redis, match.id);
          }
          continue;
        }
        await stepSimulation(this.db, this.redis, match.id);
      }
    } finally {
      this.ticking = false;
    }
  }
}
