import type { FastifyBaseLogger } from 'fastify';
import type { MatrixFailure, MatrixSessions } from './matrix-client.js';
import { createQueueLoop, logWaiting } from './queue-loop.js';
import type { MessengerStore, PendingRevocation } from './store.js';

/*
 * A revoked session must end within 60 seconds once Synapse is reachable (MSG-152). The constants
 * depend on each other. Worst case, for a row whose failing attempt began just before Synapse came
 * back:
 *
 *   10 s  that attempt, two calls that each time out after 5 s
 *   30 s  MAX_DELAY_MS, the longest wait before it is due again
 *    5 s  INTERVAL_MS, until the timer looks
 *   10 s  the attempt that succeeds
 *   ----
 *   55 s
 *
 * The lease must outlast one attempt. It must not outlast MAX_DELAY_MS, because a row claimed by a
 * relay that crashed comes back when its lease ends.
 */
const INTERVAL_MS = 5000;
const BATCH_SIZE = 10;
const LEASE_MS = 30_000;
const BASE_DELAY_MS = 1000;
export const MAX_DELAY_MS = 30_000;
/** Far above what our `rc_login` settings can ask for. Larger values are not believable. */
const MAX_RETRY_AFTER_MS = 600_000;
/** How often to look for DayFlow sign-ins that expired. Nobody waits for this one. */
const EXPIRY_INTERVAL_MS = 60_000;
const EXPIRY_BATCH_SIZE = 100;

/**
 * `attempts` survives when a row is queued again, so a fresh request can start at the longest
 * backoff. That is why the limit, and not the count, has to keep the 60 seconds.
 */
export function retryDelayMs(
  attempts: number,
  retryAfterMs: number | null,
  maxDelayMs = MAX_DELAY_MS,
): number {
  const backoff = Math.min(BASE_DELAY_MS * 2 ** Math.max(attempts - 1, 0), maxDelayMs);
  return Math.max(backoff, Math.min(retryAfterMs ?? 0, MAX_RETRY_AFTER_MS));
}

export interface RevocationWorker {
  /** Work until nothing is due, Synapse stops answering or the store fails. Never rejects. */
  drainOnce(): Promise<void>;
  /** Queue the sessions whose DayFlow sign-in has expired. Never rejects. */
  expireOnce(): Promise<void>;
  /** Drain soon, without waiting for it. During a drain, one more follows. */
  kick(): void;
  start(): void;
  /** Wait for the running batches. Rows left over stay in the store. */
  stop(): Promise<void>;
}

export function createRevocationWorker({
  store,
  matrix,
  log,
  intervalMs = INTERVAL_MS,
}: {
  readonly store: MessengerStore;
  readonly matrix: MatrixSessions;
  readonly log: FastifyBaseLogger;
  readonly intervalMs?: number;
}): RevocationWorker {
  let expiring: Promise<void> | null = null;
  let nextExpiryAt = 0;

  const finish = async (row: PendingRevocation): Promise<MatrixFailure | null> => {
    const result = await matrix.endSession(row);
    if (result.ok) {
      await store.complete(row.id, row.version);
      return null;
    }
    await store.reschedule(row.id, row.version, retryDelayMs(row.attempts, result.retryAfterMs));
    return result;
  };

  const loop = createQueueLoop<PendingRevocation>({
    claim: () => store.claimDue(BATCH_SIZE, LEASE_MS),
    work: (rows) => Promise.allSettled(rows.map(finish)),
    beforePoll: async () => {
      if (performance.now() < nextExpiryAt) return;
      nextExpiryAt = performance.now() + EXPIRY_INTERVAL_MS;
      await expireOnce();
    },
    report: (failures) => logWaiting(log, failures, 'Matrix sessions could not be ended yet'),
    log,
    messages: { storeFailed: 'Matrix revocation queue is not available' },
    intervalMs,
  });

  const expire = async (): Promise<void> => {
    try {
      let count = EXPIRY_BATCH_SIZE;
      while (!loop.isStopped() && count >= EXPIRY_BATCH_SIZE) {
        count = await store.endExpired(EXPIRY_BATCH_SIZE);
      }
    } catch {
      log.error({ reason: 'store_failed' }, 'Expired Matrix sessions could not be queued');
    }
  };
  const expireOnce = (): Promise<void> => {
    expiring ??= expire().finally(() => {
      expiring = null;
    });
    return expiring;
  };

  return {
    drainOnce: loop.drainOnce,
    expireOnce,
    kick: loop.kick,
    start: loop.start,
    stop: async () => {
      const stopped = loop.stop(); // first, so that the look-up ends after its current batch
      await expiring;
      await stopped;
    },
  };
}
