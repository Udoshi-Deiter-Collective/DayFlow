import { createMemoryAdminRepository } from '../db/admin-repository.js';
import { createMemoryRelayStore, createMemoryRepository } from '../db/repository.js';
import { createMemorySafetyData, createMemorySafetyStore } from './memory-safety-store.js';
import { createMemoryMessengerState, createMemoryMessengerStore } from './memory-store.js';
import { accountNameOf, DAY, type SafetyDriver, uid } from './safety-store-actors.js';
import { describeSafetyStore } from './safety-store-cases.js';

async function createMemoryDriver(): Promise<SafetyDriver> {
  const relay = createMemoryRelayStore();
  const repo = createMemoryRepository(relay);
  const data = createMemorySafetyData();
  let skewMs = 0;
  const state = createMemoryMessengerState(() => Date.now() + skewMs);
  return {
    repo,
    admin: createMemoryAdminRepository(relay),
    messenger: createMemoryMessengerStore({ relay, state }),
    storeWith: (settings) => createMemorySafetyStore({ relay, messenger: state, settings, data }),
    newAccount: async () => {
      const id = uid('acct');
      await repo.createAccount({
        id,
        email: `${id}@example.test`,
        displayName: accountNameOf(id),
        emailVerifiedAt: null,
        wrappedDek: Buffer.alloc(48),
      });
      return id;
    },
    age: async (accountId, days) => {
      const account = relay.accounts.get(accountId);
      if (!account) throw new Error('no such account');
      const createdAt = new Date(Date.parse(account.createdAt) - days * DAY).toISOString();
      relay.accounts.set(accountId, { ...account, createdAt });
    },
    advance: async (ms) => {
      skewMs += ms;
    },
    bandHistory: async (accountId) =>
      data.bandChanges
        .filter((change) => change.accountId === accountId)
        .map(({ oldBand, newBand, adminUsername }) => ({ oldBand, newBand, adminUsername })),
  };
}

describeSafetyStore('memory safety store', createMemoryDriver);
