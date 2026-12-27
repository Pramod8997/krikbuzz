import { randomUUID, timingSafeEqual } from "node:crypto";
import type { FastifyInstance, FastifyReply } from "fastify";
import {
  AskInputSchema,
  buildMatchConfig,
  ChatInputSchema,
  CreateMatchSchema,
  GoogleAuthSchema,
  LoginSchema,
  PredictionInputSchema,
  PushSubscribeSchema,
  reduceMatchState,
  SignupSchema,
  SimulateInputSchema,
  UpdateMatchSchema,
  type ChatMessagePayload,
  type LeaderboardEntry,
  type MatchConfig,
  type MatchScorecard,
} from "@krikbuzz/shared";
import type { Database } from "../db.ts";
import { singleFlight, type RedisBus } from "../redis.ts";
import {
  DUMMY_SCRYPT_HASH,
  hashPassword,
  makeAuthGuards,
  sanitizeText,
  verifyPassword,
  type JwtUser,
} from "../auth.ts";
import { answerMatchQuestion, moderateChatMessage } from "../ai/services.ts";
import {
  DemoSimulator,
  getLeaderboard,
  loadMatchBalls,
  resetMatchEpoch,
  rowToMatchConfig,
  stepSimulation,
  undoLastBall,
} from "../simulator/demoSimulator.ts";
import { getVapidPublicKey, validatePushEndpoint } from "../push.ts";
import { getEnv } from "../config/env.ts";
import { metrics } from "../metrics.ts";

