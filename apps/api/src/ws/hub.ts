import type { FastifyInstance } from "fastify";
import { reduceMatchState, type BallEvent, type MatchConfig, type MatchScorecard } from "@krikbuzz/shared";
import type { Database } from "../db.ts";
import { singleFlight, type RedisBus } from "../redis.ts";
import { getLeaderboard, loadMatchBalls, rowToMatchConfig } from "../simulator/demoSimulator.ts";
import { getEnv } from "../config/env.ts";
import { metrics } from "../metrics.ts";

export interface WsLike {
  readyState: number;
  bufferedAmount: number;
  send(data: string | Buffer, options?: { binary?: boolean }): void;
  close(code?: number, reason?: string): void;
  terminate(): void;
  ping(): void;
  on(event: string, listener: (...args: any[]) => void): void;
  _socket?: { setNoDelay?: (noDelay?: boolean) => void };
}

interface ClientSlot {
  socket: WsLike;
  state: "REPLAYING" | "LIVE";
  pendingLiveQueue: Array<{ buf: Buffer; seq?: number; type?: string }>;
  lastSentSeq: number;
  alive: boolean;
}

const MATCH_ID_RE = /^[a-z0-9_-]{1,32}$/;
const MAX_BUFFERED_BYTES = 1_048_576; // 1 MB slow-consumer threshold
const MAX_PENDING_LIVE_QUEUE = 200;
const MAX_INBOUND_FRAME_BYTES = 256;
const MAX_INBOUND_FRAMES_PER_10S = 5;

export interface WsHubHandle {
  closeAll(code?: number, reason?: string): void;
}

