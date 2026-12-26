import type { FastifyInstance } from "fastify";
import { DEFAULT_DEMO_CONFIG, reduceMatchState, type BallEvent } from "@krikbuzz/shared";

interface WsLike {
  readyState: number;
  bufferedAmount: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  terminate(): void;
  ping(): void;
  on(event: string, listener: () => void): void;
}
import type { Database } from "../db.ts";
import type { RedisBus } from "../redis.ts";
import { getLeaderboard } from "../simulator/demoSimulator.ts";
import { rowToBallEvent } from "../ai/services.ts";

interface ClientSlot {
  socket: WsLike;
  state: "REPLAYING" | "LIVE";
  pendingLiveQueue: Array<{ raw: string; seq?: number; type?: string }>;
  lastSentSeq: number;
  alive: boolean;
}

const MAX_BUFFERED_BYTES = 1_048_576; // 1 MB slow-consumer threshold

export async function registerWebSocketHub(app: FastifyInstance, db: Database, redis: RedisBus): Promise<void> {
  const matchRooms = new Map<string, Set<ClientSlot>>();
  const roomUnsubs = new Map<string, () => Promise<void>>();

  async function ensureSubscribed(matchId: string): Promise<void> {
    if (roomUnsubs.has(matchId)) return;
    const unsub = await redis.subscribe(`krikbuzz:match:${matchId}:events`, (payload) => {
      const room = matchRooms.get(matchId);
      if (!room || room.size === 0) return;

      let parsed: { type?: string; seq?: number } | null = null;
      try {
        parsed = JSON.parse(payload) as { type?: string; seq?: number };
      } catch {
        return;
      }

      for (const slot of room) {
        if (slot.socket.readyState !== 1) continue;
        if (slot.socket.bufferedAmount > MAX_BUFFERED_BYTES) {
          slot.socket.close(4008, "Slow consumer");
          continue;
        }
        if (slot.state === "REPLAYING") {
          slot.pendingLiveQueue.push({ raw: payload, seq: parsed.seq, type: parsed.type });
          continue;
        }
        if (parsed.type === "ball" && typeof parsed.seq === "number") {
          if (parsed.seq <= slot.lastSentSeq) continue;
          slot.lastSentSeq = parsed.seq;
        } else if (parsed.type === "match_reset") {
          slot.lastSentSeq = 0;
        }
        slot.socket.send(payload);
      }
    });
    roomUnsubs.set(matchId, unsub);
  }

  // Heartbeat every 20s to prune dead sockets
  const heartbeat = setInterval(() => {
    for (const room of matchRooms.values()) {
      for (const slot of room) {
        if (!slot.alive) {
          slot.socket.terminate();
          room.delete(slot);
          continue;
        }
        slot.alive = false;
        if (slot.socket.readyState === 1) slot.socket.ping();
      }
    }
  }, 20_000);
  heartbeat.unref?.();

  app.addHook("onClose", async () => {
    clearInterval(heartbeat);
    for (const unsub of roomUnsubs.values()) await unsub();
    roomUnsubs.clear();
  });

  app.get("/ws", { websocket: true }, async (socket, req) => {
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

    socket.on("pong", () => {
      slot.alive = true;
    });

    // Phase 1: Register in REPLAYING state & subscribe to Redis BEFORE reading Postgres
    let room = matchRooms.get(matchId);
    if (!room) {
      room = new Set();
      matchRooms.set(matchId, room);
    }
    room.add(slot);
    await ensureSubscribed(matchId);

    socket.on("close", () => {
      room?.delete(slot);
    });

    try {
      // Phase 2: Replay from Postgres
      const matchRes = await db.query<{ match_epoch: number; last_seq: number }>(
        `SELECT match_epoch, last_seq FROM matches WHERE id = $1`,
        [matchId]
      );
      if (matchRes.rows.length === 0) {
        socket.close(4004, "Match not found");
        return;
      }

      const currentEpoch = Number(matchRes.rows[0].match_epoch);
      const currentLastSeq = Number(matchRes.rows[0].last_seq);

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

      const ballRows = await db.query<Record<string, unknown>>(
        `SELECT * FROM balls WHERE match_id = $1 AND match_epoch = $2 ORDER BY seq ASC`,
        [matchId, currentEpoch]
      );
      const allBalls: BallEvent[] = ballRows.rows.map(rowToBallEvent);
      const toReplay = allBalls.filter((b) => b.seq > since);

      if (socket.readyState !== 1) return;
      socket.send(JSON.stringify({ type: "replay_start", fromSeq: since, count: toReplay.length, epoch: currentEpoch }));

      for (const ball of toReplay) {
        if (socket.readyState !== 1) return;
        socket.send(JSON.stringify({ type: "ball", ...ball }));
        slot.lastSentSeq = ball.seq;
      }

      const scorecard = reduceMatchState(DEFAULT_DEMO_CONFIG, allBalls);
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
        socket.send(queued.raw);
      }
      slot.pendingLiveQueue = [];
      slot.state = "LIVE";

      if (socket.readyState === 1) {
        socket.send(JSON.stringify({ type: "replay_complete", lastSeq: slot.lastSentSeq, replayedCount: toReplay.length }));
      }
    } catch {
      if (socket.readyState === 1) socket.close(1011, "Replay failed");
    }
  });
}
