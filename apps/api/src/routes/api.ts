import type { FastifyInstance } from "fastify";
import {
  AskInputSchema,
  ChatInputSchema,
  DEFAULT_DEMO_CONFIG,
  LoginSchema,
  PredictionInputSchema,
  PushSubscribeSchema,
  reduceMatchState,
  SignupSchema,
  SimulateInputSchema,
} from "@krikbuzz/shared";
import type { Database } from "../db.ts";
import type { RedisBus } from "../redis.ts";
import { getOptionalUser, hashPassword, makeRequireAdmin, requireAuth, verifyPassword, type JwtUser } from "../auth.ts";
import { answerMatchQuestion, moderateChatMessage, rowToBallEvent } from "../ai/services.ts";
import { DemoSimulator, getLeaderboard, resetMatchEpoch, stepSimulation } from "../simulator/demoSimulator.ts";
import { getVapidPublicKey } from "../push.ts";

export async function registerApiRoutes(
  app: FastifyInstance,
  db: Database,
  redis: RedisBus,
  simulator: DemoSimulator,
  instanceId: string
): Promise<void> {
  const requireAdmin = makeRequireAdmin(db);

  // 1. Health
  app.get("/api/health", async () => {
    const [dbOk, redisOk] = await Promise.all([
      db.ping().catch(() => false),
      redis.ping().catch(() => false),
    ]);
    return {
      status: "ok",
      instance: instanceId,
      db: dbOk ? "ok" : "error",
      redis: redisOk ? "ok" : "error",
    };
  });

  // 2. Auth
  app.post("/api/auth/signup", async (req, reply) => {
    const parsed = SignupSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "VALIDATION_ERROR", message: parsed.error.issues[0]?.message ?? "Invalid input" });
    }
    const { email, password, name } = parsed.data;
    const passwordHash = await hashPassword(password);

    try {
      // Strictly assign role = 'fan' regardless of any body fields
      const { rows } = await db.query<{ id: string; email: string; name: string; role: "fan" | "admin" }>(
        `INSERT INTO users (email, password_hash, name, role)
         VALUES ($1, $2, $3, 'fan')
         RETURNING id, email, name, role`,
        [email, passwordHash, name]
      );
      const user = rows[0];
      const token = app.jwt.sign({ id: user.id, email: user.email, name: user.name, role: user.role }, { expiresIn: "24h" });
      return reply.code(201).send({ token, user });
    } catch (err: unknown) {
      const code = (err as { code?: string }).code;
      if (code === "23505" || String(err).includes("unique")) {
        return reply.code(409).send({ error: "EMAIL_EXISTS", message: "An account with this email already exists" });
      }
      throw err;
    }
  });

  app.post("/api/auth/login", async (req, reply) => {
    const parsed = LoginSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "VALIDATION_ERROR", message: "Valid email and password required" });
    }
    const { email, password } = parsed.data;
    const { rows } = await db.query<{ id: string; email: string; name: string; role: "fan" | "admin"; password_hash: string }>(
      `SELECT id, email, name, role, password_hash FROM users WHERE LOWER(email) = $1 LIMIT 1`,
      [email]
    );
    if (rows.length === 0) {
      return reply.code(401).send({ error: "INVALID_CREDENTIALS", message: "Invalid email or password" });
    }
    const u = rows[0];
    const ok = await verifyPassword(password, u.password_hash);
    if (!ok) {
      return reply.code(401).send({ error: "INVALID_CREDENTIALS", message: "Invalid email or password" });
    }
    const user = { id: u.id, email: u.email, name: u.name, role: u.role };
    const token = app.jwt.sign(user, { expiresIn: "24h" });
    return reply.code(200).send({ token, user });
  });

  // 3. Matches & Balls
  app.get("/api/matches", async () => {
    const { rows } = await db.query<{
      id: string;
      title: string;
      team_a: string;
      team_b: string;
      team_a_short: string;
      team_b_short: string;
      status: string;
      match_epoch: number;
      last_seq: number;
      current_innings: number;
      state_json: unknown;
    }>(`SELECT * FROM matches ORDER BY id ASC`);

    return {
      matches: rows.map((m) => ({
        id: m.id,
        title: m.title,
        teamA: m.team_a,
        teamB: m.team_b,
        teamAShort: m.team_a_short,
        teamBShort: m.team_b_short,
        status: m.status,
        matchEpoch: Number(m.match_epoch),
        lastSeq: Number(m.last_seq),
        currentInnings: Number(m.current_innings),
        scorecard: m.state_json,
      })),
    };
  });

  app.get("/api/matches/:id/balls", async (req, reply) => {
    const { id } = req.params as { id: string };
    const q = req.query as { since?: string; epoch?: string };

    let since = 0;
    if (q.since !== undefined) {
      const n = Number(q.since);
      if (!Number.isInteger(n) || n < 0 || !Number.isSafeInteger(n)) {
        return reply.code(400).send({ error: "INVALID_CURSOR", message: "since must be a non-negative integer" });
      }
      since = n;
    }

    const matchRes = await db.query<{ match_epoch: number; last_seq: number }>(
      `SELECT match_epoch, last_seq FROM matches WHERE id = $1`,
      [id]
    );
    if (matchRes.rows.length === 0) {
      return reply.code(404).send({ error: "MATCH_NOT_FOUND", message: "Match not found" });
    }
    const currentEpoch = Number(matchRes.rows[0].match_epoch);
    const lastSeq = Number(matchRes.rows[0].last_seq);
    const epoch = q.epoch !== undefined && Number.isInteger(Number(q.epoch)) ? Number(q.epoch) : currentEpoch;

    const { rows } = await db.query<Record<string, unknown>>(
      `SELECT * FROM balls
       WHERE match_id = $1 AND match_epoch = $2 AND seq > $3
       ORDER BY seq ASC`,
      [id, epoch, since]
    );

    return {
      matchId: id,
      matchEpoch: epoch,
      lastSeq,
      balls: rows.map(rowToBallEvent),
    };
  });

  // 4. Predictions & Leaderboard
  app.post("/api/matches/:id/predictions", { preHandler: requireAuth }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsed = PredictionInputSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "VALIDATION_ERROR", message: parsed.error.issues[0]?.message ?? "Invalid prediction" });
    }
    const { innings, over, bucket } = parsed.data;
    const user = req.user as JwtUser;

    try {
      const prediction = await db.withTx(async (tx) => {
        const matchRes = await tx.query<{
          match_epoch: number;
          format_overs: number;
          status: string;
          current_innings: number;
        }>(`SELECT match_epoch, format_overs, status, current_innings FROM matches WHERE id = $1 FOR UPDATE`, [id]);

        if (matchRes.rows.length === 0) {
          throw Object.assign(new Error("Match not found"), { statusCode: 404, code: "MATCH_NOT_FOUND" });
        }
        const m = matchRes.rows[0];
        if (over > Number(m.format_overs)) {
          throw Object.assign(new Error(`Over must be between 1 and ${m.format_overs}`), { statusCode: 400, code: "INVALID_OVER" });
        }
        if (m.status === "completed" || innings < Number(m.current_innings)) {
          throw Object.assign(new Error(`Innings ${innings} is already complete`), { statusCode: 409, code: "PREDICTION_LOCKED" });
        }

        const ballCheck = await tx.query(
          `SELECT 1 FROM balls WHERE match_id = $1 AND match_epoch = $2 AND innings = $3 AND over_number = $4 LIMIT 1`,
          [id, m.match_epoch, innings, over]
        );
        if (ballCheck.rows.length > 0) {
          throw Object.assign(new Error(`Over ${over} has already started`), { statusCode: 409, code: "PREDICTION_LOCKED" });
        }

        const ins = await tx.query<{
          id: string;
          match_id: string;
          innings: number;
          over_number: number;
          bucket: string;
          created_at: string;
        }>(
          `INSERT INTO predictions (match_id, match_epoch, user_id, innings, over_number, bucket)
           VALUES ($1, $2, $3, $4, $5, $6)
           RETURNING id, match_id, innings, over_number, bucket, created_at`,
          [id, m.match_epoch, user.id, innings, over, bucket]
        );
        return ins.rows[0];
      });

      return reply.code(201).send({
        prediction: {
          id: prediction.id,
          matchId: prediction.match_id,
          innings: Number(prediction.innings),
          over: Number(prediction.over_number),
          bucket: prediction.bucket,
          createdAt: new Date(String(prediction.created_at)).toISOString(),
        },
      });
    } catch (err: unknown) {
      const e = err as { statusCode?: number; code?: string; message?: string };
      if (e.statusCode === 404 || e.statusCode === 400 || e.statusCode === 409) {
        return reply.code(e.statusCode).send({ error: e.code ?? "CONFLICT", message: e.message });
      }
      if (e.code === "23505" || String(err).includes("unique")) {
        return reply.code(409).send({ error: "DUPLICATE_PREDICTION", message: "Prediction already submitted for this over" });
      }
      throw err;
    }
  });

  app.get("/api/matches/:id/predictions/me", { preHandler: requireAuth }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const user = req.user as JwtUser;
    const matchRes = await db.query<{ match_epoch: number }>(`SELECT match_epoch FROM matches WHERE id = $1`, [id]);
    if (matchRes.rows.length === 0) return reply.code(404).send({ error: "MATCH_NOT_FOUND" });
    const matchEpoch = Number(matchRes.rows[0].match_epoch);

    const { rows } = await db.query<Record<string, unknown>>(
      `SELECT id, innings, over_number, bucket, actual_runs, actual_bucket, points_awarded, scored_at, created_at
       FROM predictions
       WHERE match_id = $1 AND match_epoch = $2 AND user_id = $3
       ORDER BY innings ASC, over_number ASC`,
      [id, matchEpoch, user.id]
    );
    return {
      predictions: rows.map((r) => ({
        id: r.id,
        innings: Number(r.innings),
        over: Number(r.over_number),
        bucket: r.bucket,
        actualRuns: r.actual_runs !== null ? Number(r.actual_runs) : null,
        actualBucket: r.actual_bucket,
        pointsAwarded: r.points_awarded !== null ? Number(r.points_awarded) : null,
        scoredAt: r.scored_at ? new Date(String(r.scored_at)).toISOString() : null,
        createdAt: new Date(String(r.created_at)).toISOString(),
      })),
    };
  });

  app.get("/api/matches/:id/leaderboard", async (req, reply) => {
    const { id } = req.params as { id: string };
    const matchRes = await db.query<{ match_epoch: number }>(`SELECT match_epoch FROM matches WHERE id = $1`, [id]);
    if (matchRes.rows.length === 0) {
      return reply.code(404).send({ error: "MATCH_NOT_FOUND", message: "Match not found" });
    }
    const user = await getOptionalUser(req);
    const { leaderboard, currentUserRank } = await getLeaderboard(db, id, Number(matchRes.rows[0].match_epoch), user?.id);
    return {
      matchId: id,
      leaderboard,
      ...(currentUserRank ? { currentUserRank } : {}),
    };
  });

  // 5. Fan Chat
  app.post("/api/matches/:id/chat", { preHandler: requireAuth }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsed = ChatInputSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "VALIDATION_ERROR", message: parsed.error.issues[0]?.message ?? "Invalid message" });
    }
    const user = req.user as JwtUser;
    const matchRes = await db.query<{ match_epoch: number }>(`SELECT match_epoch FROM matches WHERE id = $1`, [id]);
    if (matchRes.rows.length === 0) {
      return reply.code(404).send({ error: "MATCH_NOT_FOUND", message: "Match not found" });
    }
    const matchEpoch = Number(matchRes.rows[0].match_epoch);

    const rate = await redis.checkChatRateLimit(`krikbuzz:rl:chat:${id}:${user.id}`, Date.now(), 10_000, 5);
    if (!rate.allowed) {
      return reply
        .header("Retry-After", String(rate.retryAfterSec))
        .code(429)
        .send({ error: "RATE_LIMITED", retryAfterSec: rate.retryAfterSec });
    }

    const mod = await moderateChatMessage(parsed.data.text);
    if (!mod.allowed) {
      return reply.code(422).send({ error: "MODERATION_BLOCKED", reason: mod.reason ?? "Message violates community guidelines" });
    }

    const { rows } = await db.query<{ id: string; created_at: string }>(
      `INSERT INTO chat_messages (match_id, match_epoch, user_id, user_name, text)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, created_at`,
      [id, matchEpoch, user.id, user.name, parsed.data.text]
    );
    const message = {
      id: rows[0].id,
      matchId: id,
      userId: user.id,
      userName: user.name,
      text: parsed.data.text,
      createdAt: new Date(String(rows[0].created_at)).toISOString(),
    };

    await redis.publish(`krikbuzz:match:${id}:events`, JSON.stringify({ type: "chat", message }));
    return reply.code(201).send({ message });
  });

  app.get("/api/matches/:id/chat", async (req, reply) => {
    const { id } = req.params as { id: string };
    const q = req.query as { limit?: string };
    const limit = Math.min(100, Math.max(1, Number(q.limit ?? 50) || 50));

    const matchRes = await db.query(`SELECT 1 FROM matches WHERE id = $1`, [id]);
    if (matchRes.rows.length === 0) {
      return reply.code(404).send({ error: "MATCH_NOT_FOUND", message: "Match not found" });
    }

    const { rows } = await db.query<{
      id: string;
      match_id: string;
      user_id: string;
      user_name: string;
      text: string;
      created_at: string;
    }>(
      `SELECT id, match_id, user_id, user_name, text, created_at
       FROM chat_messages
       WHERE match_id = $1
       ORDER BY created_at DESC
       LIMIT $2`,
      [id, limit]
    );

    return {
      messages: rows.reverse().map((r) => ({
        id: r.id,
        matchId: r.match_id,
        userId: r.user_id,
        userName: r.user_name,
        text: r.text,
        createdAt: new Date(String(r.created_at)).toISOString(),
      })),
    };
  });

  // 6. Ask the Match
  app.post("/api/matches/:id/ask", async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsed = AskInputSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "VALIDATION_ERROR", message: parsed.error.issues[0]?.message ?? "Question required" });
    }
    const matchRes = await db.query<{ match_epoch: number }>(`SELECT match_epoch FROM matches WHERE id = $1`, [id]);
    if (matchRes.rows.length === 0) {
      return reply.code(404).send({ error: "MATCH_NOT_FOUND", message: "Match not found" });
    }
    const result = await answerMatchQuestion(db, id, Number(matchRes.rows[0].match_epoch), parsed.data.question);
    return reply.code(200).send(result);
  });

  // 7. Admin Simulation Control
  app.post("/api/matches/:id/simulate", { preHandler: requireAdmin }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsed = SimulateInputSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: "VALIDATION_ERROR", message: "Invalid simulation command" });
    }
    const matchRes = await db.query(`SELECT 1 FROM matches WHERE id = $1`, [id]);
    if (matchRes.rows.length === 0) {
      return reply.code(404).send({ error: "MATCH_NOT_FOUND", message: "Match not found" });
    }

    const { action, intervalMs, forceEvent } = parsed.data;
    if (action === "pause") {
      simulator.setPaused(true);
      return { ok: true, action: "pause" };
    }
    if (action === "resume") {
      simulator.setPaused(false);
      return { ok: true, action: "resume" };
    }
    if (action === "set_speed" && intervalMs) {
      simulator.setIntervalMs(intervalMs);
      return { ok: true, action: "set_speed", intervalMs };
    }
    if (action === "reset") {
      const newEpoch = await resetMatchEpoch(db, redis, id);
      return { ok: true, action: "reset", newEpoch };
    }

    const out = await stepSimulation(db, redis, id, forceEvent);
    if (!out.ball) {
      // If match was completed, reset epoch and emit first ball so manual step always works
      await resetMatchEpoch(db, redis, id);
      const next = await stepSimulation(db, redis, id, forceEvent);
      return { ok: true, ball: next.ball, scorecard: next.scorecard };
    }
    return { ok: true, ball: out.ball, scorecard: out.scorecard };
  });

  // 8. Web Push (Bonus 1)
  app.get("/api/push/vapid-public-key", async () => {
    return { publicKey: getVapidPublicKey() };
  });

  app.post("/api/push/subscribe", async (req, reply) => {
    const parsed = PushSubscribeSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "VALIDATION_ERROR", message: "Invalid push subscription" });
    }
    const user = await getOptionalUser(req);
    const { matchId, subscription } = parsed.data;
    await db.query(
      `INSERT INTO push_subscriptions (user_id, match_id, endpoint, p256dh, auth)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (endpoint) DO UPDATE SET user_id = EXCLUDED.user_id, match_id = EXCLUDED.match_id`,
      [user?.id ?? null, matchId, subscription.endpoint, subscription.keys.p256dh, subscription.keys.auth]
    );
    return reply.code(201).send({ ok: true });
  });

  // Keep unused DEFAULT_DEMO_CONFIG/reduceMatchState import clean if needed by future checks
  void DEFAULT_DEMO_CONFIG;
  void reduceMatchState;
}
