import type { MemoryRelayStore } from '../db/repository.js';
import type { MatrixDevice, MessengerStore, PendingRevocation } from './store.js';

interface Mapping {
  readonly accountId: string;
  readonly device: MatrixDevice;
}
interface QueuedRevocation {
  readonly id: number;
  readonly device: MatrixDevice;
  readonly version: number;
  readonly attempts: number;
  readonly nextAttemptAt: number;
}

const isSame = (a: MatrixDevice, b: MatrixDevice): boolean =>
  a.localpart === b.localpart && a.matrixDeviceId === b.matrixDeviceId;

/** What the memory messenger store and the memory safety store share, like tables in a database. */
export interface MemoryMessengerState {
  readonly now: () => number;
  /** Matrix name of each account. */
  readonly localparts: Map<string, string>;
  /** Session of each DayFlow device. Remove one only with `unmap`. */
  readonly mappings: ReadonlyMap<string, Mapping>;
  readonly queue: Map<number, QueuedRevocation>;
  map(deviceId: string, mapping: Mapping): void;
  /** Remove a mapping and queue its revocation, as the trigger does in Postgres. */
  unmap(deviceId: string): void;
  enqueue(device: MatrixDevice): void;
  /** `unmap` for all devices of an account. Returns how many there were. */
  endAccountSessions(accountId: string): number;
}

export function createMemoryMessengerState(now: () => number = Date.now): MemoryMessengerState {
  const mappings = new Map<string, Mapping>();
  const queue = new Map<number, QueuedRevocation>();
  let lastId = 0;

  const enqueue = (device: MatrixDevice): void => {
    const known = [...queue.values()].find((r) => isSame(r.device, device));
    if (known) {
      queue.set(known.id, { ...known, version: known.version + 1, nextAttemptAt: now() });
      return;
    }
    lastId += 1;
    queue.set(lastId, { id: lastId, device, version: 1, attempts: 0, nextAttemptAt: now() });
  };
  const unmap = (deviceId: string): void => {
    const found = mappings.get(deviceId);
    if (!found) return;
    mappings.delete(deviceId);
    enqueue(found.device);
  };

  return {
    now,
    localparts: new Map(),
    mappings,
    queue,
    map: (deviceId, mapping) => {
      mappings.set(deviceId, mapping);
    },
    unmap,
    enqueue,
    endAccountSessions: (accountId) => {
      const ending = [...mappings].filter(([, m]) => m.accountId === accountId);
      for (const [deviceId] of ending) unmap(deviceId);
      return ending.length;
    },
  };
}

/**
 * For tests and local runs without a database. It has no triggers, so callers must use
 * `endSessions`. Without `relay` it accepts every account and device; the service checks both too.
 * Pass `state` to share it with a memory safety store; its clock then counts, not `now`.
 */
export function createMemoryMessengerStore({
  relay,
  now: ownNow = Date.now,
  state = createMemoryMessengerState(ownNow),
}: {
  readonly relay?: MemoryRelayStore;
  readonly now?: () => number;
  readonly state?: MemoryMessengerState;
} = {}): MessengerStore {
  const { now, localparts, mappings, queue, enqueue, unmap } = state;

  const isUsable = (accountId: string, deviceId: string): boolean => {
    if (!relay) return true;
    const account = relay.accounts.get(accountId);
    const device = relay.devices.get(deviceId);
    return (
      account !== undefined &&
      account.suspendedAt === null &&
      account.deletionScheduledFor === null &&
      device?.accountId === accountId &&
      device.approvalStatus === 'approved'
    );
  };
  const isSignedIn = (accountId: string, deviceId: string, familyId: string): boolean => {
    if (!relay) return true;
    const family = [...relay.refreshSessions.values()].filter(
      (s) => s.accountId === accountId && s.deviceId === deviceId && s.familyId === familyId,
    );
    return (
      family.every((s) => s.revokedAt === null) &&
      family.some((s) => Date.parse(s.expiresAt) > now())
    );
  };
  const mappingOf = (accountId: string, deviceId: string): MatrixDevice | null => {
    const found = mappings.get(deviceId);
    return found?.accountId === accountId ? found.device : null;
  };

  const queuedAs = (id: string, version: string): QueuedRevocation | null => {
    const row = queue.get(Number(id));
    return row && String(row.version) === version ? row : null;
  };

  return {
    openDevice: async (accountId, deviceId, familyId, candidate, resumeDeviceId) => {
      if (!isUsable(accountId, deviceId) || !isSignedIn(accountId, deviceId, familyId)) {
        return { kind: 'ineligible' };
      }
      if (resumeDeviceId !== null) {
        const current = mappingOf(accountId, deviceId);
        return current?.matrixDeviceId === resumeDeviceId
          ? { kind: 'opened', device: current }
          : { kind: 'resume_mismatch' };
      }
      const localpart = localparts.get(accountId) ?? candidate.localpart;
      localparts.set(accountId, localpart);
      unmap(deviceId);
      const device = { localpart, matrixDeviceId: candidate.matrixDeviceId };
      state.map(deviceId, { accountId, device });
      return { kind: 'opened', device };
    },
    isSignedIn: async (accountId, deviceId, familyId) => isSignedIn(accountId, deviceId, familyId),
    isCurrent: async (accountId, deviceId, device) => {
      const current = mappingOf(accountId, deviceId);
      return current !== null && isSame(current, device) && isUsable(accountId, deviceId);
    },
    endSessions: async (accountId, deviceId) => {
      if (deviceId === undefined) state.endAccountSessions(accountId);
      else if (mappings.get(deviceId)?.accountId === accountId) unmap(deviceId);
    },
    endExpired: async (limit) => {
      if (!relay) return 0;
      const sessions = [...relay.refreshSessions.values()];
      const expired = [...mappings.keys()]
        .filter(
          (deviceId) =>
            !sessions.some(
              (s) =>
                s.deviceId === deviceId && s.revokedAt === null && Date.parse(s.expiresAt) > now(),
            ),
        )
        .slice(0, limit);
      for (const deviceId of expired) unmap(deviceId);
      return expired.length;
    },
    enqueueRevocation: async (device) => enqueue(device),
    claimDue: async (limit, leaseMs) => {
      const at = now();
      const due = [...queue.values()]
        .filter((r) => r.nextAttemptAt <= at)
        .sort((a, b) => a.nextAttemptAt - b.nextAttemptAt || a.id - b.id)
        .slice(0, limit);
      return due.map((row): PendingRevocation => {
        const attempts = row.attempts + 1;
        queue.set(row.id, { ...row, attempts, nextAttemptAt: at + leaseMs });
        const { localpart, matrixDeviceId } = row.device;
        return {
          id: String(row.id),
          localpart,
          matrixDeviceId,
          version: String(row.version),
          attempts,
        };
      });
    },
    complete: async (id, version) => {
      const row = queuedAs(id, version);
      if (row) queue.delete(row.id);
    },
    reschedule: async (id, version, delayMs) => {
      const row = queuedAs(id, version);
      if (row) queue.set(row.id, { ...row, nextAttemptAt: now() + delayMs });
    },
  };
}
