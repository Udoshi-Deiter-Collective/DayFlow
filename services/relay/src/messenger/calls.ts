/**
 * Who may be in a call. The rule is the rule for writing into the room, asked when somebody wants in
 * and again for as long as the call goes on. Every doubt is a no.
 */

import { localpartOf, matrixUserId } from './identifiers.js';
import type { LiveKit } from './livekit.js';
import type { CallRoom, MatrixCalls } from './matrix-client.js';
import type { RuleTable } from './pair-rules.js';
import { decide } from './policy.js';
import type { SafetyStore } from './safety-store.js';
import type { MessengerStore } from './store.js';

/** People in one call. LiveKit's `room.max_participants` enforces it too. */
export const CALL_LIMIT = 12;
/** How long somebody stays while nothing can be asked, for example during a restart of Synapse. */
export const UNCONFIRMED_GRACE_MS = 10_000;
const SWEEP_MS = 2000;

/** Of the DayFlow sign-in that asked for the token. */
export interface Caller {
  readonly accountId: string;
  readonly deviceId: string;
  readonly familyId: string;
}

export type JoinResult =
  | { readonly kind: 'joined'; readonly token: string; readonly identity: string }
  | { readonly kind: 'refused' }
  | { readonly kind: 'full' }
  | { readonly kind: 'unavailable' };

export interface Calls {
  join(caller: Caller, roomId: string, matrixDeviceId: string): Promise<JoinResult>;
  /** How many are in the call of this room. Null: nothing to tell this person. */
  count(accountId: string, roomId: string): Promise<number | 'unavailable' | null>;
  /** Removes everybody who may not stay. */
  sweep(): Promise<void>;
  start(): void;
  stop(): Promise<void>;
}

export interface CallsDeps {
  readonly serverName: string;
  readonly isOnFor: (accountId: string) => boolean;
  readonly store: Pick<MessengerStore, 'isCurrent' | 'isSignedIn'>;
  readonly safety: Pick<SafetyStore, 'localpartOf' | 'policyFacts'>;
  readonly matrix: MatrixCalls;
  readonly livekit: LiveKit;
  readonly rules: RuleTable;
  readonly now: () => number;
  readonly log: { warn(details: object, message: string): void };
}

/** One device of one person, as LiveKit and the other people know it. */
export const identityOf = (userId: string, matrixDeviceId: string): string =>
  `${userId}|${matrixDeviceId}`;

/** Throws when it cannot tell. */
export async function mayBeInCall(
  { matrix, safety, rules, serverName }: CallsDeps,
  userId: string,
  roomId: string,
): Promise<CallRoom | null> {
  const answer = await matrix.callPeople(userId, roomId);
  if (!answer.ok) throw Object.assign(new Error('No answer'), { code: 'SYNAPSE' });
  const room = answer.value;
  if (room === null) return null;
  const user = localpartOf(userId, serverName);
  const members = room.members.flatMap(({ userId: id, membership }) => {
    const localpart = localpartOf(id, serverName);
    return localpart === null ? [] : [{ localpart, membership }];
  });
  if (user === null || members.length !== room.members.length) return null;
  const names = [...new Set([user, ...members.map((m) => m.localpart)])];
  const facts = await safety.policyFacts(names);
  const accounted = new Set([...facts.people.map((p) => p.localpart), ...facts.deleted]);
  if (!names.every((name) => accounted.has(name))) return null;
  const may = decide({ action: 'send', user, roomKind: room.kind, members }, facts, rules);
  return may ? room : null;
}

export function createCalls(deps: CallsDeps): Calls {
  const { serverName, store, safety, livekit, now, log, isOnFor } = deps;
  /** Whom a token was given to. Lost at a restart, and then those people have to join again. */
  const admitted = new Map<string, Caller & { readonly matrixDeviceId: string }>();
  const doubtedSince = new Map<string, number>();
  let timer: ReturnType<typeof setInterval> | null = null;
  let running: Promise<void> | null = null;

  const warn = (error: unknown): void => {
    const { code, name } = error as { code?: unknown; name?: unknown };
    log.warn({ error: String(code ?? name) }, 'A call could not be checked');
  };

  /** Throws when it cannot tell. */
  const mayStay = async (room: string, identity: string): Promise<boolean> => {
    const caller = admitted.get(identity);
    const [userId, matrixDeviceId] = identity.split('|');
    if (caller === undefined || userId === undefined || matrixDeviceId === undefined) return false;
    const { accountId, deviceId, familyId } = caller;
    const localpart = localpartOf(userId, serverName);
    if (localpart === null || !isOnFor(accountId)) return false;
    const device = { localpart, matrixDeviceId };
    if (!(await store.isSignedIn(accountId, deviceId, familyId))) return false;
    if (!(await store.isCurrent(accountId, deviceId, device))) return false;
    return (await mayBeInCall(deps, userId, room)) !== null;
  };

  const check = async (room: string, identity: string): Promise<void> => {
    const key = `${room} ${identity}`;
    let stays: boolean;
    try {
      stays = await mayStay(room, identity);
      doubtedSince.delete(key);
    } catch (error) {
      warn(error);
      const since = doubtedSince.get(key) ?? now();
      doubtedSince.set(key, since);
      stays = now() - since < UNCONFIRMED_GRACE_MS;
    }
    if (!stays) await livekit.remove(room, identity).catch(warn);
  };

  const sweepOnce = async (): Promise<void> => {
    try {
      for (const room of await livekit.rooms()) {
        const present = await livekit.participants(room);
        await Promise.all(present.map((identity) => check(room, identity)));
      }
    } catch (error) {
      warn(error);
    }
  };
  /** One at a time. A call during a sweep waits and then looks again. */
  const sweep = async (): Promise<void> => {
    while (running !== null) await running;
    running = sweepOnce().finally(() => {
      running = null;
    });
    await running;
  };

  return {
    sweep,
    start: () => {
      timer ??= setInterval(() => {
        if (running === null) void sweep();
      }, SWEEP_MS);
      timer.unref();
    },
    stop: async () => {
      if (timer !== null) clearInterval(timer);
      timer = null;
      await running;
    },
    join: async (caller, roomId, matrixDeviceId) => {
      const { accountId, deviceId, familyId } = caller;
      try {
        const localpart = isOnFor(accountId) ? await safety.localpartOf(accountId) : null;
        if (localpart === null) return { kind: 'refused' };
        const device = { localpart, matrixDeviceId };
        if (!(await store.isSignedIn(accountId, deviceId, familyId))) return { kind: 'refused' };
        if (!(await store.isCurrent(accountId, deviceId, device))) return { kind: 'refused' };
        const userId = matrixUserId(localpart, serverName);
        if ((await mayBeInCall(deps, userId, roomId)) === null) return { kind: 'refused' };
        const identity = identityOf(userId, matrixDeviceId);
        const present = await livekit.participants(roomId);
        if (!present.includes(identity) && present.length >= CALL_LIMIT) return { kind: 'full' };
        admitted.set(identity, { ...caller, matrixDeviceId });
        return { kind: 'joined', identity, token: await livekit.joinToken(roomId, identity) };
      } catch (error) {
        warn(error);
        return { kind: 'unavailable' };
      }
    },
    count: async (accountId, roomId) => {
      try {
        const localpart = isOnFor(accountId) ? await safety.localpartOf(accountId) : null;
        if (localpart === null) return null;
        const userId = matrixUserId(localpart, serverName);
        if ((await mayBeInCall(deps, userId, roomId)) === null) return null;
        return (await livekit.participants(roomId)).length;
      } catch (error) {
        warn(error);
        return 'unavailable';
      }
    },
  };
}
