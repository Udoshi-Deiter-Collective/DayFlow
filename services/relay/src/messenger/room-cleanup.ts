import type {
  MatrixClient,
  MatrixFailure,
  MatrixResult,
  MatrixSessionActions,
  RoomOverview,
} from './matrix-client.js';
import type { RoomJob } from './safety-store.js';

/**
 * What a block, a removal or an unblock means on Synapse. The relay does it as the person who acted,
 * and the other person sees an ordinary leave: no kick and no reason (D-29).
 */
export interface CleanupPlan {
  readonly leave: readonly string[];
  readonly ignore: 'add' | 'remove' | 'keep';
}

const userIdOf = (localpart: string, serverName: string): string => `@${localpart}:${serverName}`;

export function planCleanup(
  job: Pick<RoomJob, 'otherLocalpart' | 'isBlocked' | 'isContact' | 'isUnignore'>,
  overview: RoomOverview,
  serverName: string,
): CleanupPlan {
  const other = userIdOf(job.otherLocalpart, serverName);
  const shared = overview.joined.filter(
    ({ kind, members }) =>
      // Shared groups stay (D-30), and so does a room that does not say what it is.
      kind === 'direct' &&
      members.some(
        ({ userId, membership }) =>
          userId === other && (membership === 'join' || membership === 'invite'),
      ),
  );
  const invitations = overview.invited.filter(({ inviterId }) => inviterId === other);
  return {
    // They may have agreed to be in contact again before this ran.
    leave: job.isContact ? [] : [...shared, ...invitations].map(({ roomId }) => roomId),
    // The block first: after an unblock and a new block, the job says both (D-51).
    ignore: job.isBlocked ? 'add' : job.isUnignore ? 'remove' : 'keep',
  };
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
): Promise<MatrixResult<null>> {
  const device = { localpart: job.actorLocalpart, matrixDeviceId: job.matrixDeviceId };
  return client.withSession(device, async (actions) => {
    const overview = await actions.overview();
    if (!overview.ok) return overview;
    const plan = planCleanup(job, overview.value, serverName);

    const left = await leaveAll(actions, plan.leave, async () => {
      const fresh = await actions.overview();
      return fresh.ok
        ? { ok: true, value: planCleanup(job, fresh.value, serverName).leave }
        : fresh;
    });
    // The list comes last. Synapse hides invitations from ignored people, so a retry would no longer
    // find one that is still open.
    if (!left.ok || plan.ignore === 'keep') return left;

    // One document, without compare-and-set in Matrix: if the person's own client writes between
    // this read and the write below, its change is lost.
    const list = await actions.ignoredUsers();
    if (!list.ok) return list;
    const changed = changeIgnoreList(
      list.value,
      plan.ignore,
      userIdOf(job.otherLocalpart, serverName),
    );
    return changed === null ? done : actions.setIgnoredUsers(changed);
  });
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
