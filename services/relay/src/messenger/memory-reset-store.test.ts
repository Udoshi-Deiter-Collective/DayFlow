import { afterEach, beforeEach, vi } from 'vitest';
import { createMemoryAdminRepository } from '../db/admin-repository.js';
import { createMemoryRelayStore, createMemoryRepository } from '../db/repository.js';
import { createMemoryResetData, createMemoryResetStore } from './memory-reset-store.js';
import { createMemoryMessengerState } from './memory-store.js';
import { describeResetStore, HOUR, type ResetDriver } from './reset-store-cases.js';

let accounts = 0;

/** The memory store and its data. Time passes with the clock of the test. */
async function createMemoryResetDriver(): Promise<ResetDriver> {
  const relay = createMemoryRelayStore();
  const repo = createMemoryRepository(relay);
  const admin = createMemoryAdminRepository(relay);
  const data = createMemoryResetData();
  const state = createMemoryMessengerState();
  return {
    store: createMemoryResetStore({ relay, state, data, admin }),
    repo,
    admin,
    newAccount: async (email = 'with_account') => {
      accounts += 1;
      const id = `acct_${accounts}`;
      const account = await repo.createAccount({
        id,
        email: `${id}@example.test`,
        displayName: 'Someone',
        emailVerifiedAt: email === 'with_account' ? new Date().toISOString() : null,
        wrappedDek: Buffer.alloc(48),
      });
      if (email === 'later') {
        const createdAt = new Date(Date.now() - HOUR).toISOString();
        relay.accounts.set(id, { ...account, createdAt });
        await repo.markEmailVerified(id);
      }
      return id;
    },
    advance: async (ms) => {
      vi.setSystemTime(Date.now() + ms);
    },
    permissions: async (accountId) =>
      [...data.permissions.values()]
        .filter((p) => p.accountId === accountId)
        .filter((p) => relay.accounts.has(p.accountId) && relay.devices.has(p.deviceId))
        .map(({ id, deviceId, method, state: stored, masterKey }) => ({
          id,
          deviceId,
          method,
          state: stored,
          masterKey,
        })),
    deleteDevice: async (_accountId, deviceId) => {
      relay.devices.delete(deviceId);
    },
  };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
});
afterEach(() => {
  vi.useRealTimers();
});

describeResetStore('memory reset store', createMemoryResetDriver);
