import type { FastifyBaseLogger } from 'fastify';
import type { MatrixFailure, MatrixSessions } from './matrix-client.js';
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
const MAX_DELAY_MS = 30_000;
/** Far above what our `rc_login` settings can ask for. Larger values are not believable. */
const MAX_RETRY_AFTER_MS = 600_000;
/** How often to look for DayFlow sign-ins that expired. Nobody waits for this one. */
const EXPIRY_INTERVAL_MS = 60_000;
const EXPIRY_BATCH_SIZE = 100;

/**
 * `attempts` survives when a row is queued again, so a fresh request can start at the longest
 * backoff. That is why the limit, and not the count, has to keep the 60 seconds.
 */
export function retryDelayMs(attempts: number, retryAfterMs: number | null): number {
  const backoff = Math.min(BASE_DELAY_MS * 2 ** Math.max(attempts - 1, 0), MAX_DELAY_MS);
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
  let timer: NodeJS.Timeout | null = null;
  let running: Promise<void> | null = null;
  let isDrainWanted = false;
  let isStopped = false;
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

  const logFailures = (failures: readonly MatrixFailure[]): void => {
    const keyOf = (f: MatrixFailure): string => `${f.reason} ${f.status} ${f.errcode}`;
    for (const [key, { reason, status, errcode }] of new Map(failures.map((f) => [keyOf(f), f]))) {
      const count = failures.filter((f) => keyOf(f) === key).length;
      log.warn({ count, reason, status, errcode }, 'Matrix sessions could not be ended yet');
    }
  };

  const drain = async (): Promise<void> => {
    try {
      while (!isStopped) {
        const rows = await store.claimDue(BATCH_SIZE, LEASE_MS);
        if (rows.length === 0) return;
        // Settled, so that `stop` never leaves an attempt running.
        const results = await Promise.allSettled(rows.map(finish));
        logFailures(results.flatMap((r) => (r.status === 'fulfilled' && r.value ? [r.value] : [])));
        const broken = results.find((r) => r.status === 'rejected');
        if (broken) throw broken.reason;
        // One success means Synapse answers, so only single rows are in trouble.
        if (!results.some((r) => r.status === 'fulfilled' && r.value === null)) return;
      }
    } catch {
      // Rows claimed but not settled come back when their lease ends.
      log.error({ reason: 'store_failed' }, 'Matrix revocation queue is not available');
    }
  };

  const run = async (): Promise<void> => {
    do {
      isDrainWanted = false;
      await drain();
    } while (isDrainWanted && !isStopped);
    // In the same turn as the check above, so no kick can fall between them.
    running = null;
  };

  const drainOnce = (): Promise<void> => {
    if (running) isDrainWanted = true;
    else running = run();
    return running;
  };

  const expire = async (): Promise<void> => {
    try {
      let count = EXPIRY_BATCH_SIZE;
      while (!isStopped && count >= EXPIRY_BATCH_SIZE) {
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

  const tick = async (): Promise<void> => {
    if (performance.now() >= nextExpiryAt) {
      nextExpiryAt = performance.now() + EXPIRY_INTERVAL_MS;
      await expireOnce();
    }
    if (!running && !isStopped) void drainOnce();
  };

  return {
    drainOnce,
    expireOnce,
    kick: () => {
      if (!isStopped) void drainOnce();
    },
    start: () => {
      if (timer) return;
      isStopped = false;
      timer = setInterval(() => void tick(), intervalMs);
      timer.unref();
    },
    stop: async () => {
      isStopped = true;
      if (timer) clearInterval(timer);
      timer = null;
      await expiring;
      await running;
    },
  };
}
