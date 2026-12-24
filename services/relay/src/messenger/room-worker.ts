import type { FastifyBaseLogger } from 'fastify';
import type { MatrixClient, MatrixFailure } from './matrix-client.js';
import { createQueueLoop, type QueueLoop, type RowResult } from './queue-loop.js';
import { retryDelayMs } from './revocation-worker.js';
import { runCleanup } from './room-cleanup.js';
import type { RoomJob, SafetyStore } from './safety-store.js';

/*
 * Carries out on Synapse what a block, a removal or an unblock decided. The policy refuses messages
 * without waiting for this.
 *
 * The jobs of one person write the same ignore list, so they run one after another. That order
 * holds inside one relay process, and only one is assumed to run. A second one could lose an entry
 * of an ignore list, but no decision of the policy.
 */
const INTERVAL_MS = 5000;
const BATCH_SIZE = 10;
/**
 * For the jobs of a relay that crashed. Longer than one usual attempt, with its 15 seconds for the
 * sync. A running relay claims nothing while it works on a batch, so it never overtakes itself.
 */
const LEASE_MS = 60_000;

export type RoomWorker = Omit<QueueLoop, 'isStopped'>;

export function createRoomWorker({
  store,
  matrix,
  serverName,
  log,
  intervalMs = INTERVAL_MS,
}: {
  readonly store: Pick<SafetyStore, 'claimRoomJobs' | 'completeRoomJob' | 'rescheduleRoomJob'>;
  readonly matrix: Pick<MatrixClient, 'withSession'>;
  readonly serverName: string;
  readonly log: FastifyBaseLogger;
  readonly intervalMs?: number;
}): RoomWorker {
  const finish = async (job: RoomJob): Promise<MatrixFailure | null> => {
    const result = await runCleanup(matrix, job, serverName);
    if (result.ok) {
      await store.completeRoomJob(job.id, job.version);
      return null;
    }
    const delayMs = retryDelayMs(job.attempts, result.retryAfterMs);
    await store.rescheduleRoomJob(job.id, job.version, delayMs);
    return result;
  };

  /** One after another. A job that fails does not hold up the next. */
  const finishAll = async (jobs: readonly RoomJob[]): Promise<readonly RowResult[]> => {
    const results: RowResult[] = [];
    for (const job of jobs) results.push(...(await Promise.allSettled([finish(job)])));
    return results;
  };

  return createQueueLoop<RoomJob>({
    claim: () => store.claimRoomJobs(BATCH_SIZE, LEASE_MS),
    work: async (jobs) => {
      const actors = [...new Set(jobs.map((job) => job.actorLocalpart))];
      const byActor = actors.map((actor) => jobs.filter((job) => job.actorLocalpart === actor));
      return (await Promise.all(byActor.map(finishAll))).flat();
    },
    log,
    messages: {
      waiting: 'Rooms could not be left yet',
      storeFailed: 'Matrix room queue is not available',
    },
    intervalMs,
  });
}
