/** Erases the homeserver account of every deleted DayFlow account (DF-173). */

import type { FastifyBaseLogger } from 'fastify';
import type { LifecycleStore, PendingErasure } from './lifecycle-store.js';
import type { MatrixClient, MatrixFailure } from './matrix-client.js';
import { createQueueLoop, logWaiting } from './queue-loop.js';
import { retryDelayMs } from './revocation-worker.js';

const INTERVAL_MS = 60_000;
const BATCH_SIZE = 5;
/** Longer than one batch of erasures that each run into their time limit. */
const LEASE_MS = 900_000;
const MAX_DELAY_MS = 3_600_000;

export interface ErasureWorker {
  drainOnce(): Promise<void>;
  start(): void;
  stop(): Promise<void>;
}

export function createErasureWorker({
  store,
  matrix,
  serverName,
  log,
}: {
  readonly store: Pick<LifecycleStore, 'claimErasures' | 'completeErasure' | 'rescheduleErasure'>;
  readonly matrix: Pick<MatrixClient, 'eraseUser'>;
  readonly serverName: string;
  readonly log: FastifyBaseLogger;
}): ErasureWorker {
  // One after the other: an erasure can be a lot of work for Synapse.
  const finish = async (row: PendingErasure): Promise<MatrixFailure | null> => {
    const result = await matrix.eraseUser(`@${row.localpart}:${serverName}`);
    if (result.ok) {
      await store.completeErasure(row.localpart, row.version);
      log.info('A deleted account was erased at the homeserver');
      return null;
    }
    const delay = retryDelayMs(row.attempts, result.retryAfterMs, MAX_DELAY_MS);
    await store.rescheduleErasure(row.localpart, row.version, delay);
    return result;
  };

  const loop = createQueueLoop<PendingErasure>({
    claim: () => store.claimErasures(BATCH_SIZE, LEASE_MS),
    work: async (rows) => {
      const results: PromiseSettledResult<MatrixFailure | null>[] = [];
      for (const row of rows) results.push(...(await Promise.allSettled([finish(row)])));
      return results;
    },
    report: (failures) => logWaiting(log, failures, 'Deleted accounts are still to be erased'),
    log,
    messages: { storeFailed: 'Messenger erasure queue is not available' },
    intervalMs: INTERVAL_MS,
  });
  return { drainOnce: loop.drainOnce, start: loop.start, stop: loop.stop };
}
