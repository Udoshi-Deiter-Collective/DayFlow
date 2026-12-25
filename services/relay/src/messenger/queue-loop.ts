import type { FastifyBaseLogger } from 'fastify';
import type { MatrixFailure } from './matrix-client.js';

/** Works through a queue in the store. The revocation worker does it one batch at a time. */
export interface QueueLoop {
  /** Work until nothing is due, Synapse stops answering or the store fails. Never rejects. */
  drainOnce(): Promise<void>;
  /** Drain soon, without waiting for it. During a drain, one more follows. */
  kick(): void;
  start(): void;
  /** Wait for the running batch. Rows left over stay in the store. */
  stop(): Promise<void>;
  isStopped(): boolean;
}

/** Null when the row is done, otherwise why it has to wait. */
export type RowResult<Failure = MatrixFailure> = PromiseSettledResult<Failure | null>;

/** Counts and error codes only: nothing here may name a person or a room. */
export function logWaiting(
  log: FastifyBaseLogger,
  failures: readonly MatrixFailure[],
  message: string,
): void {
  const keyOf = (f: MatrixFailure): string => `${f.reason} ${f.status} ${f.errcode}`;
  for (const [key, { reason, status, errcode }] of new Map(failures.map((f) => [keyOf(f), f]))) {
    const count = failures.filter((f) => keyOf(f) === key).length;
    log.warn({ count, reason, status, errcode }, message);
  }
}

/**
 * `Failure` says why a row has to wait. The queues that talk to Synapse use `MatrixFailure` and
 * report with `logWaiting`; another queue names its own failure and says how to log it.
 */
export function createQueueLoop<Row, Failure = MatrixFailure>({
  claim,
  work,
  beforePoll = async () => {},
  report,
  log,
  messages,
  intervalMs,
}: {
  readonly claim: () => Promise<readonly Row[]>;
  /** One result for each row. Must not reject, so that `stop` never leaves an attempt running. */
  readonly work: (rows: readonly Row[]) => Promise<readonly RowResult<Failure>[]>;
  /** Logs the rows that have to wait. Counts and codes only: nothing may name a person. */
  readonly report: (failures: readonly Failure[]) => void;
  /** Runs when the timer fires, also during a drain. Must not reject. */
  readonly beforePoll?: () => Promise<void>;
  readonly log: FastifyBaseLogger;
  readonly messages: { readonly storeFailed: string };
  readonly intervalMs: number;
}): QueueLoop {
  let timer: NodeJS.Timeout | null = null;
  let running: Promise<void> | null = null;
  let isDrainWanted = false;
  let isStopped = false;

  const drain = async (): Promise<void> => {
    try {
      while (!isStopped) {
        const rows = await claim();
        if (rows.length === 0) return;
        const results = await work(rows);
        const failures = results.flatMap((r) =>
          r.status === 'fulfilled' && r.value ? [r.value] : [],
        );
        report(failures);
        const broken = results.find((r) => r.status === 'rejected');
        if (broken) throw broken.reason;
        // One success means Synapse answers, so only single rows are in trouble.
        if (!results.some((r) => r.status === 'fulfilled' && r.value === null)) return;
      }
    } catch {
      // Rows claimed but not settled come back when their lease ends.
      log.error({ reason: 'store_failed' }, messages.storeFailed);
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

  const tick = async (): Promise<void> => {
    await beforePoll();
    if (!running && !isStopped) void drainOnce();
  };

  return {
    drainOnce,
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
      await running;
    },
    isStopped: () => isStopped,
  };
}
