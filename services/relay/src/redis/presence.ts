/** Who is online: a mark per account that goes by itself unless the app renews it. */

import type { Redis } from 'ioredis';

/** Longer than two heartbeats of the app, so that one lost or late one does not show. */
export const PRESENCE_TTL_SECONDS = 90;

export interface PresenceStore {
  beat(accountId: string): Promise<void>;
  /** Those of `accountIds` who are online. */
  online(accountIds: readonly string[]): Promise<ReadonlySet<string>>;
}

export function createRedisPresenceStore(redis: Redis, prefix = 'wh:relay:'): PresenceStore {
  const key = (accountId: string): string => `${prefix}presence:${accountId}`;
  return {
    beat: async (accountId) => {
      await redis.set(key(accountId), '1', 'EX', PRESENCE_TTL_SECONDS);
    },
    online: async (accountIds) => {
      if (accountIds.length === 0) return new Set();
      const marks = await redis.mget(accountIds.map(key));
      return new Set(accountIds.filter((_, index) => marks[index] !== null));
    },
  };
}

export function createMemoryPresenceStore(now: () => number = Date.now): PresenceStore {
  const until = new Map<string, number>();
  return {
    beat: async (accountId) => {
      until.set(accountId, now() + PRESENCE_TTL_SECONDS * 1000);
    },
    online: async (accountIds) =>
      new Set(accountIds.filter((accountId) => (until.get(accountId) ?? 0) > now())),
  };
}
