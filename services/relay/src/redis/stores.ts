import type { Redis } from 'ioredis';

export interface ChallengeStore {
  setJson(key: string, value: unknown, ttlSeconds: number): Promise<void>;
  getJson<T>(key: string): Promise<T | null>;
  consumeJson<T>(key: string): Promise<T | null>;
  delete(key: string): Promise<void>;
  incrementWithTtl(key: string, ttlSeconds: number): Promise<number>;
  setIfNotExists(key: string, value: string, ttlSeconds: number): Promise<boolean>;
}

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
      const fullKey = k(key);
      const count = await redis.incr(fullKey);
      if (count === 1) {
        await redis.expire(fullKey, ttlSeconds);
      }
      return count;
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
    async setIfNotExists(key, value, ttlSeconds) {
      if (readValid(key) !== null) return false;
      entries.set(key, { value, expiresAt: Date.now() + ttlSeconds * 1000 });
      return true;
    },
  };
}
