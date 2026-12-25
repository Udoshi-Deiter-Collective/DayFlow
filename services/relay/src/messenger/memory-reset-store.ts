import { newUlid } from '../crypto/ulid.js';
import type { AdminRepository } from '../db/admin-repository.js';
import type { MemoryRelayStore } from '../db/repository.js';
import type { FactorFacts, Method } from './factors.js';
import type { MemoryMessengerState } from './memory-store.js';
import {
  LOSS_WINDOW_MS,
  type LostFactor,
  MASTER_KEY_PATTERN,
  NOTICE_GIVE_UP_MS,
  NOTICE_RETRY_MS,
  NOTICE_WAIT_MS,
  type NoticeKind,
  RESET_PERMISSION_TTL_MS,
  type ResetPermission,
  type ResetStore,
  type RestartOutcome,
  type WaitView,
} from './reset-store.js';
import {
  ANNOUNCING_MS,
  earliestAt,
  STARTS_MAX,
  STARTS_WINDOW_MS,
  USABLE_MS,
  usableUntilOf,
  WAIT_MS,
  type WaitEnd,
  waitState,
} from './reset-wait.js';

export interface PermissionRow {
  readonly id: string;
  readonly accountId: string;
  readonly deviceId: string;
  readonly method: Method;
  readonly state: 'granted' | 'used' | 'replaced' | 'voided';
  readonly masterKey: string | null;
  readonly createdAt: number;
  readonly expiresAt: number;
  /** The wait it rests on. */
  readonly waitId: string | null;
  readonly scope: 'any' | 'first_setup_only';
  /** When Synapse was told yes. */
  readonly usedAt: number | null;
}

export interface WaitRow {
  readonly id: string;
  readonly accountId: string;
  readonly deviceId: string | null;
  readonly method: 'totp' | 'email';
  readonly lost: readonly LostFactor[];
  readonly step: 1 | 2;
  readonly steps: 1 | 2;
  readonly previousId: string | null;
  /** How many of the 3 starts in 30 days it takes. */
  readonly weight: number;
  /** announcing: the email is on its way. failed: the email went out and no wait began. */
  readonly state: 'announcing' | 'waiting' | 'over' | 'failed';
  readonly reason: WaitEnd | null;
  readonly tokenHash: string;
  readonly createdAt: number;
  readonly countedAt: number | null;
  readonly startedAt: number | null;
  readonly endsAt: number | null;
  readonly usableUntil: number | null;
  readonly shownAt: number | null;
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
  readonly waits: Map<string, WaitRow>;
  /** By device: the account whose claimed first setup was refused there. */
  readonly firstSetupRefusals: Map<string, string>;
}
export const createMemoryResetData = (): MemoryResetData => ({
  permissions: new Map(),
  marks: new Map(),
  notices: new Map(),
  waits: new Map(),
  firstSetupRefusals: new Map(),
});

