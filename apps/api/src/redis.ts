import { EventEmitter } from "node:events";
import { Redis } from "ioredis";

export interface RedisBus {
  publish(channel: string, payload: string): Promise<void>;
  subscribe(channel: string, handler: (payload: string) => void): Promise<() => Promise<void>>;
  acquireSimLock(key: string, instanceId: string, ttlMs: number): Promise<boolean>;
  checkChatRateLimit(key: string, nowMs: number, windowMs: number, maxRequests: number): Promise<{ allowed: boolean; retryAfterSec: number }>;
  ping(): Promise<boolean>;
  close(): Promise<void>;
}

const ACQUIRE_LOCK_LUA = `
local cur = redis.call('GET', KEYS[1])
if not cur or cur == ARGV[1] then
  redis.call('SET', KEYS[1], ARGV[1], 'PX', ARGV[2])
  return 1
end
return 0
`;

// Atomic sliding window using Redis ZSET
const CHAT_RATE_LIMIT_LUA = `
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
  return {0, math.ceil(retryMs / 1000)}
end
redis.call('ZADD', key, now, member)
redis.call('PEXPIRE', key, window)
return {1, 0}
`;

export async function createRedisBus(): Promise<RedisBus> {
  if (process.env.USE_EMBEDDED_DB === "1") {
    // shortcut: single-process EventEmitter + Map for zero-Docker local tests; use Redis 7 in production
    const emitter = new EventEmitter();
    const locks = new Map<string, { holder: string; expiresAt: number }>();
    const windows = new Map<string, number[]>();

    return {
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
      async checkChatRateLimit(key, nowMs, windowMs, maxRequests) {
        const timestamps = (windows.get(key) ?? []).filter((t) => t > nowMs - windowMs);
        if (timestamps.length >= maxRequests) {
          const retryMs = Math.max(1000, windowMs - (nowMs - timestamps[0]));
          windows.set(key, timestamps);
          return { allowed: false, retryAfterSec: Math.ceil(retryMs / 1000) };
        }
        timestamps.push(nowMs);
        windows.set(key, timestamps);
        return { allowed: true, retryAfterSec: 0 };
      },
      async ping() {
        return true;
      },
      async close() {
        emitter.removeAllListeners();
      },
    };
  }

  const url = process.env.REDIS_URL ?? "redis://localhost:6379";
  const pub = new Redis(url);
  const sub = new Redis(url);
  const cmd = new Redis(url);

  const handlers = new Map<string, Set<(payload: string) => void>>();
  sub.on("message", (channel, message) => {
    const set = handlers.get(channel);
    if (!set) return;
    for (const fn of set) fn(message);
  });

  return {
    async publish(channel, payload) {
      await pub.publish(channel, payload);
    },
    async subscribe(channel, handler) {
      let set = handlers.get(channel);
      if (!set) {
        set = new Set();
        handlers.set(channel, set);
        await sub.subscribe(channel);
      }
      set.add(handler);
      return async () => {
        const cur = handlers.get(channel);
        if (!cur) return;
        cur.delete(handler);
        if (cur.size === 0) {
          handlers.delete(channel);
          await sub.unsubscribe(channel);
        }
      };
    },
    async acquireSimLock(key, instanceId, ttlMs) {
      const res = await cmd.eval(ACQUIRE_LOCK_LUA, 1, key, instanceId, String(ttlMs));
      return Number(res) === 1;
    },
    async checkChatRateLimit(key, nowMs, windowMs, maxRequests) {
      const member = `${nowMs}-${Math.random().toString(36).slice(2, 8)}`;
      const res = (await cmd.eval(
        CHAT_RATE_LIMIT_LUA,
        1,
        key,
        String(nowMs),
        String(windowMs),
        String(maxRequests),
        member
      )) as [number, number];
      return { allowed: Number(res[0]) === 1, retryAfterSec: Number(res[1] ?? 0) };
    },
    async ping() {
      const res = await cmd.ping();
      return res === "PONG";
    },
    async close() {
      await Promise.all([pub.quit(), sub.quit(), cmd.quit()]);
    },
  };
}
