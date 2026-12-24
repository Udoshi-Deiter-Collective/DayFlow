import type { FastifyBaseLogger } from 'fastify';
import type { MatrixClient, MatrixFailure } from './matrix-client.js';
import { logWaiting, type QueueLoop } from './queue-loop.js';
import { MAX_DELAY_MS, retryDelayMs } from './revocation-worker.js';
import { runCleanup } from './room-cleanup.js';
import type { RoomJob, SafetyStore } from './safety-store.js';

/*
 * Carries out on Synapse what a block, a removal or an unblock decided. The policy refuses messages
 * without waiting for this.
 *
 * One person has at most one job running: their jobs write the same ignore list, and nobody can fill
 * all the places with jobs of their own (D-59). That holds inside one relay process, and only one is
 * assumed to run. A second one could lose an entry of an ignore list, but no decision of the policy.
 */
const INTERVAL_MS = 5000;
/** People served at the same time. */
const MAX_PARALLEL = 10;
/**
 * For the jobs of a relay that crashed. Longer than one usual attempt, with its 15 seconds for the
 * sync. A job that takes even longer is safe too: nothing is claimed for a person who is busy.
 */
const LEASE_MS = 60_000;
/** For a job that fails although Synapse answers. Trying it again soon would only cost time. */
const MAX_OWN_DELAY_MS = 3_600_000;

const messages = {
  waiting: 'Rooms could not be left yet',
  storeFailed: 'Matrix room queue is not available',
};

export type RoomWorker = Omit<QueueLoop, 'isStopped'>;

export function createRoomWorker({
  store,
  matrix,
  serverName,
  log,
  intervalMs = INTERVAL_MS,
}: {
  readonly store: Pick<
    SafetyStore,
    'claimRoomJobs' | 'completeRoomJob' | 'rescheduleRoomJob' | 'policyFacts'
  >;
  readonly matrix: Pick<MatrixClient, 'withSession'>;
  readonly serverName: string;
  readonly log: FastifyBaseLogger;
  readonly intervalMs?: number;
}): RoomWorker {
  /** By localpart of the person whose job it is. The promises never reject. */
  const working = new Map<string, Promise<void>>();
  let filling: Promise<void> | null = null;
  let isFillWanted = false;
  let isStopped = false;
  let timer: NodeJS.Timeout | null = null;
  let failures: readonly MatrixFailure[] = [];
  /** Both end with the next poll or kick, so that neither a dead Synapse nor a dead store is hammered. */
  let outagesInRow = 0;
  let isStoreFailed = false;

  const flushFailures = (): void => {
    logWaiting(log, failures, messages.waiting);
    failures = [];
  };
  const storeFailed = (): void => {
    // Rows claimed but not settled come back when their lease ends.
    if (!isStoreFailed) log.error({ reason: 'store_failed' }, messages.storeFailed);
    isStoreFailed = true;
  };

  const work = async (job: RoomJob): Promise<void> => {
    let isLoggedIn = false;
    const watched: Pick<MatrixClient, 'withSession'> = {
      withSession: (device, act) =>
        matrix.withSession(device, (actions) => {
          isLoggedIn = true;
          return act(actions);
        }),
    };
    const result = await runCleanup(watched, job, serverName, store);
    if (result.ok) {
      outagesInRow = 0;
      await store.completeRoomJob(job.id, job.version);
      return;
    }
    failures = [...failures, result];
    // Synapse answers, so the trouble is with this job. Otherwise the wait stays short, because
    // cleanup must be done within 60 seconds after an outage (see revocation-worker.ts).
    const isOwn = isLoggedIn || result.reason === 'rejected';
    outagesInRow = isOwn ? 0 : outagesInRow + 1;
    const delayMs = isOwn
      ? retryDelayMs(job.failures + 1, result.retryAfterMs, MAX_OWN_DELAY_MS)
      : retryDelayMs(job.attempts, result.retryAfterMs, MAX_DELAY_MS);
    await store.rescheduleRoomJob(job.id, job.version, delayMs, isOwn);
  };

  const begin = (job: RoomJob): void => {
    const ended = work(job)
      .catch(storeFailed)
      .then(() => {
        working.delete(job.actorLocalpart);
        refill();
      });
    working.set(job.actorLocalpart, ended);
  };

  const mayClaim = (): boolean =>
    !isStopped && !isStoreFailed && outagesInRow < MAX_PARALLEL && working.size < MAX_PARALLEL;

  const fill = async (): Promise<void> => {
    // Not in the same turn, or `filling` would be cleared below before refill() has set it.
    await Promise.resolve();
    while (isFillWanted) {
      isFillWanted = false;
      if (!mayClaim()) continue;
      try {
        const free = MAX_PARALLEL - working.size;
        const jobs = await store.claimRoomJobs(free, LEASE_MS, [...working.keys()]);
        for (const job of jobs) begin(job);
      } catch {
        storeFailed();
      }
    }
    if (working.size === 0) flushFailures();
    // In the same turn as the check above, so no request can fall between them.
    filling = null;
  };

  /** Fills the free places. Never two claims at once, so a list of busy people is never outdated. */
  const refill = (): void => {
    isFillWanted = true;
    filling ??= fill();
  };
  const tryAgain = (): void => {
    if (isStopped) return;
    outagesInRow = 0;
    isStoreFailed = false;
    refill();
  };
  const idle = async (): Promise<void> => {
    while (filling || working.size > 0) await Promise.all([filling, ...working.values()]);
  };

  return {
    drainOnce: () => {
      tryAgain();
      return idle();
    },
    kick: tryAgain,
    start: () => {
      if (timer) return;
      isStopped = false;
      timer = setInterval(() => {
        flushFailures();
        tryAgain();
      }, intervalMs);
      timer.unref();
    },
    stop: async () => {
      isStopped = true;
      if (timer) clearInterval(timer);
      timer = null;
      await idle();
    },
  };
}
