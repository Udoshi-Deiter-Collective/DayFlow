import type { FastifyBaseLogger } from 'fastify';
import type { ReportStore } from './report-store.js';
import { REPORT_RETENTION_DAYS } from './reports.js';

const INTERVAL_MS = 3_600_000;

/** Deletes old reports, at the start and then every hour. The store spares those under a hold. */
export interface ReportPurge {
  start(): void;
  /** Wait for a deletion that is under way. */
  stop(): Promise<void>;
}

export function createReportPurge({
  store,
  log,
  days = REPORT_RETENTION_DAYS,
}: {
  readonly store: Pick<ReportStore, 'purge'>;
  readonly log: FastifyBaseLogger;
  readonly days?: number;
}): ReportPurge {
  let timer: NodeJS.Timeout | null = null;
  let running: Promise<void> | null = null;

  const purge = async (): Promise<void> => {
    try {
      const count = await store.purge(days);
      log.info({ count }, 'Old messenger reports deleted');
    } catch {
      // The next hour tries again. A database error could quote a row, so it is not logged.
      log.error({ reason: 'store_failed' }, 'Old messenger reports could not be deleted');
    }
    running = null;
  };
  const tick = (): void => {
    running ??= purge();
  };

  return {
    start: () => {
      if (timer) return;
      timer = setInterval(tick, INTERVAL_MS);
      timer.unref();
      tick();
    },
    stop: async () => {
      if (timer) clearInterval(timer);
      timer = null;
      await running;
    },
  };
}
