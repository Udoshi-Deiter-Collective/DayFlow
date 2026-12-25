import type { AdminRepository } from '../db/admin-repository.js';
import type { MemoryRelayStore } from '../db/repository.js';
import type { FactorFacts, Method } from './factors.js';
import type { MemoryMessengerState } from './memory-store.js';
import {
  LOSS_WINDOW_MS,
  MASTER_KEY_PATTERN,
  RESET_PERMISSION_TTL_MS,
  type ResetPermission,
  type ResetStore,
} from './reset-store.js';

export interface PermissionRow {
  readonly id: string;
  readonly accountId: string;
  readonly deviceId: string;
  readonly method: Method;
  readonly state: 'granted' | 'used' | 'replaced' | 'voided';
  readonly masterKey: string | null;
  readonly createdAt: number;
  readonly expiresAt: number;
}

/** The table, so that a restarted relay finds its permissions again. */
export interface MemoryResetData {
  readonly permissions: Map<string, PermissionRow>;
}
export const createMemoryResetData = (): MemoryResetData => ({ permissions: new Map() });

const LOSSES: Readonly<Record<string, 'passkey' | 'totp'>> = {
  'passkey.removed': 'passkey',
  'totp.disabled': 'totp',
  'totp.replaced': 'totp',
};
const ms = (at: string): number => Date.parse(at);

/**
 * For tests and local runs without a database. It reads accounts, devices, sign-ins and factors
 * from the memory relay store, as the functions of 010_messenger_identity_reset.sql read the tables.
 */
export function createMemoryResetStore({
  relay,
  state,
  data = createMemoryResetData(),
  admin,
}: {
  readonly relay: MemoryRelayStore;
  /** Knows the time. */
  readonly state: Pick<MemoryMessengerState, 'now'>;
  readonly data?: MemoryResetData;
  /** What administrators did. Without it, a factor that one of them removed is not seen as lost. */
  readonly admin?: Pick<AdminRepository, 'listAdminAudit'>;
}): ResetStore {
  const { permissions } = data;
  const view = ({ id, expiresAt }: PermissionRow): ResetPermission => ({
    permissionId: id,
    expiresAt: new Date(expiresAt).toISOString(),
  });
  /** What the foreign keys do in Postgres. */
  const prune = (): void => {
    for (const [id, row] of permissions) {
      if (!relay.accounts.has(row.accountId) || !relay.devices.has(row.deviceId)) {
        permissions.delete(id);
      }
    }
  };
  const lossesByAdmin = async (accountId: string): Promise<FactorFacts['lostFactors']> => {
    const { items } = (await admin?.listAdminAudit({ limit: 500 })) ?? { items: [] };
    return items.flatMap(({ action, targetId, details, createdAt }): FactorFacts['lostFactors'] => {
      if (action === 'user.totp_reset' && targetId === accountId) {
        return [{ method: 'totp', at: ms(createdAt) }];
      }
      return action === 'user.passkey_removed' && details['accountId'] === accountId
        ? [{ method: 'passkey', at: ms(createdAt) }]
        : [];
    });
  };

  return {
    readFacts: async (accountId, familyId) => {
      const account = relay.accounts.get(accountId);
      const starts = [...relay.refreshSessions.values()]
        .filter((s) => s.accountId === accountId && s.familyId === familyId)
        .map((s) => ms(s.createdAt));
      if (!account || starts.length === 0) return null;
      const now = state.now();
      const verifiedAt = account.emailVerifiedAt === null ? null : ms(account.emailVerifiedAt);
      const totp = relay.totpFactors.get(accountId);
      const losses = [
        ...relay.audits.flatMap((event) => {
          const method = LOSSES[event.eventType];
          return event.accountId === accountId && method !== undefined
            ? [{ method, at: ms(event.createdAt) }]
            : [];
        }),
        ...(await lossesByAdmin(accountId)),
      ];
      return {
        now,
        sessionStartedAt: Math.min(...starts),
        passkeys: [...relay.passkeys.values()]
          .filter((pk) => pk.accountId === accountId)
          .map((pk) => ({ id: pk.credentialId, createdAt: ms(pk.createdAt) })),
        totpVerifiedAt: totp?.verifiedAt ? ms(totp.verifiedAt) : null,
        emailSince:
          verifiedAt === null ? null : verifiedAt > ms(account.createdAt) + 60_000 ? verifiedAt : 0,
        lostFactors: losses.filter((lost) => lost.at > now - LOSS_WINDOW_MS),
      };
    },

    grantPermission: async (accountId, { id, deviceId, method }) => {
      prune();
      const account = relay.accounts.get(accountId);
      const device = relay.devices.get(deviceId);
      if (
        !account ||
        account.suspendedAt !== null ||
        account.deletionScheduledFor !== null ||
        device?.accountId !== accountId ||
        device.approvalStatus !== 'approved'
      ) {
        return null;
      }
      for (const [key, row] of permissions) {
        if (row.accountId === accountId && row.state === 'granted') {
          permissions.set(key, { ...row, state: 'voided' });
        }
      }
      const createdAt = state.now();
      const row: PermissionRow = {
        id,
        accountId,
        deviceId,
        method,
        state: 'granted',
        masterKey: null,
        createdAt,
        expiresAt: createdAt + RESET_PERMISSION_TTL_MS,
      };
      permissions.set(id, row);
      return view(row);
    },

    tiePermission: async (accountId, { permissionId, deviceId, masterKey }) => {
      prune();
      const row = permissions.get(permissionId);
      if (
        row?.accountId !== accountId ||
        row.deviceId !== deviceId ||
        row.state !== 'granted' ||
        row.expiresAt <= state.now() ||
        (row.masterKey !== null && row.masterKey !== masterKey)
      ) {
        return null;
      }
      // The check constraint of the table.
      if (!MASTER_KEY_PATTERN.test(masterKey)) throw new Error('not a public key');
      permissions.set(permissionId, { ...row, masterKey });
      return view(row);
    },

    voidPermission: async (accountId, permissionId) => {
      prune();
      const row = permissions.get(permissionId);
      if (row?.accountId !== accountId || row.state !== 'granted') return false;
      permissions.set(permissionId, { ...row, state: 'voided' });
      return true;
    },
  };
}
