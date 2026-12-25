import { localpartOf, matrixUserId } from './identifiers.js';
import type {
  MatrixClient,
  MatrixFailure,
  MatrixResult,
  MatrixSessionActions,
  SharedRoom,
} from './matrix-client.js';
import { isMixedPair, onlyOther, type PolicyFacts } from './policy.js';
import type { RoomJob, SafetyStore } from './safety-store.js';

/*
 * What a block, a removal or an unblock means on Synapse. The relay does it as the person who acted,
 * and the other person sees an ordinary leave: no kick and no reason (D-29).
 */

type Pair = Pick<
  RoomJob,
  'actorLocalpart' | 'otherLocalpart' | 'isBlocked' | 'isContact' | 'isUnignore'
>;

/**
 * Which rooms to leave, open invitations included. `rooms` are those that hold both people, and
 * invitations from the other one.
 */
export function roomsToLeave(
  job: Pair,
  rooms: readonly SharedRoom[],
  serverName: string,
  facts: PolicyFacts,
): readonly string[] {
  // They may have agreed to be in contact again before this ran.
  if (job.isContact && !job.isBlocked) return [];
  const me = matrixUserId(job.actorLocalpart, serverName);
  const other = matrixUserId(job.otherLocalpart, serverName);
  const deleted = new Set(facts.deleted);
  const isLiving = (userId: string): boolean => {
    const localpart = localpartOf(userId, serverName);
    return localpart === null || !deleted.has(localpart);
  };
  // Not only the rooms of two (D-62). An unblock may have come before the block was carried out, and
  // since the block nobody could bring the two together.
  const isEveryRoom =
    job.isBlocked || job.isUnignore || isMixedPair(facts, job.actorLocalpart, job.otherLocalpart);

  const isToLeave = ({ kind, membership, inviterId, members }: SharedRoom): boolean => {
    const theirs = members.find(({ userId }) => userId === other)?.membership;
    if (membership === 'invite') {
      return inviterId === other || (isEveryRoom && theirs !== undefined);
    }
    if (theirs === undefined) return false;
    // Whoever is only invited does not share a larger group yet, and is not let in.
    if (kind === 'direct' || (isEveryRoom && theirs === 'join')) return true;
    const others = members.filter(
      ({ userId }) => userId === other || (userId !== me && isLiving(userId)),
    );
    return kind === 'group' && onlyOther(others)?.userId === other;
  };
  return rooms.filter(isToLeave).map(({ roomId }) => roomId);
}

type IgnoreList = Readonly<Record<string, unknown>>;

/** The changed document, or null if it is right already. Everything else in it stays. */
function changeIgnoreList(
  document: IgnoreList,
  change: 'add' | 'remove',
  other: string,
): IgnoreList | null {
  const raw = document['ignored_users'];
  // The person's own client writes this. Synapse takes anything but an object as an empty list.
  const isObject = typeof raw === 'object' && raw !== null && !Array.isArray(raw);
  const users: IgnoreList = isObject ? (raw as IgnoreList) : {};
  if (Object.hasOwn(users, other) === (change === 'add')) return null;
  const others = Object.entries(users).filter(([userId]) => userId !== other);
  return {
    ...document,
    ignored_users: Object.fromEntries(change === 'add' ? [...others, [other, {}]] : others),
  };
}

const done: MatrixResult<null> = { ok: true, value: null };

/** Does the job on Synapse. Doing it twice does no harm. Never throws. */
export function runCleanup(
  client: Pick<MatrixClient, 'withSession'>,
  job: RoomJob,
  serverName: string,
  store: Pick<SafetyStore, 'policyFacts'>,
): Promise<MatrixResult<null>> {
  const device = { localpart: job.actorLocalpart, matrixDeviceId: job.matrixDeviceId };
  return client.withSession(device, async (actions) => {
    // Neither waits for the other. Usually leaving is all that counts. If a room cannot be left, the
    // list is what hides new messages of the blocked person.
    const [left, listed] = await Promise.all([
      leaveRooms(actions, job, serverName, store),
      updateIgnoreList(actions, job, serverName),
    ]);
    return left.ok ? listed : left;
  });
}

async function updateIgnoreList(
  actions: MatrixSessionActions,
  job: RoomJob,
  serverName: string,
): Promise<MatrixResult<null>> {
  // The block first: after an unblock and a new block, the job says both (D-51).
  const change = job.isBlocked ? 'add' : job.isUnignore ? 'remove' : null;
  if (change === null) return done;
  // One document, without compare-and-set in Matrix: if the person's own client writes between this
  // read and the write below, its change is lost.
  const list = await actions.ignoredUsers();
  if (!list.ok) return list;
  const changed = changeIgnoreList(
    list.value,
    change,
    matrixUserId(job.otherLocalpart, serverName),
  );
  return changed === null ? done : actions.setIgnoredUsers(changed);
}

async function leaveRooms(
  actions: MatrixSessionActions,
  job: RoomJob,
  serverName: string,
  store: Pick<SafetyStore, 'policyFacts'>,
): Promise<MatrixResult<null>> {
  /** Those to leave now, or a failure when it is not known who still has an account. */
  const find = async (): Promise<MatrixResult<readonly string[]>> => {
    const rooms = await actions.sharedRooms(matrixUserId(job.otherLocalpart, serverName));
    if (!rooms.ok) return rooms;
    const members = rooms.value
      .flatMap((room) => room.members)
      .map(({ userId }) => localpartOf(userId, serverName))
      .filter((name) => name !== null);
    const names = [...new Set([job.actorLocalpart, job.otherLocalpart, ...members])];
    try {
      const facts = await store.policyFacts(names);
      return { ok: true, value: roomsToLeave(job, rooms.value, serverName, facts) };
    } catch {
      return { ok: false, reason: 'unavailable', status: null, errcode: null, retryAfterMs: null };
    }
  };
  const found = await find();
  return found.ok ? leaveAll(actions, found.value, find) : found;
}

/** Tries every room, so that one in trouble does not hold up the others. */
async function leaveAll(
  actions: MatrixSessionActions,
  roomIds: readonly string[],
  stillToLeave: () => Promise<MatrixResult<readonly string[]>>,
): Promise<MatrixResult<null>> {
  const refused = new Map<string, MatrixFailure>();
  let failure: MatrixFailure | null = null;
  for (const roomId of roomIds) {
    const result = await actions.leave(roomId);
    if (result.ok) continue;
    if (result.status === 403 || result.status === 404) refused.set(roomId, result);
    else failure ??= result;
  }
  if (failure) return failure;
  if (refused.size === 0) return done;
  // Synapse also refuses to leave a room that the person has left meanwhile.
  const remaining = await stillToLeave();
  if (!remaining.ok) return remaining;
  return remaining.value.map((roomId) => refused.get(roomId)).find((f) => f !== undefined) ?? done;
}