export async function registerApiRoutes(
  app: FastifyInstance,
  db: Database,
  redis: RedisBus,
  simulator: DemoSimulator,
  instanceId: string
): Promise<void> {
  const { getOptionalUser, requireAuth, requireAdmin } = makeAuthGuards(db, redis);

  async function enforceRateLimit(
    reply: FastifyReply,
    key: string,
    windowMs: number,
    max: number
  ): Promise<boolean> {
    const rate = await redis.checkRateLimit(key, windowMs, max);
    if (!rate.allowed) {
      reply.header("Retry-After", String(rate.retryAfterSec)).code(429).send({
        error: "RATE_LIMITED",
        retryAfterSec: rate.retryAfterSec,
      });
      return false;
    }
    return true;
  }

  // 1. Health & Internal Metrics
  app.get("/api/ping", async () => {
    return { status: "ok", instance: instanceId, ts: Date.now() };
  });

  app.get("/api/health", async (_req, reply) => {
    const [dbOk, redisOk] = await Promise.all([
      db.ping().catch(() => false),
      redis.ping().catch(() => false),
    ]);
    return reply.code(dbOk ? 200 : 503).send({
      status: dbOk ? "ok" : "error",
      instance: instanceId,
      db: dbOk ? "ok" : "error",
      redis: redisOk ? "ok" : "degraded",
    });
  });

  app.get("/internal/metrics", async (req, reply) => {
    const env = getEnv();
    if (env.METRICS_TOKEN) {
      const expected = Buffer.from(`Bearer ${env.METRICS_TOKEN}`, "utf8");
      const actual = Buffer.from(req.headers.authorization ?? "", "utf8");
      if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
        return reply.code(401).send({ error: "UNAUTHORIZED" });
      }
    }
    const body = metrics.renderPrometheus(instanceId, db.getPoolStats());
    return reply.type("text/plain; version=0.0.4; charset=utf-8").send(body);
  });

  // 2. Auth
  app.post("/api/auth/signup", async (req, reply) => {
    const env = getEnv();
    if (!(await enforceRateLimit(reply, `krikbuzz:rl:signup:${req.ip}`, 60_000, 10))) return;
    if (!(await enforceRateLimit(reply, `krikbuzz:rl:signup_day:${req.ip}`, 86_400_000, env.MAX_SIGNUPS_PER_IP_DAY))) {
      return;
    }

    if (env.DEMO_MODE === "private" && env.DEMO_INVITE_CODE) {
      const passcode = String(req.headers["x-demo-passcode"] ?? "");
      if (passcode !== env.DEMO_INVITE_CODE) {
        return reply.code(403).send({ error: "INVITE_REQUIRED", message: "Valid demo passcode required" });
      }
    }

    const parsed = SignupSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "VALIDATION_ERROR", message: parsed.error.issues[0]?.message ?? "Invalid input" });
    }
    const { email, password } = parsed.data;
    const cleanName = sanitizeText(parsed.data.name);
    if (!cleanName) {
      return reply.code(400).send({ error: "VALIDATION_ERROR", message: "Valid display name required" });
    }

    const countRes = await db.query<{ cnt: number }>(`SELECT COUNT(*)::int AS cnt FROM users`);
    if (Number(countRes.rows[0]?.cnt ?? 0) >= env.MAX_TOTAL_USERS) {
      return reply.code(429).send({ error: "DEMO_CAPACITY_REACHED", message: "Demo user capacity reached" });
    }

    const passwordHash = await hashPassword(password);

    try {
      // Strictly assign role = 'fan' regardless of any body fields
      const { rows } = await db.query<{ id: string; email: string; name: string; role: "fan" | "admin" }>(
        `INSERT INTO users (email, password_hash, name, role)
         VALUES ($1, $2, $3, 'fan')
         RETURNING id, email, name, role`,
        [email, passwordHash, cleanName]
      );
      const user = rows[0];
      const token = app.jwt.sign(
        { id: user.id, email: user.email, name: user.name, role: user.role, jti: randomUUID() },
        { expiresIn: "24h" }
      );
      return reply.code(201).send({ token, user });
    } catch (err: unknown) {
      const code = (err as { code?: string }).code;
      if (code === "23505" || /unique|duplicate key/i.test(String(err))) {
        return reply.code(409).send({ error: "EMAIL_EXISTS", message: "An account with this email already exists" });
      }
      throw err;
    }
  });

  app.post("/api/auth/login", async (req, reply) => {
    if (!(await enforceRateLimit(reply, `krikbuzz:rl:login:${req.ip}`, 60_000, 10))) return;

    const parsed = LoginSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "VALIDATION_ERROR", message: "Valid email/ID and password required" });
    }
    const identifier = parsed.data.email.trim();
    const { password } = parsed.data;
    const normId = identifier.toLowerCase();

    const lockKey = `krikbuzz:auth:lock:${normId}`;
    if (await redis.getCache(lockKey)) {
      return reply
        .header("Retry-After", "900")
        .code(429)
        .send({ error: "ACCOUNT_LOCKED", message: "Too many failed login attempts. Try again later." });
    }

    const { rows } = await db.query<{
      id: string;
      email: string;
      name: string;
      role: "fan" | "admin";
      password_hash: string | null;
    }>(
      `SELECT id, email, name, role, password_hash FROM users WHERE LOWER(email) = $1 OR username = $2 LIMIT 1`,
      [normId, identifier]
    );
    const u = rows[0];
    const storedHash = u?.password_hash;
    if (!u || !storedHash) {
      await verifyPassword(password, DUMMY_SCRYPT_HASH);
      return reply.code(401).send({ error: "INVALID_CREDENTIALS", message: "Invalid email/ID or password" });
    }

    const ok = await verifyPassword(password, storedHash);
    if (!ok) {
      if (u.role === "admin") {
        const fails = await redis.incrByWithTtl(`krikbuzz:auth:fail:${normId}`, 1, 900);
        if (fails >= 5) {
          await redis.setCache(lockKey, "1", 900);
        }
      }
      return reply.code(401).send({ error: "INVALID_CREDENTIALS", message: "Invalid email/ID or password" });
    }

    if (u.role === "admin") {
      await redis.delCache(`krikbuzz:auth:fail:${normId}`);
    }

    const user = { id: u.id, email: u.email, name: u.name, role: u.role };
    const token = app.jwt.sign(
      { ...user, jti: randomUUID() },
      { expiresIn: u.role === "admin" ? "2h" : "24h" }
    );
    return reply.code(200).send({ token, user });
  });

  app.post("/api/auth/google", async (req, reply) => {
    const env = getEnv();
    if (!env.GOOGLE_CLIENT_ID?.trim()) {
      return reply.code(501).send({
        error: "GOOGLE_NOT_CONFIGURED",
        message: "Google sign-in will be enabled once configured.",
      });
    }
    const parsed = GoogleAuthSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "VALIDATION_ERROR", message: "Valid Google token required" });
    }
    const tokenRes = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(parsed.data.idToken)}`);
    if (!tokenRes.ok) {
      return reply.code(401).send({ error: "INVALID_GOOGLE_TOKEN", message: "Google token verification failed" });
    }
    const info = (await tokenRes.json()) as { aud?: string; sub?: string; email?: string; email_verified?: string; name?: string };
    if (info.aud !== env.GOOGLE_CLIENT_ID || info.email_verified !== "true" || !info.email || !info.sub) {
      return reply.code(401).send({ error: "INVALID_GOOGLE_TOKEN", message: "Unverified Google identity" });
    }
    const cleanEmail = info.email.toLowerCase().trim();
    const cleanName = sanitizeText(info.name || cleanEmail.split("@")[0]) || "Fan";
    const { rows } = await db.query<{ id: string; email: string; name: string; role: "fan" | "admin" }>(
      `INSERT INTO users (email, name, role, auth_provider, provider_subject)
       VALUES ($1, $2, 'fan', 'google', $3)
       ON CONFLICT (email) DO UPDATE SET auth_provider = 'google', provider_subject = EXCLUDED.provider_subject
       RETURNING id, email, name, role`,
      [cleanEmail, cleanName, info.sub]
    );
    const user = rows[0];
    const token = app.jwt.sign({ ...user, jti: randomUUID() }, { expiresIn: "24h" });
    return reply.code(200).send({ token, user });
  });

  app.post("/api/auth/logout", { preHandler: requireAuth }, async (req, reply) => {
    const user = req.user as JwtUser;
    if (user.jti) {
      const ttlSec = user.exp ? Math.max(1, user.exp - Math.floor(Date.now() / 1000)) : 86_400;
      await redis.revokeJti(user.jti, ttlSec);
    }
    return reply.code(200).send({ ok: true });
  });

  app.get("/api/auth/me", { preHandler: requireAuth }, async (req) => {
    const user = req.user as JwtUser;
    return { user: { id: user.id, email: user.email, name: user.name, role: user.role } };
  });

  // 3. Matches & Balls
  app.get("/api/matches", async (_req, reply) => {
    metrics.touchRestPoll();
    const cached = await redis.getCache("krikbuzz:cache:matches");
    if (cached) {
      return reply.type("application/json").send(cached);
    }

    const payload = await singleFlight("matches:list", async () => {
      const { rows } = await db.query<{
        id: string;
        title: string;
        team_a: string;
        team_b: string;
        team_a_short: string;
        team_b_short: string;
        format_overs: number;
        status: string;
        match_epoch: number;
        last_seq: number;
        current_innings: number;
        auto_sim: boolean;
        config_json: Partial<MatchConfig> | null;
        state_json: MatchScorecard;
      }>(`SELECT * FROM matches ORDER BY (id = 'demo') DESC, updated_at DESC, id ASC`);

      const json = JSON.stringify({
        matches: rows.map((m) => {
          const config = rowToMatchConfig(m);
          return {
            id: m.id,
            title: m.title,
            teamA: m.team_a,
            teamB: m.team_b,
            teamAShort: m.team_a_short,
            teamBShort: m.team_b_short,
            formatOvers: Number(m.format_overs ?? config.formatOvers),
            status: m.status,
            matchEpoch: Number(m.match_epoch),
            lastSeq: Number(m.last_seq),
            currentInnings: Number(m.current_innings),
            autoSim: Boolean(m.auto_sim ?? true),
            config,
            scorecard: m.state_json?.innings1 ? m.state_json : reduceMatchState(config, []),
          };
        }),
      });
      await redis.setCache("krikbuzz:cache:matches", json, 5);
      return json;
    });

    return reply.type("application/json").send(payload);
  });

  app.post("/api/matches", { preHandler: requireAdmin }, async (req, reply) => {
    const parsed = CreateMatchSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "VALIDATION_ERROR", message: parsed.error.issues[0]?.message ?? "Invalid match" });
    }
    const d = parsed.data;
    const baseSlug = `${d.teamAShort.toLowerCase()}-vs-${d.teamBShort.toLowerCase()}`.replace(/[^a-z0-9_-]/g, "");
    const matchId = d.id || `${baseSlug}-${Date.now().toString(36).slice(-4)}`.slice(0, 32);
    const config = buildMatchConfig({
      id: matchId,
      title: sanitizeText(d.title),
      teamA: sanitizeText(d.teamA),
      teamB: sanitizeText(d.teamB),
      teamAShort: d.teamAShort,
      teamBShort: d.teamBShort,
      formatOvers: d.formatOvers,
      teamAPlayers: d.teamAPlayers,
      teamBPlayers: d.teamBPlayers,
      teamABowlers: d.teamABowlers,
      teamBBowlers: d.teamBBowlers,
    });
    const scorecard = { ...reduceMatchState(config, []), status: d.status };

    try {
      await db.query(
        `INSERT INTO matches (
          id, title, team_a, team_b, team_a_short, team_b_short, format_overs, status,
          match_epoch, last_seq, current_innings, state_json, config_json, auto_sim, updated_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,1,0,1,$9::jsonb,$10::jsonb,$11,NOW())`,
        [
          config.id,
          config.title,
          config.teamA,
          config.teamB,
          config.teamAShort,
          config.teamBShort,
          config.formatOvers,
          d.status,
          JSON.stringify(scorecard),
          JSON.stringify(config),
          d.autoSim,
        ]
      );
    } catch (err: unknown) {
      if ((err as { code?: string }).code === "23505" || /unique|duplicate key/i.test(String(err))) {
        return reply.code(409).send({ error: "MATCH_EXISTS", message: "Match ID already exists" });
      }
      throw err;
    }

    await redis.delCache("krikbuzz:cache:matches");
    return reply.code(201).send({
      match: {
        id: config.id,
        title: config.title,
        teamA: config.teamA,
        teamB: config.teamB,
        teamAShort: config.teamAShort,
        teamBShort: config.teamBShort,
        formatOvers: config.formatOvers,
        status: d.status,
        matchEpoch: 1,
        lastSeq: 0,
        currentInnings: 1,
        autoSim: d.autoSim,
        config,
        scorecard,
      },
    });
  });

  app.patch("/api/matches/:id", { preHandler: requireAdmin }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsed = UpdateMatchSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: "VALIDATION_ERROR", message: parsed.error.issues[0]?.message ?? "Invalid update" });
    }
    const existing = await db.query<{
      id: string;
      title: string;
      team_a: string;
      team_b: string;
      team_a_short: string;
      team_b_short: string;
      format_overs: number;
      status: string;
      auto_sim: boolean;
      match_epoch: number;
      config_json: Partial<MatchConfig> | null;
      state_json: MatchScorecard;
    }>(`SELECT * FROM matches WHERE id = $1`, [id]);
    if (existing.rows.length === 0) {
      return reply.code(404).send({ error: "MATCH_NOT_FOUND", message: "Match not found" });
    }
    const cur = existing.rows[0];
    const patch = parsed.data;
    const nextConfig = buildMatchConfig({
      id: cur.id,
      title: patch.title ? sanitizeText(patch.title) : cur.title,
      teamA: patch.teamA ? sanitizeText(patch.teamA) : cur.team_a,
      teamB: patch.teamB ? sanitizeText(patch.teamB) : cur.team_b,
      teamAShort: patch.teamAShort ?? cur.team_a_short,
      teamBShort: patch.teamBShort ?? cur.team_b_short,
      formatOvers: patch.formatOvers ?? Number(cur.format_overs),
      teamAPlayers: cur.config_json?.teamAPlayers,
      teamBPlayers: cur.config_json?.teamBPlayers,
      teamABowlers: cur.config_json?.teamABowlers,
      teamBBowlers: cur.config_json?.teamBBowlers,
    });
    const nextStatus = patch.status ?? (cur.status as MatchScorecard["status"]);
    const nextAutoSim = patch.autoSim ?? Boolean(cur.auto_sim);
    const balls = await loadMatchBalls(db, id, Number(cur.match_epoch));
    const nextScorecard = { ...reduceMatchState(nextConfig, balls), status: nextStatus };

    await db.query(
      `UPDATE matches
       SET title = $2, team_a = $3, team_b = $4, team_a_short = $5, team_b_short = $6,
           format_overs = $7, status = $8, auto_sim = $9, config_json = $10::jsonb,
           state_json = $11::jsonb, updated_at = NOW()
       WHERE id = $1`,
      [
        id,
        nextConfig.title,
        nextConfig.teamA,
        nextConfig.teamB,
        nextConfig.teamAShort,
        nextConfig.teamBShort,
        nextConfig.formatOvers,
        nextStatus,
        nextAutoSim,
        JSON.stringify(nextConfig),
        JSON.stringify(nextScorecard),
      ]
    );
    await redis.delCache("krikbuzz:cache:matches");
    await redis.publish(`krikbuzz:match:${id}:events`, JSON.stringify({ type: "match_updated", matchId: id, status: nextStatus, autoSim: nextAutoSim }));
    return { ok: true, id, status: nextStatus, autoSim: nextAutoSim, config: nextConfig, scorecard: nextScorecard };
  });

  app.delete("/api/matches/:id", { preHandler: requireAdmin }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const delRes = await db.query<{ id: string; match_epoch: number }>(
      `DELETE FROM matches WHERE id = $1 RETURNING id, match_epoch`,
      [id]
    );
    if (delRes.rows.length === 0) {
      return reply.code(404).send({ error: "MATCH_NOT_FOUND", message: "Match not found" });
    }
    const maxEpoch = Number(delRes.rows[0].match_epoch);
    await redis.delCache("krikbuzz:cache:matches");
    await redis.hydrateChatCache(id, []);
    await redis.pruneEpochKeys(id, maxEpoch + 1);
    await redis.publish(`krikbuzz:match:${id}:events`, JSON.stringify({ type: "match_deleted", matchId: id }));
    return { ok: true, deletedId: id };
  });

  app.get("/api/matches/:id/balls", async (req, reply) => {
    const { id } = req.params as { id: string };
    metrics.touchRestPoll(id);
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

    if (epoch === currentEpoch) {
      const cachedBalls = await redis.getBallsFromRingBuffer(id, epoch, since, lastSeq);
      if (cachedBalls !== null) {
        return {
          matchId: id,
          matchEpoch: epoch,
          lastSeq,
          balls: cachedBalls,
        };
      }
    }

    const allBalls = await singleFlight(`balls:${id}:${epoch}`, async () => {
      const mapped = await loadMatchBalls(db, id, epoch);
      if (epoch === currentEpoch && mapped.length > 0) {
        await redis.hydrateBallRingBuffer(id, epoch, mapped);
      }
      return mapped;
    });

    return {
      matchId: id,
      matchEpoch: epoch,
      lastSeq,
      balls: allBalls.filter((b) => b.seq > since),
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
          `SELECT 1 FROM match_overs WHERE match_id = $1 AND match_epoch = $2 AND innings = $3 AND over_number = $4 LIMIT 1`,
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
      if (e.code === "23505" || /unique|duplicate key/i.test(String(err))) {
        return reply.code(409).send({ error: "PREDICTION_DUPLICATE", message: "Prediction already submitted for this over" });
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
    metrics.touchRestPoll(id);
    const matchRes = await db.query<{ match_epoch: number }>(`SELECT match_epoch FROM matches WHERE id = $1`, [id]);
    if (matchRes.rows.length === 0) {
      return reply.code(404).send({ error: "MATCH_NOT_FOUND", message: "Match not found" });
    }
    const epoch = Number(matchRes.rows[0].match_epoch);
    const user = await getOptionalUser(req);

    const cacheKey = `krikbuzz:cache:leaderboard:${id}:${epoch}`;
    let leaderboard: LeaderboardEntry[] | null = null;
    const cached = await redis.getCache(cacheKey);
    if (cached) {
      try {
        leaderboard = (JSON.parse(cached) as { leaderboard: LeaderboardEntry[] }).leaderboard;
      } catch {
        leaderboard = null;
      }
    }

    if (!leaderboard) {
      leaderboard = await singleFlight(`leaderboard:${id}:${epoch}`, async () => {
        const res = await getLeaderboard(db, id, epoch);
        await redis.setCache(cacheKey, JSON.stringify({ leaderboard: res.leaderboard }), 10);
        return res.leaderboard;
      });
    }

    const currentUserRank = user ? leaderboard.find((e) => e.userId === user.id) ?? null : null;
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
    const cleanText = sanitizeText(parsed.data.text);
    if (!cleanText) {
      return reply.code(400).send({ error: "VALIDATION_ERROR", message: "Message text required" });
    }

    const user = req.user as JwtUser;
    const matchRes = await db.query<{ match_epoch: number }>(`SELECT match_epoch FROM matches WHERE id = $1`, [id]);
    if (matchRes.rows.length === 0) {
      return reply.code(404).send({ error: "MATCH_NOT_FOUND", message: "Match not found" });
    }
    const matchEpoch = Number(matchRes.rows[0].match_epoch);

    const rate = await redis.checkRateLimit(`krikbuzz:rl:chat:${id}:${user.id}`, 10_000, 5);
    if (!rate.allowed) {
      metrics.incChatBlocked("rate_limit");
      return reply
        .header("Retry-After", String(rate.retryAfterSec))
        .code(429)
        .send({ error: "RATE_LIMITED", retryAfterSec: rate.retryAfterSec });
    }

    const mod = await moderateChatMessage(cleanText, redis);
    if (!mod.allowed) {
      metrics.incChatBlocked(mod.tier === "tier2" ? "tier2_llm" : "tier1_filter");
      return reply.code(422).send({ error: "MODERATION_BLOCKED", reason: mod.reason ?? "Message violates community guidelines" });
    }

    const { rows } = await db.query<{ id: string; created_at: string }>(
      `INSERT INTO chat_messages (match_id, match_epoch, user_id, user_name, text)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, created_at`,
      [id, matchEpoch, user.id, user.name, cleanText]
    );
    const message: ChatMessagePayload = {
      id: rows[0].id,
      matchId: id,
      userId: user.id,
      userName: user.name,
      text: cleanText,
      createdAt: new Date(String(rows[0].created_at)).toISOString(),
    };

    const msgJson = JSON.stringify(message);
    await redis.pushChatCache(id, msgJson);
    await redis.publish(`krikbuzz:match:${id}:events`, JSON.stringify({ type: "chat", message }));
    return reply.code(201).send({ message });
  });

  app.get("/api/matches/:id/chat", async (req, reply) => {
    const { id } = req.params as { id: string };
    metrics.touchRestPoll(id);
    const q = req.query as { limit?: string };
    const limit = Math.min(100, Math.max(1, Number(q.limit ?? 50) || 50));

    const matchRes = await db.query(`SELECT 1 FROM matches WHERE id = $1`, [id]);
    if (matchRes.rows.length === 0) {
      return reply.code(404).send({ error: "MATCH_NOT_FOUND", message: "Match not found" });
    }

    if (limit <= 50) {
      const cached = await redis.getChatCache(id, limit);
      if (cached) {
        try {
          return { messages: cached.map((item) => JSON.parse(item) as ChatMessagePayload) };
        } catch {
          // Fall through
        }
      }
    }

    const messages = await singleFlight(`chat:${id}:${limit}`, async () => {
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
      const list = rows.reverse().map((r) => ({
        id: r.id,
        matchId: r.match_id,
        userId: r.user_id,
        userName: r.user_name,
        text: r.text,
        createdAt: new Date(String(r.created_at)).toISOString(),
      }));
      if (limit <= 50 && list.length > 0) {
        await redis.hydrateChatCache(id, list.map((m) => JSON.stringify(m)));
      }
      return list;
    });

    return { messages };
  });

  app.delete("/api/matches/:id/chat/:messageId", { preHandler: requireAdmin }, async (req, reply) => {
    const { id, messageId } = req.params as { id: string; messageId: string };
    const del = await db.query(`DELETE FROM chat_messages WHERE match_id = $1 AND id = $2 RETURNING id`, [id, messageId]);
    if (del.rows.length === 0) {
      return reply.code(404).send({ error: "MESSAGE_NOT_FOUND", message: "Chat message not found" });
    }
    await redis.hydrateChatCache(id, []);
    await redis.publish(`krikbuzz:match:${id}:events`, JSON.stringify({ type: "chat_deleted", matchId: id, messageId }));
    return { ok: true, deletedId: messageId };
  });

  app.delete("/api/matches/:id/chat", { preHandler: requireAdmin }, async (req, reply) => {
    const { id } = req.params as { id: string };
    await db.query(`DELETE FROM chat_messages WHERE match_id = $1`, [id]);
    await redis.hydrateChatCache(id, []);
    await redis.publish(`krikbuzz:match:${id}:events`, JSON.stringify({ type: "chat_deleted", matchId: id }));
    return { ok: true };
  });

  // 6. Ask the Match
  app.post("/api/matches/:id/ask", async (req, reply) => {
    const { id } = req.params as { id: string };
    metrics.touchRestPoll(id);
    const env = getEnv();
    if (env.REQUIRE_AUTH_FOR_ASK) {
      await requireAuth(req, reply);
      if (reply.sent) return;
    }

    const actor = (req.user as JwtUser | undefined)?.id ?? req.ip;
    const minCap = env.DEMO_MODE === "private" ? 5 : 15;
    const hrCap = env.DEMO_MODE === "private" ? 20 : 60;
    if (!(await enforceRateLimit(reply, `krikbuzz:rl:ask_min:${id}:${actor}`, 60_000, minCap))) return;
    if (!(await enforceRateLimit(reply, `krikbuzz:rl:ask_hr:${id}:${actor}`, 3_600_000, hrCap))) return;
    if (env.DEMO_MODE === "private") {
      if (!(await enforceRateLimit(reply, `krikbuzz:rl:ask_day:${id}:${actor}`, 86_400_000, 40))) return;
    }

    const parsed = AskInputSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "VALIDATION_ERROR", message: parsed.error.issues[0]?.message ?? "Question required" });
    }
    const cleanQ = sanitizeText(parsed.data.question);
    if (!cleanQ) {
      return reply.code(400).send({ error: "VALIDATION_ERROR", message: "Question required" });
    }

    const matchRes = await db.query<{ match_epoch: number; last_seq: number }>(
      `SELECT match_epoch, last_seq FROM matches WHERE id = $1`,
      [id]
    );
    if (matchRes.rows.length === 0) {
      return reply.code(404).send({ error: "MATCH_NOT_FOUND", message: "Match not found" });
    }
    const result = await answerMatchQuestion(
      db,
      id,
      Number(matchRes.rows[0].match_epoch),
      cleanQ,
      redis,
      Number(matchRes.rows[0].last_seq)
    );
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

    const { action, intervalMs, forceEvent, autoSim } = parsed.data;
    if (typeof autoSim === "boolean") {
      await db.query(`UPDATE matches SET auto_sim = $2, updated_at = NOW() WHERE id = $1`, [id, autoSim]);
      await redis.delCache("krikbuzz:cache:matches");
    }
    if (action === "undo_ball") {
      const scorecard = await undoLastBall(db, redis, id);
      return { ok: true, action: "undo_ball", scorecard };
    }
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
    const { matchId, subscription } = parsed.data;
    const urlCheck = validatePushEndpoint(subscription.endpoint);
    if (!urlCheck.valid) {
      return reply.code(400).send({ error: "INVALID_PUSH_ENDPOINT", message: urlCheck.reason ?? "Invalid push endpoint" });
    }

    const env = getEnv();
    const existing = await db.query(`SELECT 1 FROM push_subscriptions WHERE endpoint = $1 LIMIT 1`, [subscription.endpoint]);
    if (existing.rows.length === 0) {
      const countRes = await db.query<{ cnt: number }>(`SELECT COUNT(*)::int AS cnt FROM push_subscriptions`);
      if (Number(countRes.rows[0]?.cnt ?? 0) >= env.MAX_PUSH_SUBS_GLOBAL) {
        return reply.code(429).send({ error: "PUSH_CAPACITY_REACHED", message: "Push subscription limit reached" });
      }
      if (!(await enforceRateLimit(reply, `krikbuzz:rl:push_ip:${req.ip}`, 86_400_000, 5))) return;
    }

    const user = await getOptionalUser(req);
    await db.query(
      `INSERT INTO push_subscriptions (user_id, match_id, endpoint, p256dh, auth)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (endpoint) DO UPDATE SET user_id = EXCLUDED.user_id, match_id = EXCLUDED.match_id, p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth`,
      [user?.id ?? null, matchId, subscription.endpoint, subscription.keys.p256dh, subscription.keys.auth]
    );
    return reply.code(201).send({ ok: true });
  });
}
