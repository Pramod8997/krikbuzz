import { EventEmitter } from "node:events";
import { Redis } from "ioredis";
import type { BallEvent } from "@krikbuzz/shared";
import { getEnv } from "./config/env.ts";

const RING_BUFFER_MAX = 500;
const RING_BUFFER_TTL_SEC = 86_400;
const FALLBACK_RL_MAX_KEYS = 10_000;

export interface RateLimitResult {
  allowed: boolean;
  retryAfterSec: number;
  remaining: number;
}

export interface RedisBus {
  publish(channel: string, payload: string): Promise<void>;
  subscribe(channel: string, handler: (payload: string) => void): Promise<() => Promise<void>>;
  acquireSimLock(key: string, instanceId: string, ttlMs: number): Promise<boolean>;
  releaseSimLock(key: string, instanceId: string): Promise<void>;
  checkRateLimit(key: string, windowMs: number, maxRequests: number, nowMs?: number): Promise<RateLimitResult>;
  checkChatRateLimit(key: string, nowMs: number, windowMs: number, maxRequests: number): Promise<{ allowed: boolean; retryAfterSec: number }>;
  pushBallToRingBuffer(matchId: string, epoch: number, ball: BallEvent): Promise<void>;
  updateBallInRingBuffer(matchId: string, epoch: number, seq: number, commentary: string, commentarySource: "ai" | "fallback"): Promise<void>;
  hydrateBallRingBuffer(matchId: string, epoch: number, balls: BallEvent[]): Promise<void>;
  getBallsFromRingBuffer(matchId: string, epoch: number, since: number, expectedLastSeq: number): Promise<BallEvent[] | null>;
  getBallFromRingBuffer(matchId: string, epoch: number, seq: number): Promise<BallEvent | null>;
  pruneEpochKeys(matchId: string, minKeepEpoch: number): Promise<void>;
  getCache(key: string): Promise<string | null>;
  setCache(key: string, value: string, ttlSec: number): Promise<void>;
  delCache(key: string): Promise<void>;
  pushChatCache(matchId: string, messageJson: string): Promise<void>;
  hydrateChatCache(matchId: string, chronologicalJson: string[]): Promise<void>;
  getChatCache(matchId: string, limit: number): Promise<string[] | null>;
  incrByWithTtl(key: string, delta: number, ttlSec: number): Promise<number>;
  revokeJti(jti: string, ttlSec: number): Promise<void>;
  isJtiRevoked(jti: string, failClosed?: boolean): Promise<boolean>;
  ping(): Promise<boolean>;
  close(): Promise<void>;
}

const inflightRequests = new Map<string, Promise<unknown>>();

export function singleFlight<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const existing = inflightRequests.get(key) as Promise<T> | undefined;
  if (existing) return existing;
  const p = fn().finally(() => {
    inflightRequests.delete(key);
  });
  inflightRequests.set(key, p);
  return p;
}

const ACQUIRE_LOCK_LUA = `
local cur = redis.call('GET', KEYS[1])
if not cur or cur == ARGV[1] then
  redis.call('SET', KEYS[1], ARGV[1], 'PX', ARGV[2])
  return 1
end
return 0
`;

const RELEASE_LOCK_LUA = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('DEL', KEYS[1])
end
return 0
`;

const RATE_LIMIT_LUA = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local window = tonumber(ARGV[2])
local maxReq = tonumber(ARGV[3])
local member = ARGV[4]

redis.call('ZREMRANGEBYSCORE', key, '-inf', now - window)
local count = redis.call('ZCARD', key)
if count >= maxReq then
  local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
  local retryMs = window
  if oldest[2] then
    retryMs = math.max(1000, window - (now - tonumber(oldest[2])))
  end
  return {0, math.ceil(retryMs / 1000), 0}
end
redis.call('ZADD', key, now, member)
redis.call('PEXPIRE', key, window)
return {1, 0, maxReq - count - 1}
`;

export function ringBufferKey(matchId: string, epoch: number): string {
  return `krikbuzz:match:${matchId}:${epoch}:balls`;
}