export async function registerWebSocketHub(
  app: FastifyInstance,
  db: Database,
  redis: RedisBus
): Promise<WsHubHandle> {
  const matchRooms = new Map<string, Set<ClientSlot>>();
  const roomUnsubs = new Map<string, () => Promise<void>>();
  const wsCountByIp = new Map<string, number>();
  const knownMatches = new Map<string, number>();
  let globalWsCount = 0;

  async function matchExists(matchId: string): Promise<boolean> {
    const now = Date.now();
    const cachedUntil = knownMatches.get(matchId);
    if (cachedUntil && cachedUntil > now) return true;
    const res = await db.query(`SELECT 1 FROM matches WHERE id = $1 LIMIT 1`, [matchId]);
    if (res.rows.length > 0) {
      knownMatches.set(matchId, now + 1000);
      return true;
    }
    knownMatches.delete(matchId);
    return false;
  }

  function isOriginAllowed(origin: string | undefined, hostHeader: string | undefined): boolean {
    if (!origin) return true; // Non-browser Node/evaluator WS clients omit Origin
    const env = getEnv();
    const allowlist = env.ALLOWED_ORIGINS.length > 0 ? env.ALLOWED_ORIGINS : env.CORS_ORIGIN;
    if (allowlist.length > 0) {
      return allowlist.includes(origin);
    }
    if (env.NODE_ENV !== "production") return true;
    try {
      return Boolean(hostHeader && new URL(origin).host === hostHeader);
    } catch {
      return false;
    }
  }

  async function ensureSubscribed(matchId: string): Promise<void> {
    if (roomUnsubs.has(matchId)) return;
    const unsub = await redis.subscribe(`krikbuzz:match:${matchId}:events`, (payload) => {
      const room = matchRooms.get(matchId);
      if (!room || room.size === 0) return;

      let parsed: { type?: string; seq?: number; createdAt?: string } | null = null;
      try {
        parsed = JSON.parse(payload) as { type?: string; seq?: number; createdAt?: string };
      } catch {
        return;
      }

      // Pre-serialize once per instance per event
      const buf = Buffer.from(payload, "utf8");

      for (const slot of room) {
        if (slot.socket.readyState !== 1) continue;
        if (slot.socket.bufferedAmount > MAX_BUFFERED_BYTES) {
          slot.socket.close(4008, "Slow consumer");
          continue;
        }
        if (slot.state === "REPLAYING") {
          if (slot.pendingLiveQueue.length >= MAX_PENDING_LIVE_QUEUE) {
            slot.socket.close(4013, "Replay overflow");
            continue;
          }
          slot.pendingLiveQueue.push({ buf, seq: parsed.seq, type: parsed.type });
          continue;
        }
        if (parsed.type === "ball" && typeof parsed.seq === "number") {
          if (parsed.seq <= slot.lastSentSeq) continue;
          slot.lastSentSeq = parsed.seq;
        } else if (parsed.type === "match_reset") {
          slot.lastSentSeq = 0;
        }
        slot.socket.send(buf, { binary: false });
      }

      if (parsed.type === "ball" && parsed.createdAt) {
        const createdMs = Date.parse(parsed.createdAt);
        if (!Number.isNaN(createdMs)) {
          metrics.observeFanoutLatency(Math.max(0, Date.now() - createdMs));
        }
      }
    });
    roomUnsubs.set(matchId, unsub);
  }

  // Heartbeat every 20s to prune dead sockets
  const heartbeat = setInterval(() => {
    for (const [matchId, room] of matchRooms) {
      for (const slot of room) {
        if (!slot.alive) {
          slot.socket.terminate();
          room.delete(slot);
          metrics.setActiveWs(matchId, room.size);
          continue;
        }
        slot.alive = false;
        if (slot.socket.readyState === 1) slot.socket.ping();
      }
    }
  }, 20_000);
  heartbeat.unref?.();

  function closeAll(code = 1001, reason = "Server Restarting"): void {
    for (const room of matchRooms.values()) {
      for (const slot of room) {
        if (slot.socket.readyState === 1) {
          slot.socket.close(code, reason);
        }
      }
    }
  }

  app.addHook("onClose", async () => {
    clearInterval(heartbeat);
    closeAll(1001, "Server Restarting");
    for (const unsub of roomUnsubs.values()) await unsub();
    roomUnsubs.clear();
  });

  app.get(
    "/ws",
    {
      websocket: true,
      preHandler: async (req, reply) => {
        const env = getEnv();
        const query = req.query as { matchId?: string };
        const matchId = query.matchId === undefined ? "demo" : query.matchId.trim();

        if (!MATCH_ID_RE.test(matchId) || !(await matchExists(matchId))) {
          return reply.code(404).send({ error: "MATCH_NOT_FOUND", message: "Match not found" });
        }

        if (!isOriginAllowed(req.headers.origin, req.headers.host)) {
          return reply.code(403).send({ error: "FORBIDDEN_ORIGIN", message: "Origin not allowed" });
        }

        if (globalWsCount >= env.MAX_WS_GLOBAL) {
          return reply.code(503).send({ error: "WS_CAPACITY_REACHED", message: "WebSocket capacity reached" });
        }

        const ipCount = wsCountByIp.get(req.ip) ?? 0;
        if (ipCount >= env.MAX_WS_PER_IP) {
          return reply.code(503).send({ error: "WS_IP_LIMIT_REACHED", message: "Too many connections from this IP" });
        }
      },
    },
    async (rawSocket, req) => {
      const socket = rawSocket as unknown as WsLike;
      const env = getEnv();
      const ip = req.ip;
      const ipCount = wsCountByIp.get(ip) ?? 0;

      if (globalWsCount >= env.MAX_WS_GLOBAL || ipCount >= env.MAX_WS_PER_IP) {
        socket.close(1013, "Capacity reached");
        return;
      }

      socket._socket?.setNoDelay?.(true);

      const query = req.query as { matchId?: string; since?: string; epoch?: string };
      const matchId = (query.matchId ?? "demo").trim() || "demo";
      const rawSince = Number(query.since ?? "0");
      let since = Number.isInteger(rawSince) && rawSince >= 0 ? rawSince : 0;
      const requestedEpoch = query.epoch !== undefined ? Number(query.epoch) : undefined;

      const slot: ClientSlot = {
        socket,
        state: "REPLAYING",
        pendingLiveQueue: [],
        lastSentSeq: since,
        alive: true,
      };

      globalWsCount += 1;
      wsCountByIp.set(ip, ipCount + 1);

      let room = matchRooms.get(matchId);
      if (!room) {
        room = new Set();
        matchRooms.set(matchId, room);
      }
      room.add(slot);
      metrics.setActiveWs(matchId, room.size);

      let released = false;
      const release = () => {
        if (released) return;
        released = true;
        room?.delete(slot);
        metrics.setActiveWs(matchId, room?.size ?? 0);
        globalWsCount = Math.max(0, globalWsCount - 1);
        const curIp = (wsCountByIp.get(ip) ?? 1) - 1;
        if (curIp <= 0) wsCountByIp.delete(ip);
        else wsCountByIp.set(ip, curIp);
      };

      socket.on("close", release);
      socket.on("error", release);
      socket.on("pong", () => {
        slot.alive = true;
      });

      const inboundTimestamps: number[] = [];
      socket.on("message", (raw: unknown) => {
        const bytes = Buffer.isBuffer(raw)
          ? raw.byteLength
          : ArrayBuffer.isView(raw)
            ? raw.byteLength
            : Buffer.byteLength(String(raw));
        if (bytes > MAX_INBOUND_FRAME_BYTES) {
          socket.close(1008, "Frame too large");
          return;
        }
        const now = Date.now();
        while (inboundTimestamps.length > 0 && inboundTimestamps[0] <= now - 10_000) {
          inboundTimestamps.shift();
        }
        if (inboundTimestamps.length >= MAX_INBOUND_FRAMES_PER_10S) {
          socket.close(1008, "Rate limit exceeded");
          return;
        }
        inboundTimestamps.push(now);

        let parsed: unknown;
        try {
          parsed = JSON.parse(Buffer.isBuffer(raw) ? raw.toString("utf8") : String(raw));
        } catch {
          socket.close(1008, "Invalid JSON");
          return;
        }
        const frame = parsed as { type?: unknown; ts?: unknown };
        if (!frame || typeof frame !== "object" || frame.type !== "ping" || (frame.ts !== undefined && typeof frame.ts !== "number")) {
          socket.close(1008, "Unsupported frame");
          return;
        }
        if (socket.readyState === 1) {
          socket.send(JSON.stringify({ type: "pong", ts: typeof frame.ts === "number" ? frame.ts : now }));
        }
      });

      await ensureSubscribed(matchId);

      try {
        const matchRes = await db.query<{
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
          state_json: MatchScorecard;
        }>(
          `SELECT id, title, team_a, team_b, team_a_short, team_b_short, format_overs, config_json, match_epoch, last_seq, state_json
           FROM matches WHERE id = $1`,
          [matchId]
        );
        if (matchRes.rows.length === 0) {
          socket.close(4004, "Match not found");
          return;
        }

        const mRow = matchRes.rows[0];
        const config = rowToMatchConfig(mRow);
        const currentEpoch = Number(mRow.match_epoch);
        const currentLastSeq = Number(mRow.last_seq);
        let scorecard = mRow.state_json;

        if (
          (requestedEpoch !== undefined && Number.isInteger(requestedEpoch) && requestedEpoch !== currentEpoch) ||
          since > currentLastSeq
        ) {
          since = 0;
          slot.lastSentSeq = 0;
          if (socket.readyState === 1) {
            socket.send(
              JSON.stringify({ type: "match_reset", matchId, newEpoch: currentEpoch, reason: "epoch_mismatch" })
            );
          }
        }

        let allBalls: BallEvent[] | null = null;
        let toReplay = await redis.getBallsFromRingBuffer(matchId, currentEpoch, since, currentLastSeq);
        if (toReplay !== null) {
          metrics.incWsReplay("redis");
        } else {
          allBalls = await singleFlight(`balls:${matchId}:${currentEpoch}`, async () => {
            const mapped = await loadMatchBalls(db, matchId, currentEpoch);
            if (mapped.length > 0) {
              await redis.hydrateBallRingBuffer(matchId, currentEpoch, mapped);
            }
            return mapped;
          });
          metrics.incWsReplay("postgres");
          toReplay = allBalls.filter((b) => b.seq > since);
        }

        if (!scorecard?.innings1) {
          scorecard = reduceMatchState(config, allBalls ?? toReplay);
        }

        if (socket.readyState !== 1) return;
        socket.send(
          JSON.stringify({
            type: "replay_start",
            matchId,
            matchEpoch: currentEpoch,
            fromSeq: since,
            count: toReplay.length,
          })
        );

        for (const ball of toReplay) {
          if (socket.readyState !== 1) return;
          socket.send(JSON.stringify({ type: "ball", ...ball }));
          slot.lastSentSeq = ball.seq;
        }

        if (since > 0 && socket.readyState === 1) {
          let sinceBall =
            (await redis.getBallFromRingBuffer(matchId, currentEpoch, since)) ??
            allBalls?.find((b) => b.seq === since) ??
            null;
          if (!sinceBall) {
            const loaded = await loadMatchBalls(db, matchId, currentEpoch);
            sinceBall = loaded.find((b) => b.seq === since) ?? null;
          }
          if (sinceBall && sinceBall.commentarySource === "ai") {
            socket.send(
              JSON.stringify({
                type: "commentary_update",
                seq: sinceBall.seq,
                commentary: sinceBall.commentary,
                commentarySource: "ai",
              })
            );
          }
        }

        const summaryRows = await db.query<{ innings: number; headline: string; highlights: string[] }>(
          `SELECT innings, headline, highlights FROM innings_summaries WHERE match_id = $1 AND match_epoch = $2 ORDER BY innings ASC`,
          [matchId, currentEpoch]
        );
        if (socket.readyState === 1) {
          socket.send(
            JSON.stringify({
              type: "scorecard_sync",
              matchEpoch: currentEpoch,
              scorecard,
              inningsSummaries: summaryRows.rows.map((r) => ({
                innings: Number(r.innings) as 1 | 2,
                headline: r.headline,
                highlights: r.highlights,
              })),
              activePredictionWindow: scorecard.activePredictionWindow ?? null,
            })
          );
        }

        const { leaderboard } = await getLeaderboard(db, matchId, currentEpoch);
        if (socket.readyState === 1 && leaderboard.length > 0) {
          socket.send(
            JSON.stringify({
              type: "leaderboard_update",
              overScored: 0,
              actualRuns: 0,
              actualBucket: "0-5",
              leaderboard,
            })
          );
        }

        // Phase 3: Drain & flip atomically to LIVE
        slot.pendingLiveQueue.sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));
        for (const queued of slot.pendingLiveQueue) {
          if (socket.readyState !== 1) return;
          if (queued.type === "ball" && typeof queued.seq === "number") {
            if (queued.seq <= slot.lastSentSeq) continue;
            slot.lastSentSeq = queued.seq;
          }
          socket.send(queued.buf, { binary: false });
        }
        slot.pendingLiveQueue = [];
        slot.state = "LIVE";

        if (socket.readyState === 1) {
          socket.send(
            JSON.stringify({
              type: "replay_complete",
              matchEpoch: currentEpoch,
              lastSeq: slot.lastSentSeq,
              replayedCount: toReplay.length,
            })
          );
        }
      } catch {
        if (socket.readyState === 1) socket.close(1011, "Replay failed");
      }
    }
  );

  return { closeAll };
}
