import { randomBytes } from 'node:crypto';
import type { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createRedisClient } from './client.js';
import {
  type ChallengeStore,
  createMemoryChallengeStore,
  createRedisChallengeStore,
} from './stores.js';

const REDIS_URL = process.env['TEST_REDIS_URL'];

describe.each([
  ['memory', true],
  ['Redis', Boolean(REDIS_URL)],
] as const)('counting attempts: %s', (kind, enabled) => {
  const prefix = `test:${randomBytes(6).toString('hex')}:`;
  let redis: Redis | null = null;
  let store: ChallengeStore;

  beforeAll(async () => {
    if (kind === 'Redis' && REDIS_URL) {
      redis = createRedisClient(REDIS_URL);
      if (redis.status === 'wait') await redis.connect();
      store = createRedisChallengeStore(redis, prefix);
    } else store = createMemoryChallengeStore();
  });
  afterAll(async () => {
    if (redis) await redis.quit();
  });

  it.skipIf(!enabled)('counts requests that arrive together once each', async () => {
    const counts = await Promise.all(
      Array.from({ length: 20 }, () => store.incrementWithTtl('together', 60)),
    );
    expect([...counts].sort((a, b) => a - b)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
  });

  it.skipIf(!enabled)(
    'takes one attempt back, but never below zero and never a new key',
    async () => {
      await store.incrementWithTtl('back', 60);
      await store.incrementWithTtl('back', 60);
      await store.decrement('back');
      expect(await store.incrementWithTtl('back', 60)).toBe(2);
      await store.decrement('missing');
      expect(await store.incrementWithTtl('missing', 60)).toBe(1);
    },
  );

  // Not listed as skipped for memory: the database run fails when any test is skipped.
  if (kind !== 'memory') {
    it.skipIf(!enabled)('always sets an end, and keeps the first one', async () => {
      if (!redis) throw new Error('No Redis');
      // The relay stops, or the connection drops, right after the count.
      vi.spyOn(redis, 'expire').mockRejectedValue(new Error('connection lost'));
      await store.incrementWithTtl('interrupted', 60).catch(() => 0);
      expect(await redis.ttl(`${prefix}interrupted`)).toBeGreaterThan(0);

      await redis.set(`${prefix}orphan`, '7');
      expect(await store.incrementWithTtl('orphan', 60)).toBe(8);
      expect(await redis.ttl(`${prefix}orphan`)).toBeGreaterThan(0);

      await redis.expireat(`${prefix}orphan`, Math.floor(Date.now() / 1000) + 5);
      await store.incrementWithTtl('orphan', 60);
      expect(await redis.ttl(`${prefix}orphan`)).toBeLessThanOrEqual(5);
    });
  }
});