/** Events of the account that add, remove or replace a factor. */
const FACTOR_EVENTS = ['passkey.added', 'passkey.removed', 'totp.disabled', 'totp.replaced'];
const FACTOR_ADMIN_ACTIONS = ['user.totp_reset', 'user.force_verified'];
const STOPPING_ADMIN_ACTIONS = ['user.suspended', 'user.deletion_schedule'];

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
  const { permissions, marks, notices, waits, firstSetupRefusals } = data;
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
    for (const [id, row] of waits) {
      if (!relay.accounts.has(row.accountId)) waits.delete(id);
      else if (row.deviceId !== null && !relay.devices.has(row.deviceId)) {
        waits.set(id, { ...row, deviceId: null });
      }
    }
    for (const [id, row] of permissions) {
      if (row.waitId !== null && !waits.has(row.waitId)) permissions.delete(id);
    }
    for (const [deviceId, accountId] of firstSetupRefusals) {
      if (!relay.accounts.has(accountId) || !relay.devices.has(deviceId)) {
        firstSetupRefusals.delete(deviceId);
      }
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

  const note = (
    accountId: string,
    deviceId: string | null,
    eventType: string,
    metadata: Record<string, unknown>,
  ): void => {
    relay.audits.unshift({
      id: newUlid(),
      accountId,
      deviceId,
      eventType,
      ipHash: null,
      metadata,
      createdAt: new Date(state.now()).toISOString(),
    });
  };
  const adminEvents = async () => (await admin?.listAdminAudit({ limit: 500 }))?.items ?? [];
  /** The last time a passkey, authenticator or address was added, removed or replaced. */
  const lastFactorChange = async (accountId: string): Promise<number | null> => {
    const account = relay.accounts.get(accountId);
    const totp = relay.totpFactors.get(accountId);
    const times = [
      ...[...relay.passkeys.values()]
        .filter((pk) => pk.accountId === accountId)
        .map((pk) => ms(pk.createdAt)),
      ...(totp?.verifiedAt ? [ms(totp.verifiedAt)] : []),
      ...(account?.emailVerifiedAt ? [ms(account.emailVerifiedAt)] : []),
      ...relay.audits
        .filter((e) => e.accountId === accountId && FACTOR_EVENTS.includes(e.eventType))
        .map((e) => ms(e.createdAt)),
      ...(await adminEvents())
        .filter(
          ({ action, targetId, details }) =>
            (FACTOR_ADMIN_ACTIONS.includes(action) && targetId === accountId) ||
            (action === 'user.passkey_removed' && details['accountId'] === accountId),
        )
        .map((e) => ms(e.createdAt)),
    ];
    return times.length === 0 ? null : Math.max(...times);
  };
  const mayActNow = (accountId: string): boolean => {
    const account = relay.accounts.get(accountId);
    return (
      account !== undefined && account.suspendedAt === null && account.deletionScheduledFor === null
    );
  };
  /** Not suspended and not due for deletion, now and at every moment since then. */
  const wasAllowedSince = async (accountId: string, since: number): Promise<boolean> =>
    mayActNow(accountId) &&
    !relay.audits.some(
      (e) =>
        e.accountId === accountId &&
        e.eventType === 'account.deletion_requested' &&
        ms(e.createdAt) >= since,
    ) &&
    !(await adminEvents()).some(
      ({ action, targetId, createdAt }) =>
        STOPPING_ADMIN_ACTIONS.includes(action) && targetId === accountId && ms(createdAt) >= since,
    );
  const deviceMayAct = (accountId: string, deviceId: string): boolean =>
    mayActNow(accountId) && approvedDevice(accountId, deviceId) !== null;
  /** Whether a permission of this wait reached Synapse without a certain refusal, and when first. */
  const usesOf = (waitId: string): readonly number[] =>
    [...permissions.values()]
      .filter((p) => p.waitId === waitId && (p.state === 'used' || p.state === 'replaced'))
      .flatMap((p) => (p.usedAt === null ? [] : [p.usedAt]));
  const firstUsedAt = (waitId: string): number | null => {
    const uses = usesOf(waitId);
    return uses.length === 0 ? null : Math.min(...uses);
  };
  /** Ends a wait that runs, with its entry in the security log, and what rests on it. */
  const endWait = (row: WaitRow, reason: WaitEnd, byDevice: string | null): void => {
    waits.set(row.id, { ...row, state: 'over', reason });
    for (const [id, permission] of permissions) {
      if (permission.waitId === row.id && permission.state === 'granted') {
        permissions.set(id, { ...permission, state: 'voided' });
      }
    }
    if (reason === 'stopped') {
      note(row.accountId, byDevice, 'messenger.wait_stopped', {
        by: byDevice === null ? 'link' : 'device',
      });
    } else {
      note(row.accountId, null, 'messenger.wait_ended', { reason });
    }
  };
  const runningWait = (accountId: string): WaitRow | null =>
    [...waits.values()].find((w) => w.accountId === accountId && w.state === 'waiting') ?? null;
  /** A wait that runs, as the pure rule reads it. */
  const stored = (row: WaitRow) => ({
    createdAt: row.createdAt,
    endsAt: row.endsAt ?? 0,
    usableUntil: row.usableUntil ?? 0,
    reason: row.reason,
    firstUsedAt: firstUsedAt(row.id),
  });
  /** Brings the waits of an account up to date, as messenger_settle_reset_waits does. */
  const settle = async (accountId: string): Promise<void> => {
    prune();
    const now = state.now();
    for (const [id, row] of waits) {
      if (
        row.accountId === accountId &&
        row.state === 'announcing' &&
        row.createdAt <= now - ANNOUNCING_MS
      ) {
        waits.delete(id);
      }
    }
    const row = runningWait(accountId);
    if (!row) return;
    const found = waitState(stored(row), {
      now,
      lastFactorChangeAt: await lastFactorChange(accountId),
      accountAllowed: await wasAllowedSince(accountId, row.createdAt),
    });
    if (found.kind === 'over') endWait(row, found.reason, null);
  };
  const viewOfWait = (row: WaitRow, deviceId: string): WaitView => {
    const endsAt = row.endsAt ?? 0;
    return {
      id: row.id,
      state: row.state === 'over' ? 'over' : state.now() >= endsAt ? 'ready' : 'waiting',
      method: row.method,
      lost: row.lost,
      step: { at: row.step, of: row.steps },
      startedAt: row.startedAt ?? 0,
      endsAt,
      usableUntil: usableUntilOf(stored(row)),
      earliestAt: earliestAt(endsAt, { at: row.step, of: row.steps }),
      startedHere: row.deviceId !== null && row.deviceId === deviceId,
      used: usesOf(row.id).length > 0,
      reason: row.reason,
    };
  };
  /** Newest first. Rows of the same moment keep the order in which they were stored. */
  const newestFirst = <Row extends { readonly createdAt: number }>(rows: readonly Row[]): Row[] =>
    [...rows].reverse().sort((a, b) => b.createdAt - a.createdAt);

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

    grantPermission: async (accountId, { id, deviceId, method, way = { way: 'now' } }) => {
      await settle(accountId);
      if (!deviceMayAct(accountId, deviceId)) return null;
      const now = state.now();
      if (way.way === 'after_wait') {
        const wait = waits.get(way.waitId);
        if (
          wait?.accountId !== accountId ||
          wait.state !== 'waiting' ||
          now < (wait.endsAt ?? 0) ||
          wait.method !== method
        ) {
          return null;
        }
      } else if (way.way === 'now') {
        if (method === 'email') return null;
        const running = runningWait(accountId);
        if (running) endWait(running, 'stronger_used', null);
      }
      for (const [key, row] of permissions) {
        if (row.accountId === accountId && row.state === 'granted') {
          permissions.set(key, { ...row, state: 'voided' });
        }
      }
      const row: PermissionRow = {
        id,
        accountId,
        deviceId,
        method,
        state: 'granted',
        masterKey: null,
        createdAt: now,
        expiresAt: now + RESET_PERMISSION_TTL_MS,
        waitId: way.way === 'after_wait' ? way.waitId : null,
        scope: way.way === 'first_setup' ? 'first_setup_only' : 'any',
        usedAt: null,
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

    usePermission: async ({ localpart, masterKey, recoverySetup = 'unknown' }) => {
      const row = tiedPermission(localpart, masterKey);
      const now = state.now();
      if (
        !row ||
        row.state !== 'granted' ||
        row.expiresAt <= now ||
        !deviceMayAct(row.accountId, row.deviceId)
      ) {
        return false;
      }
      if (row.scope === 'first_setup_only' && recoverySetup !== 'never') {
        // A certain refusal: nothing reached Synapse's keys. The device learns that it was no outage.
        permissions.set(row.id, { ...row, state: 'voided' });
        audit(row, 'messenger.restart_refused');
        if (!notices.has(row.id)) {
          notices.set(row.id, {
            id: row.id,
            accountId: row.accountId,
            happenedAt: now,
            outcome: 'refused',
            dueAt: now,
            attempts: 0,
            sentAs: null,
          });
        }
        firstSetupRefusals.set(row.deviceId, row.accountId);
        return false;
      }
      if (row.waitId !== null) {
        await settle(row.accountId);
        const wait = waits.get(row.waitId);
        if (wait?.state !== 'waiting' || now < (wait.endsAt ?? 0)) return false;
      }
      permissions.set(row.id, { ...row, state: 'used', usedAt: now });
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
        for (const [deviceId, accountId] of firstSetupRefusals) {
          if (accountId === row.accountId) firstSetupRefusals.delete(deviceId);
        }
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

    readWaits: async (accountId, deviceId) => {
      await settle(accountId);
      const now = state.now();
      const mine = [...waits.values()].filter((w) => w.accountId === accountId);
      const rank = (w: WaitRow): number =>
        w.state === 'announcing' ? 2 : w.state === 'waiting' ? 1 : 0;
      const [newest] = newestFirst(mine.filter((w) => w.state !== 'failed')).sort(
        (a, b) => rank(b) - rank(a),
      );
      const isShownOver = (w: WaitRow): boolean =>
        w.deviceId === deviceId &&
        w.shownAt === null &&
        ![...permissions.values()].some(
          (p) =>
            p.accountId === accountId &&
            p.state === 'replaced' &&
            p.usedAt !== null &&
            p.usedAt >= w.createdAt,
        );
      const told = (): WaitView | { readonly state: 'starting' } | null => {
        if (!newest || approvedDevice(accountId, deviceId) === null) return null;
        if (newest.state === 'announcing') return { state: 'starting' };
        if (newest.state === 'waiting') return viewOfWait(newest, deviceId);
        return isShownOver(newest) ? viewOfWait(newest, deviceId) : null;
      };
      return {
        now,
        starts: mine
          .filter((w) => w.weight > 0 && w.countedAt !== null)
          .flatMap((w) => (w.countedAt === null ? [] : [{ at: w.countedAt, weight: w.weight }]))
          .filter((start) => start.at > now - STARTS_WINDOW_MS)
          .sort((a, b) => a.at - b.at),
        wait: told(),
        firstSetupRefused: firstSetupRefusals.get(deviceId) === accountId,
      };
    },

    createWait: async (accountId, wait) => {
      await settle(accountId);
      if (!deviceMayAct(accountId, wait.deviceId)) return 'refused';
      const mine = [...waits.values()].filter((w) => w.accountId === accountId);
      if (mine.some((w) => w.state === 'announcing')) return 'exists';
      const now = state.now();
      const running = runningWait(accountId);
      const isSecond = wait.previousId !== null;
      if (!isSecond && running) return 'exists';
      if (isSecond) {
        if (!running) return 'refused';
        const canFollow =
          running.id === wait.previousId &&
          now >= (running.endsAt ?? 0) &&
          running.step === 1 &&
          wait.steps === 2;
        if (!canFollow) return 'exists';
      }
      // The first of two steps has kept the second start free.
      const weight = isSecond ? (running?.steps === 2 ? 0 : 1) : wait.steps;
      const taken = mine
        .filter((w) => w.countedAt !== null && w.countedAt > now - STARTS_WINDOW_MS)
        .reduce((sum, w) => sum + w.weight, 0);
      if (taken + weight > STARTS_MAX) return 'limit';
      if ([...waits.values()].some((w) => w.tokenHash === wait.tokenHash)) {
        throw new Error('The token is in use');
      }
      waits.set(wait.id, {
        id: wait.id,
        accountId,
        deviceId: wait.deviceId,
        method: wait.method,
        lost: [...wait.lost],
        step: isSecond ? 2 : 1,
        steps: wait.steps,
        previousId: wait.previousId,
        weight,
        state: 'announcing',
        reason: null,
        tokenHash: wait.tokenHash,
        createdAt: now,
        countedAt: null,
        startedAt: null,
        endsAt: null,
        usableUntil: null,
        shownAt: null,
      });
      return 'created';
    },

    beginWait: async (accountId, waitId) => {
      await settle(accountId);
      const row = waits.get(waitId);
      if (row?.accountId !== accountId || row.state !== 'announcing') return 'gone';
      const now = state.now();
      const previous = row.previousId === null ? null : waits.get(row.previousId);
      const changedAt = await lastFactorChange(accountId);
      const isRefused =
        row.deviceId === null ||
        !deviceMayAct(accountId, row.deviceId) ||
        !(await wasAllowedSince(accountId, row.createdAt)) ||
        (changedAt !== null && changedAt >= row.createdAt) ||
        (row.previousId !== null &&
          !(previous?.state === 'waiting' && now >= (previous.endsAt ?? 0))) ||
        (row.previousId === null && runningWait(accountId) !== null);
      if (isRefused) {
        // The email is out, so this start counts.
        waits.set(waitId, { ...row, state: 'failed', countedAt: now });
        return 'refused';
      }
      if (previous) endWait(previous, 'continued', null);
      waits.set(waitId, {
        ...row,
        state: 'waiting',
        countedAt: now,
        startedAt: now,
        endsAt: now + WAIT_MS,
        usableUntil: now + WAIT_MS + USABLE_MS,
      });
      note(accountId, row.deviceId, 'messenger.wait_started', {
        method: row.method,
        step: row.step,
        of: row.steps,
      });
      if (row.deviceId !== null) firstSetupRefusals.delete(row.deviceId);
      return 'begun';
    },

    dropWait: async (accountId, waitId) => {
      const row = waits.get(waitId);
      if (row?.accountId !== accountId || row.state !== 'announcing') return false;
      waits.delete(waitId);
      return true;
    },

    stopWait: async (by) => {
      prune();
      const nothing = { stopped: false, used: false };
      const found =
        'tokenHash' in by
          ? [...waits.values()].find((w) => w.tokenHash === by.tokenHash)
          : waits.get(by.waitId);
      if (!found) return nothing;
      if (!('tokenHash' in by)) {
        if (found.accountId !== by.accountId) return nothing;
        if (approvedDevice(by.accountId, by.deviceId) === null) return nothing;
      }
      await settle(found.accountId);
      const row = waits.get(found.id);
      if (row?.state !== 'waiting') return nothing;
      const used = usesOf(row.id).length > 0;
      endWait(row, 'stopped', 'tokenHash' in by ? null : by.deviceId);
      return { stopped: true, used };
    },

    markWaitShown: async (accountId, { waitId, deviceId }) => {
      await settle(accountId);
      const row = waits.get(waitId);
      if (
        row?.accountId !== accountId ||
        row.deviceId !== deviceId ||
        row.state !== 'over' ||
        row.shownAt !== null
      ) {
        return false;
      }
      waits.set(waitId, { ...row, shownAt: state.now() });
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
