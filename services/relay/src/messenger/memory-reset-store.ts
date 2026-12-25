import { newUlid } from '../crypto/ulid.js';
import type { AdminRepository } from '../db/admin-repository.js';
import type { MemoryRelayStore } from '../db/repository.js';
import type { FactorFacts, Method } from './factors.js';
import type { MemoryMessengerState } from './memory-store.js';
import {
  LOSS_WINDOW_MS,
  MASTER_KEY_PATTERN,
  NOTICE_GIVE_UP_MS,
  NOTICE_RETRY_MS,
  NOTICE_WAIT_MS,
  type NoticeKind,
  RESET_PERMISSION_TTL_MS,
  type ResetPermission,
  type ResetStore,
  type RestartOutcome,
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

export interface MarkRow {
  readonly id: string;
  readonly accountId: string;
  readonly deviceId: string | null;
  readonly createdAt: number;
  /** By device. */
  readonly answers: ReadonlyMap<string, 'me' | 'not_me'>;
}

export interface NoticeRow {
  readonly id: string;
  readonly accountId: string;
  readonly happenedAt: number;
  readonly outcome: RestartOutcome | null;
  readonly dueAt: number;
  readonly attempts: number;
  readonly sentAs: NoticeKind | null;
}

/** The tables, so that a restarted relay finds its permissions, marks and emails again. */
export interface MemoryResetData {
  readonly permissions: Map<string, PermissionRow>;
  readonly marks: Map<string, MarkRow>;
  readonly notices: Map<string, NoticeRow>;
}
export const createMemoryResetData = (): MemoryResetData => ({
  permissions: new Map(),
  marks: new Map(),
  notices: new Map(),
});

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
  /** Knows the time, and the Matrix name of each account. */
  readonly state: Pick<MemoryMessengerState, 'now' | 'localparts' | 'mappings'>;
  readonly data?: MemoryResetData;
  /** What administrators did. Without it, a factor that one of them removed is not seen as lost. */
  readonly admin?: Pick<AdminRepository, 'listAdminAudit'>;
}): ResetStore {
  const { permissions, marks, notices } = data;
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
    for (const [id, row] of marks) {
      if (!relay.accounts.has(row.accountId)) marks.delete(id);
      else if (row.deviceId !== null && !relay.devices.has(row.deviceId)) {
        marks.set(id, { ...row, deviceId: null });
      }
    }
    for (const [id, row] of marks) {
      const answers = [...row.answers].filter(([deviceId]) => relay.devices.has(deviceId));
      if (answers.length !== row.answers.size) marks.set(id, { ...row, answers: new Map(answers) });
    }
    for (const [id, row] of notices) {
      if (!relay.accounts.has(row.accountId)) notices.delete(id);
    }
  };
  /** The newest permission of this person that is tied to this key. */
  const tiedPermission = (localpart: string, masterKey: string): PermissionRow | null => {
    prune();
    const [accountId] = [...state.localparts].find(([, name]) => name === localpart) ?? [];
    // Newest first. Rows of the same moment keep the order in which they were stored.
    const rows = [...permissions.values()]
      .reverse()
      .filter((row) => row.accountId === accountId && row.masterKey === masterKey)
      .sort((a, b) => b.createdAt - a.createdAt);
    return rows[0] ?? null;
  };
  const audit = ({ accountId, deviceId, method }: PermissionRow, eventType: string): void => {
    relay.audits.unshift({
      id: newUlid(),
      accountId,
      deviceId,
      eventType,
      ipHash: null,
      metadata: { method },
      createdAt: new Date(state.now()).toISOString(),
    });
  };
  const newestMark = (accountId: string): MarkRow | null =>
    [...marks.values()]
      .reverse()
      .filter((mark) => mark.accountId === accountId)
      .sort((a, b) => b.createdAt - a.createdAt)[0] ?? null;
  const approvedDevice = (accountId: string, deviceId: string) => {
    const device = relay.devices.get(deviceId);
    return device?.accountId === accountId && device.approvalStatus === 'approved' ? device : null;
  };
  const isAsked = (mark: MarkRow, device: { id: string; approvedAt: string | null }): boolean =>
    device.approvedAt !== null && ms(device.approvedAt) < mark.createdAt;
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

    usePermission: async ({ localpart, masterKey }) => {
      const row = tiedPermission(localpart, masterKey);
      const account = row ? relay.accounts.get(row.accountId) : undefined;
      const now = state.now();
      if (
        !row ||
        !account ||
        row.state !== 'granted' ||
        row.expiresAt <= now ||
        account.suspendedAt !== null ||
        account.deletionScheduledFor !== null ||
        approvedDevice(row.accountId, row.deviceId) === null
      ) {
        return false;
      }
      permissions.set(row.id, { ...row, state: 'used' });
      audit(row, 'messenger.restarted');
      marks.set(row.id, {
        id: row.id,
        accountId: row.accountId,
        deviceId: row.deviceId,
        createdAt: now,
        answers: new Map(),
      });
      notices.set(row.id, {
        id: row.id,
        accountId: row.accountId,
        happenedAt: now,
        outcome: null,
        dueAt: now + NOTICE_WAIT_MS,
        attempts: 0,
        sentAs: null,
      });
      return true;
    },

    reportOutcome: async ({ localpart, masterKey, outcome }) => {
      const row = tiedPermission(localpart, masterKey);
      if (!row) return false;
      const now = state.now();
      const notice = notices.get(row.id);
      const isUnsent = notice !== undefined && notice.sentAs === null;
      if (outcome === 'replaced' && row.state === 'used') {
        permissions.set(row.id, { ...row, state: 'replaced' });
        if (isUnsent) notices.set(row.id, { ...notice, outcome, dueAt: now });
      } else if (outcome === 'refused' && (row.state === 'granted' || row.state === 'used')) {
        permissions.set(row.id, { ...row, state: 'voided' });
        marks.delete(row.id);
        audit(row, 'messenger.restart_refused');
        if (isUnsent) notices.set(row.id, { ...notice, outcome, dueAt: now });
        if (notice === undefined) {
          notices.set(row.id, {
            id: row.id,
            accountId: row.accountId,
            happenedAt: now,
            outcome,
            dueAt: now,
            attempts: 0,
            sentAs: null,
          });
        }
      }
      return true;
    },

    readMark: async (accountId, deviceId) => {
      prune();
      const mark = newestMark(accountId);
      const device = approvedDevice(accountId, deviceId);
      if (!mark || !device) return null;
      return {
        markId: mark.id,
        at: new Date(mark.createdAt).toISOString(),
        deviceId: mark.deviceId,
        byThisDevice: mark.deviceId === deviceId,
        approvedBefore: isAsked(mark, device),
        answer: mark.answers.get(deviceId) ?? null,
      };
    },

    answerMark: async (accountId, { deviceId, markId, answer }) => {
      prune();
      const mark = newestMark(accountId);
      const device = approvedDevice(accountId, deviceId);
      if (!mark || !device || mark.id !== markId) return false;
      if (!isAsked(mark, device) || mark.deviceId === deviceId) return false;
      marks.set(mark.id, { ...mark, answers: new Map([...mark.answers, [deviceId, answer]]) });
      return true;
    },

    listDevices: async (accountId) =>
      [...state.mappings]
        .filter(([, mapping]) => mapping.accountId === accountId)
        .flatMap(([deviceId, { device }]) => {
          const known = approvedDevice(accountId, deviceId);
          if (!known) return [];
          const { label, lastSeenAt, approvedAt, createdAt } = known;
          const { matrixDeviceId } = device;
          return [{ deviceId, label, matrixDeviceId, lastSeenAt, approvedAt, createdAt }];
        })
        .sort((a, b) =>
          a.createdAt === b.createdAt
            ? a.deviceId < b.deviceId
              ? -1
              : 1
            : a.createdAt < b.createdAt
              ? -1
              : 1,
        )
        .map(({ createdAt: _createdAt, ...device }) => device),

    claimNotices: async (limit) => {
      prune();
      const now = state.now();
      const due = [...notices.values()]
        .filter(
          (n) => n.sentAs === null && n.dueAt <= now && n.happenedAt > now - NOTICE_GIVE_UP_MS,
        )
        .sort((a, b) => a.dueAt - b.dueAt || (a.id < b.id ? -1 : 1))
        .slice(0, Math.max(limit, 0));
      return due
        .map((notice) => {
          const pause = Math.min(
            NOTICE_RETRY_MS[0] * 2 ** Math.min(notice.attempts, 10),
            NOTICE_RETRY_MS[1],
          );
          const claimed = { ...notice, attempts: notice.attempts + 1, dueAt: now + pause };
          notices.set(notice.id, claimed);
          return {
            id: claimed.id,
            to: relay.accounts.get(claimed.accountId)?.email ?? '',
            kind: claimed.outcome ?? ('unknown' as const),
            at: new Date(claimed.happenedAt).toISOString(),
            attempts: claimed.attempts,
          };
        })
        .sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.id < b.id ? -1 : 1));
    },

    finishNotice: async (id, kind) => {
      const notice = notices.get(id);
      if (notice && notice.sentAs === null) notices.set(id, { ...notice, sentAs: kind });
    },
  };
}
