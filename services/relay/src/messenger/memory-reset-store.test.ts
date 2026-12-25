import { randomBytes } from 'node:crypto';
import { afterEach, beforeEach, vi } from 'vitest';
import { createMemoryAdminRepository } from '../db/admin-repository.js';
import { createMemoryRelayStore, createMemoryRepository } from '../db/repository.js';
import { createMemoryResetData, createMemoryResetStore } from './memory-reset-store.js';
import { createMemoryMessengerState } from './memory-store.js';
import { describeResetStore, HOUR, type ResetDriver } from './reset-store-cases.js';
import { describeResetWaits } from './reset-wait-cases.js';

let accounts = 0;

/** The memory store and its data. Time passes with the clock of the test. */
async function createMemoryResetDriver(): Promise<ResetDriver> {
  const relay = createMemoryRelayStore();
  const repo = createMemoryRepository(relay);
  const admin = createMemoryAdminRepository(relay);
  const data = createMemoryResetData();
  const state = createMemoryMessengerState();
  const store = createMemoryResetStore({ relay, state, data, admin });
  return {
    store,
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
    nameOf: async (accountId) => {
      const localpart = state.localparts.get(accountId) ?? `u${randomBytes(16).toString('hex')}`;
      state.localparts.set(accountId, localpart);
      return localpart;
    },
    openSession: async (accountId, deviceId) => {
      const localpart = state.localparts.get(accountId) ?? `u${randomBytes(16).toString('hex')}`;
      state.localparts.set(accountId, localpart);
      const matrixDeviceId = randomBytes(16).toString('hex');
      state.map(deviceId, { accountId, device: { localpart, matrixDeviceId } });
      return matrixDeviceId;
    },
    marks: async (accountId) => {
      await store.claimNotices(0); // lets the store drop what went with a device or an account
      return [...data.marks.values()]
        .filter((mark) => mark.accountId === accountId)
        .map(({ id, deviceId }) => ({ id, deviceId }));
    },
    waits: async (accountId) => {
      await store.claimNotices(0);
      return [...data.waits.values()]
        .filter((wait) => wait.accountId === accountId)
        .sort((a, b) => a.createdAt - b.createdAt)
        .map(({ id, state: stored, reason, weight, step }) => ({
          id,
          state: stored,
          reason,
          weight,
          step,
        }));
    },
    deleteAccount: async (accountId) => {
      relay.accounts.delete(accountId);
    },
    notices: async (accountId) => {
      await store.claimNotices(0);
      return [...data.notices.values()]
        .filter((notice) => notice.accountId === accountId)
        .map(({ id, outcome, sentAs, attempts }) => ({ id, outcome, sentAs, attempts }));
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
describeResetWaits('memory reset store', createMemoryResetDriver);