function checkMemoryRateLimit(
  windows: Map<string, number[]>,
  key: string,
  nowMs: number,
  windowMs: number,
  maxRequests: number
): RateLimitResult {
  const timestamps = (windows.get(key) ?? []).filter((t) => t > nowMs - windowMs);
  if (timestamps.length >= maxRequests) {
    const retryMs = Math.max(1000, windowMs - (nowMs - timestamps[0]));
    windows.set(key, timestamps);
    return { allowed: false, retryAfterSec: Math.ceil(retryMs / 1000), remaining: 0 };
  }
  if (!windows.has(key) && windows.size >= FALLBACK_RL_MAX_KEYS) {
    const firstKey = windows.keys().next().value;
    if (firstKey !== undefined) windows.delete(firstKey);
  }
  timestamps.push(nowMs);
  windows.set(key, timestamps);
  return { allowed: true, retryAfterSec: 0, remaining: Math.max(0, maxRequests - timestamps.length) };
}

export async function createRedisBus(): Promise<RedisBus> {
  const env = getEnv();

  if (env.USE_EMBEDDED_DB === "1") {
    // shortcut: single-process EventEmitter + Maps for zero-Docker local tests; use Redis 7 in production
    const emitter = new EventEmitter();
    const locks = new Map<string, { holder: string; expiresAt: number }>();
    const windows = new Map<string, number[]>();
    const ringBuffers = new Map<string, Map<number, BallEvent>>();
    const kvCache = new Map<string, { value: string; expiresAt: number }>();
    const chatLists = new Map<string, string[]>();
    const counters = new Map<string, { value: number; expiresAt: number }>();
    const revokedJtis = new Map<string, number>();

    const getCached = (key: string): string | null => {
      const hit = kvCache.get(key);
      if (!hit) return null;
      if (hit.expiresAt <= Date.now()) {
        kvCache.delete(key);
        return null;
      }
      return hit.value;
    };

    const bus: RedisBus = {
      async publish(channel, payload) {
        emitter.emit(channel, payload);
      },
      async subscribe(channel, handler) {
        emitter.on(channel, handler);
        return async () => {
          emitter.off(channel, handler);
        };
      },
      async acquireSimLock(key, instanceId, ttlMs) {
        const now = Date.now();
        const cur = locks.get(key);
        if (!cur || cur.expiresAt <= now || cur.holder === instanceId) {
          locks.set(key, { holder: instanceId, expiresAt: now + ttlMs });
          return true;
        }
        return false;
      },
      async releaseSimLock(key, instanceId) {
        const cur = locks.get(key);
        if (cur?.holder === instanceId) locks.delete(key);
      },
      async checkRateLimit(key, windowMs, maxRequests, nowMs = Date.now()) {
        return checkMemoryRateLimit(windows, key, nowMs, windowMs, maxRequests);
      },
      async checkChatRateLimit(key, nowMs, windowMs, maxRequests) {
        const r = await bus.checkRateLimit(key, windowMs, maxRequests, nowMs);
        return { allowed: r.allowed, retryAfterSec: r.retryAfterSec };
      },
      async pushBallToRingBuffer(matchId, epoch, ball) {
        const key = ringBufferKey(matchId, epoch);
        let buf = ringBuffers.get(key);
        if (!buf) {
          buf = new Map();
          ringBuffers.set(key, buf);
        }
        buf.set(ball.seq, ball);
        if (buf.size > RING_BUFFER_MAX) {
          const oldestSeq = Math.min(...buf.keys());
          buf.delete(oldestSeq);
        }
      },
      async updateBallInRingBuffer(matchId, epoch, seq, commentary, commentarySource) {
        const buf = ringBuffers.get(ringBufferKey(matchId, epoch));
        const cur = buf?.get(seq);
        if (cur && buf) {
          buf.set(seq, { ...cur, commentary, commentarySource });
        }
      },
      async hydrateBallRingBuffer(matchId, epoch, balls) {
        const key = ringBufferKey(matchId, epoch);
        const buf = new Map<number, BallEvent>();
        for (const b of balls.slice(-RING_BUFFER_MAX)) {
          buf.set(b.seq, b);
        }
        ringBuffers.set(key, buf);
      },
      async getBallsFromRingBuffer(matchId, epoch, since, expectedLastSeq) {
        if (expectedLastSeq === 0 || since >= expectedLastSeq) return [];
        const buf = ringBuffers.get(ringBufferKey(matchId, epoch));
        if (!buf || buf.size === 0) return null;
        const list = [...buf.values()].filter((b) => b.seq > since).sort((a, b) => a.seq - b.seq);
        if (list.length !== expectedLastSeq - since || list[0]?.seq !== since + 1) return null;
        return list;
      },
      async getBallFromRingBuffer(matchId, epoch, seq) {
        return ringBuffers.get(ringBufferKey(matchId, epoch))?.get(seq) ?? null;
      },
      async pruneEpochKeys(matchId, minKeepEpoch) {
        for (let e = Math.max(1, minKeepEpoch - 10); e < minKeepEpoch; e++) {
          ringBuffers.delete(ringBufferKey(matchId, e));
          kvCache.delete(`krikbuzz:cache:leaderboard:${matchId}:${e}`);
        }
      },
      async getCache(key) {
        return getCached(key);
      },
      async setCache(key, value, ttlSec) {
        kvCache.set(key, { value, expiresAt: Date.now() + ttlSec * 1000 });
      },
      async delCache(key) {
        kvCache.delete(key);
      },
      async pushChatCache(matchId, messageJson) {
        const key = `krikbuzz:cache:chat:${matchId}`;
        const cur = chatLists.get(key) ?? [];
        cur.unshift(messageJson);
        if (cur.length > 50) cur.length = 50;
        chatLists.set(key, cur);
      },
      async hydrateChatCache(matchId, chronologicalJson) {
        const key = `krikbuzz:cache:chat:${matchId}`;
        if (chronologicalJson.length === 0) {
          chatLists.delete(key);
          return;
        }
        chatLists.set(key, [...chronologicalJson].slice(-50).reverse());
      },
      async getChatCache(matchId, limit) {
        const cur = chatLists.get(`krikbuzz:cache:chat:${matchId}`);
        if (!cur || cur.length === 0) return null;
        return cur.slice(0, limit).reverse();
      },
      async incrByWithTtl(key, delta, ttlSec) {
        const now = Date.now();
        const cur = counters.get(key);
        if (!cur || cur.expiresAt <= now) {
          counters.set(key, { value: delta, expiresAt: now + ttlSec * 1000 });
          return delta;
        }
        cur.value += delta;
        return cur.value;
      },
      async revokeJti(jti, ttlSec) {
        revokedJtis.set(jti, Date.now() + Math.max(1, ttlSec) * 1000);
      },
      async isJtiRevoked(jti) {
        const exp = revokedJtis.get(jti);
        if (!exp) return false;
        if (exp <= Date.now()) {
          revokedJtis.delete(jti);
          return false;
        }
        return true;
      },
      async ping() {
        return true;
      },
      async close() {
        emitter.removeAllListeners();
      },
    };
    return bus;
  }

  const redisOpts = {
    maxRetriesPerRequest: 2,
    enableReadyCheck: true,
    retryStrategy: (times: number) => Math.min(times * 200, 3000),
  };

  const pub = new Redis(env.REDIS_URL, redisOpts);
  const sub = new Redis(env.REDIS_URL, redisOpts);
  const cmd = new Redis(env.REDIS_URL, redisOpts);

  for (const client of [pub, sub, cmd]) {
    client.on("error", () => {});
  }

  const fallbackWindows = new Map<string, number[]>();
  const fallbackCounters = new Map<string, { value: number; expiresAt: number }>();
  const handlers = new Map<string, Set<(payload: string) => void>>();

  sub.on("message", (channel, message) => {
    const set = handlers.get(channel);
    if (!set) return;
    for (const fn of set) fn(message);
  });

  const bus: RedisBus = {
    async publish(channel, payload) {
      try {
        await pub.publish(channel, payload);
      } catch {
        // Fallback to local WS fan-out during transient Redis blip
        const set = handlers.get(channel);
        if (set) {
          for (const fn of set) fn(payload);
        }
      }
    },
    async subscribe(channel, handler) {
      let set = handlers.get(channel);
      if (!set) {
        set = new Set();
        handlers.set(channel, set);
        await sub.subscribe(channel).catch(() => {});
      }
      set.add(handler);
      return async () => {
        const cur = handlers.get(channel);
        if (!cur) return;
        cur.delete(handler);
        if (cur.size === 0) {
          handlers.delete(channel);
          await sub.unsubscribe(channel).catch(() => {});
        }
      };
    },
    async acquireSimLock(key, instanceId, ttlMs) {
      try {
        const res = await cmd.eval(ACQUIRE_LOCK_LUA, 1, key, instanceId, String(ttlMs));
        return Number(res) === 1;
      } catch {
        return false;
      }
    },
    async releaseSimLock(key, instanceId) {
      try {
        await cmd.eval(RELEASE_LOCK_LUA, 1, key, instanceId);
      } catch {
        // Ignore on shutdown
      }
    },
    async checkRateLimit(key, windowMs, maxRequests, nowMs = Date.now()) {
      const member = `${nowMs}-${Math.random().toString(36).slice(2, 8)}`;
      try {
        const res = (await cmd.eval(
          RATE_LIMIT_LUA,
          1,
          key,
          String(nowMs),
          String(windowMs),
          String(maxRequests),
          member
        )) as [number, number, number];
        return {
          allowed: Number(res[0]) === 1,
          retryAfterSec: Number(res[1] ?? 0),
          remaining: Number(res[2] ?? 0),
        };
      } catch {
        return checkMemoryRateLimit(fallbackWindows, key, nowMs, windowMs, maxRequests);
      }
    },
    async checkChatRateLimit(key, nowMs, windowMs, maxRequests) {
      const r = await bus.checkRateLimit(key, windowMs, maxRequests, nowMs);
      return { allowed: r.allowed, retryAfterSec: r.retryAfterSec };
    },
    async pushBallToRingBuffer(matchId, epoch, ball) {
      const key = ringBufferKey(matchId, epoch);
      const serialized = JSON.stringify(ball);
      try {
        const pipe = cmd.pipeline();
        pipe.zremrangebyscore(key, ball.seq, ball.seq);
        pipe.zadd(key, ball.seq, serialized);
        pipe.zremrangebyrank(key, 0, -(RING_BUFFER_MAX + 1));
        pipe.expire(key, RING_BUFFER_TTL_SEC);
        await pipe.exec();
      } catch {
        // Best-effort cache write
      }
    },
    async updateBallInRingBuffer(matchId, epoch, seq, commentary, commentarySource) {
      const key = ringBufferKey(matchId, epoch);
      try {
        const members = await cmd.zrangebyscore(key, seq, seq);
        if (members.length === 0) return;
        const parsed = JSON.parse(members[0]) as BallEvent;
        parsed.commentary = commentary;
        parsed.commentarySource = commentarySource;
        const pipe = cmd.pipeline();
        pipe.zremrangebyscore(key, seq, seq);
        pipe.zadd(key, seq, JSON.stringify(parsed));
        pipe.expire(key, RING_BUFFER_TTL_SEC);
        await pipe.exec();
      } catch {
        // Best-effort cache update
      }
    },
    async hydrateBallRingBuffer(matchId, epoch, balls) {
      if (balls.length === 0) return;
      const key = ringBufferKey(matchId, epoch);
      const slice = balls.slice(-RING_BUFFER_MAX);
      try {
        const pipe = cmd.pipeline();
        pipe.del(key);
        const args: (string | number)[] = [];
        for (const b of slice) {
          args.push(b.seq, JSON.stringify(b));
        }
        pipe.zadd(key, ...args);
        pipe.expire(key, RING_BUFFER_TTL_SEC);
        await pipe.exec();
      } catch {
        // Best-effort hydration
      }
    },
    async getBallsFromRingBuffer(matchId, epoch, since, expectedLastSeq) {
      if (expectedLastSeq === 0 || since >= expectedLastSeq) return [];
      const key = ringBufferKey(matchId, epoch);
      try {
        const raw = await cmd.zrangebyscore(key, `(${since}`, "+inf");
        if (raw.length === 0) return null;
        const balls = raw.map((item) => JSON.parse(item) as BallEvent);
        if (balls.length !== expectedLastSeq - since || balls[0]?.seq !== since + 1) {
          return null;
        }
        return balls;
      } catch {
        return null;
      }
    },
    async getBallFromRingBuffer(matchId, epoch, seq) {
      try {
        const raw = await cmd.zrangebyscore(ringBufferKey(matchId, epoch), seq, seq);
        return raw.length > 0 ? (JSON.parse(raw[0]) as BallEvent) : null;
      } catch {
        return null;
      }
    },
    async pruneEpochKeys(matchId, minKeepEpoch) {
      const keys: string[] = [];
      for (let e = Math.max(1, minKeepEpoch - 10); e < minKeepEpoch; e++) {
        keys.push(ringBufferKey(matchId, e), `krikbuzz:cache:leaderboard:${matchId}:${e}`);
      }
      if (keys.length === 0) return;
      try {
        await cmd.del(...keys);
      } catch {
        // Best-effort cleanup
      }
    },
    async getCache(key) {
      try {
        return await cmd.get(key);
      } catch {
        return null;
      }
    },
    async setCache(key, value, ttlSec) {
      try {
        await cmd.set(key, value, "EX", Math.max(1, Math.ceil(ttlSec)));
      } catch {
        // Best-effort
      }
    },
    async delCache(key) {
      try {
        await cmd.del(key);
      } catch {
        // Best-effort
      }
    },
    async pushChatCache(matchId, messageJson) {
      const key = `krikbuzz:cache:chat:${matchId}`;
      try {
        const pipe = cmd.pipeline();
        pipe.lpush(key, messageJson);
        pipe.ltrim(key, 0, 49);
        pipe.expire(key, 3600);
        await pipe.exec();
      } catch {
        // Best-effort
      }
    },
    async hydrateChatCache(matchId, chronologicalJson) {
      const key = `krikbuzz:cache:chat:${matchId}`;
      try {
        if (chronologicalJson.length === 0) {
          await cmd.del(key);
          return;
        }
        const newestFirst = [...chronologicalJson].slice(-50).reverse();
        const pipe = cmd.pipeline();
        pipe.del(key);
        pipe.rpush(key, ...newestFirst);
        pipe.expire(key, 3600);
        await pipe.exec();
      } catch {
        // Best-effort
      }
    },
    async getChatCache(matchId, limit) {
      try {
        const rows = await cmd.lrange(`krikbuzz:cache:chat:${matchId}`, 0, limit - 1);
        if (rows.length === 0) return null;
        return rows.reverse();
      } catch {
        return null;
      }
    },
    async incrByWithTtl(key, delta, ttlSec) {
      try {
        const val = await cmd.incrby(key, delta);
        if (val === delta) {
          await cmd.expire(key, ttlSec);
        }
        return val;
      } catch {
        const now = Date.now();
        const cur = fallbackCounters.get(key);
        if (!cur || cur.expiresAt <= now) {
          fallbackCounters.set(key, { value: delta, expiresAt: now + ttlSec * 1000 });
          return delta;
        }
        cur.value += delta;
        return cur.value;
      }
    },
    async revokeJti(jti, ttlSec) {
      await cmd.set(`krikbuzz:revoked:jti:${jti}`, "1", "EX", Math.max(1, Math.ceil(ttlSec)));
    },
    async isJtiRevoked(jti, failClosed = false) {
      try {
        const val = await cmd.get(`krikbuzz:revoked:jti:${jti}`);
        return val !== null;
      } catch {
        if (failClosed) {
          throw Object.assign(new Error("Token revocation check unavailable"), { statusCode: 503 });
        }
        return false;
      }
    },
    async ping() {
      try {
        if (cmd.status === "end" || cmd.status === "close" || cmd.status === "reconnecting") return false;
        const res = await Promise.race([
          cmd.ping(),
          new Promise<string>((_, reject) => setTimeout(() => reject(new Error("Redis ping timeout")), 1000)),
        ]);
        return res === "PONG";
      } catch {
        return false;
      }
    },
    async close() {
      await Promise.allSettled([pub.quit(), sub.quit(), cmd.quit()]);
    },
  };

  return bus;
}
