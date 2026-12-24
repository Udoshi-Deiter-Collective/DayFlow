import type { Redis } from 'ioredis';

export interface ChallengeStore {
  setJson(key: string, value: unknown, ttlSeconds: number): Promise<void>;
  getJson<T>(key: string): Promise<T | null>;
  consumeJson<T>(key: string): Promise<T | null>;
  delete(key: string): Promise<void>;
  /** Count one attempt. The key always gets an end, and later attempts do not move it. */
  incrementWithTtl(key: string, ttlSeconds: number): Promise<number>;
  /** Take one attempt back. Does nothing once the key has run out. */
  decrement(key: string): Promise<void>;
  setIfNotExists(key: string, value: string, ttlSeconds: number): Promise<boolean>;
}

// Scripts, because a count without an end would lock an account until someone deletes the key. The
// TTL check also repairs keys that an older version left behind without one.
const INCREMENT = `
local count = redis.call('INCR', KEYS[1])
if redis.call('TTL', KEYS[1]) < 0 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
return count`;
const DECREMENT = `
if tonumber(redis.call('GET', KEYS[1]) or '0') > 0 then redis.call('DECR', KEYS[1]) end
return 0`;

export function createRedisChallengeStore(redis: Redis, prefix = 'wh:relay:'): ChallengeStore {
  const k = (key: string): string => `${prefix}${key}`;

  return {
    async setJson(key, value, ttlSeconds) {
      await redis.set(k(key), JSON.stringify(value), 'EX', ttlSeconds);
    },
    async getJson<T>(key: string): Promise<T | null> {
      const raw = await redis.get(k(key));
      return raw ? (JSON.parse(raw) as T) : null;
    },
    async consumeJson<T>(key: string): Promise<T | null> {
      const raw = await redis.getdel(k(key));
      return raw ? (JSON.parse(raw) as T) : null;
    },
    async delete(key) {
      await redis.del(k(key));
    },
    async incrementWithTtl(key, ttlSeconds) {
      return Number(await redis.eval(INCREMENT, 1, k(key), ttlSeconds));
    },
    async decrement(key) {
      await redis.eval(DECREMENT, 1, k(key));
    },
    async setIfNotExists(key, value, ttlSeconds) {
      const res = await redis.set(k(key), value, 'EX', ttlSeconds, 'NX');
      return res === 'OK';
    },
  };
}

export function createMemoryChallengeStore(): ChallengeStore {
  const entries = new Map<string, { value: string; expiresAt: number }>();

  const readValid = (key: string): string | null => {
    const item = entries.get(key);
    if (!item) return null;
    if (item.expiresAt <= Date.now()) {
      entries.delete(key);
      return null;
    }
    return item.value;
  };

  return {
    async setJson(key, value, ttlSeconds) {
      entries.set(key, {
        value: JSON.stringify(value),
        expiresAt: Date.now() + ttlSeconds * 1000,
      });
    },
    async getJson<T>(key: string): Promise<T | null> {
      const raw = readValid(key);
      return raw ? (JSON.parse(raw) as T) : null;
    },
    async consumeJson<T>(key: string): Promise<T | null> {
      const raw = readValid(key);
      if (raw !== null) entries.delete(key);
      return raw ? (JSON.parse(raw) as T) : null;
    },
    async delete(key) {
      entries.delete(key);
    },
    async incrementWithTtl(key, ttlSeconds) {
      const current = readValid(key);
      const next = (current ? Number(current) : 0) + 1;
      const existing = entries.get(key);
      entries.set(key, {
        value: String(next),
        expiresAt:
          existing && existing.expiresAt > Date.now()
            ? existing.expiresAt
            : Date.now() + ttlSeconds * 1000,
      });
      return next;
    },
    async decrement(key) {
      const current = Number(readValid(key) ?? 0);
      const existing = entries.get(key);
      if (existing && current > 0) entries.set(key, { ...existing, value: String(current - 1) });
    },
    async setIfNotExists(key, value, ttlSeconds) {
      if (readValid(key) !== null) return false;
      entries.set(key, { value, expiresAt: Date.now() + ttlSeconds * 1000 });
      return true;
    },
  };
}
