import type { FastifyBaseLogger } from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { newMatrixIdentifiers } from './identifiers.js';
import { createReportPurge, type ReportPurge } from './report-purge.js';
import { createMessengerHarness, type MessengerHarness } from './test-harness.js';

const HOUR = 3_600_000;

describe('the purge of reports', () => {
  const log = { info: vi.fn(), error: vi.fn() };
  const store = { purge: vi.fn<(days: number) => Promise<number>>() };
  let purge: ReportPurge;
  beforeEach(() => {
    vi.useFakeTimers();
    vi.resetAllMocks();
    store.purge.mockResolvedValue(3);
    purge = createReportPurge({ store, log: log as unknown as FastifyBaseLogger });
  });
  afterEach(async () => {
    await purge.stop();
    vi.useRealTimers();
  });

  it('runs at the start and every hour, and logs the count only', async () => {
    purge.start();
    purge.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(store.purge.mock.calls).toEqual([[180]]);
    expect(log.info.mock.calls).toEqual([[{ count: 3 }, expect.any(String)]]);
    await vi.advanceTimersByTimeAsync(2 * HOUR);
    expect(store.purge).toHaveBeenCalledTimes(3);
  });

  it('goes on after a failure, and does not log what the database said', async () => {
    store.purge.mockRejectedValueOnce(new Error('a row'));
    purge.start();
    await vi.advanceTimersByTimeAsync(HOUR);
    expect(store.purge).toHaveBeenCalledTimes(2);
    expect(log.error.mock.calls).toEqual([[{ reason: 'store_failed' }, expect.any(String)]]);
  });

  it('never runs twice at once, and a stop waits for the one under way', async () => {
    let finish: (count: number) => void = () => {};
    store.purge.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    purge.start();
    await vi.advanceTimersByTimeAsync(3 * HOUR);
    expect(store.purge).toHaveBeenCalledTimes(1);
    const stopped = vi.fn();
    const stop = purge.stop().then(stopped);
    await vi.advanceTimersByTimeAsync(0);
    expect(stopped).not.toHaveBeenCalled();
    finish(0);
    await stop;
    await vi.advanceTimersByTimeAsync(3 * HOUR);
    expect(store.purge).toHaveBeenCalledTimes(1);
  });
});

describe('the relay', () => {
  let h: MessengerHarness;
  afterEach(() => h.app.close());

  const start = async (enableMessengerWorker: boolean, isEnabled = true) => {
    const purge = vi.fn(async () => 0);
    h = await createMessengerHarness({
      isEnabled,
      wrapReports: (store) => ({ ...store, purge }),
      options: { enableMessengerWorker },
    });
    return purge;
  };

  it('purges at its start, only as a worker and with the messenger on (D-40)', async () => {
    expect(await start(true)).toHaveBeenCalledTimes(1);
    await h.app.close();
    expect(await start(false)).not.toHaveBeenCalled();
    await h.app.close();
    expect(await start(true, false)).not.toHaveBeenCalled();
  });

  it('deletes a closed report after 180 days', async () => {
    h = await createMessengerHarness({ options: { enableMessengerWorker: true } });
    const { accountId } = await h.signIn('person@example.test');
    const { reports } = h.reportData;
    const old = {
      id: 'old',
      reporterAccountId: accountId,
      reportedAccountId: newMatrixIdentifiers().localpart,
      category: 'spam',
      messageCount: 1,
      ciphertext: Buffer.alloc(1),
      createdAt: 0,
      closedAt: Date.now() - 181 * 24 * HOUR,
      holdUntil: null,
    } as const;
    reports.set('old', old);
    reports.set('held', { ...old, id: 'held', holdUntil: Date.now() + HOUR });
    h = await h.restart({});
    await vi.waitFor(() => expect([...reports.keys()]).toEqual(['held']));
  });
});
