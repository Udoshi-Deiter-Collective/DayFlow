// The real opfs-sahpool DB worker boot (db-worker.ts) needs a browser with OPFS sync access handles
// and is exercised by the inspector Playwright test in 02-05, NOT here. This suite keeps the
// scheduler fully decoupled: a mocked transport, a fake registry, a spy IngestFn, a fixedClock, and
// a seededRng-backed breaker — so the poll/cadence/backoff/stall logic is a pure Node unit test.

import { fixedClock, seededRng } from '@dayflow/core';
import { describe, expect, it, vi } from 'vitest';
import { createCircuitBreaker } from './circuit-breaker.js';
import {
  createScheduler,
  type IngestFn,
  type SchedulerRegistry,
  type SourceRow,
} from './scheduler.js';
import type { FetchResult } from './transport.js';

const makeSource = (over: Partial<SourceRow> = {}): SourceRow => ({
  id: 'src-1',
  connector: 'rss',
  endpoint: 'https://www.nasa.gov/feed/',
  cadenceSeconds: 3600,
  conditionalRequests: true,
  status: 'active',
  etag: null,
  lastModified: null,
  lastPolledAtMs: null,
  userSupplied: false,
  ...over,
});

interface FakeRegistry extends SchedulerRegistry {
  readonly statusCalls: { id: string; status: string; reason?: string }[];
  readonly pollCalls: {
    id: string;
    nowMs: number;
    etag: string | null;
    lastModified: string | null;
  }[];
}

const makeRegistry = (sources: SourceRow[]): FakeRegistry => {
  const statusCalls: { id: string; status: string; reason?: string }[] = [];
  const pollCalls: {
    id: string;
    nowMs: number;
    etag: string | null;
    lastModified: string | null;
  }[] = [];
  return {
    statusCalls,
    pollCalls,
    async listSources() {
      return sources;
    },
    async recordPoll(id, nowMs, etag, lastModified) {
      pollCalls.push({ id, nowMs, etag, lastModified });
    },
    async setSourceStatus(id, status, reason) {
      statusCalls.push(reason === undefined ? { id, status } : { id, status, reason });
    },
  };
};

const okResult = (body: string, etag?: string): FetchResult =>
  etag === undefined ? { status: 'ok', body } : { status: 'ok', body, etag };

describe('scheduler createScheduler (cadence + breaker + refresh-on-open, D-10)', () => {
  it('a due source polls and calls the injected ingest with the fetched body', async () => {
    const source = makeSource();
    const registry = makeRegistry([source]);
    const transport = vi.fn(async () => okResult('<rss>body</rss>', '"v1"'));
    const ingest = vi.fn<IngestFn>(async () => ({ inserted: 3 }));
    const breaker = createCircuitBreaker({ rng: seededRng(1) });
    const scheduler = createScheduler({
      breaker,
      transport,
      clock: fixedClock(1_000_000),
      registry,
      ingest,
    });

    const outcomes = await scheduler.pollAllDue();

    expect(transport).toHaveBeenCalledWith('https://www.nasa.gov/feed/', {});
    expect(ingest).toHaveBeenCalledOnce();
    const [calledSource, calledBody, calledMeta] = ingest.mock.calls[0] ?? [];
    expect(calledSource?.id).toBe('src-1');
    expect(calledBody).toBe('<rss>body</rss>');
    expect(calledMeta?.etag).toBe('"v1"');
    expect(outcomes).toEqual([{ sourceId: 'src-1', result: 'ingested', inserted: 3 }]);
    // The new etag is persisted so the next poll is conditional.
    expect(registry.pollCalls[0]?.etag).toBe('"v1"');
  });

  it('a source in breaker backoff is skipped (ingest NOT called)', async () => {
    const source = makeSource();
    const registry = makeRegistry([source]);
    const transport = vi.fn(async () => okResult('x'));
    const ingest = vi.fn<IngestFn>(async () => ({ inserted: 0 }));
    const breaker = createCircuitBreaker({ rng: seededRng(1), baseMs: 1000, maxFailures: 1 });
    // Trip the breaker open for this source before polling.
    breaker.recordFailure('src-1', 1_000_000);
    const scheduler = createScheduler({
      breaker,
      transport,
      clock: fixedClock(1_000_000),
      registry,
      ingest,
    });

    const outcomes = await scheduler.pollAllDue();

    expect(transport).not.toHaveBeenCalled();
    expect(ingest).not.toHaveBeenCalled();
    expect(outcomes).toEqual([{ sourceId: 'src-1', result: 'skipped-backoff' }]);
  });

  it('a blocked result marks the source stalled with the plain reason (ingest NOT called, D-08)', async () => {
    const source = makeSource();
    const registry = makeRegistry([source]);
    const transport = vi.fn(
      async (): Promise<FetchResult> => ({
        status: 'blocked',
        reason: "this feed's server doesn't allow browser access",
      }),
    );
    const ingest = vi.fn<IngestFn>(async () => ({ inserted: 0 }));
    const breaker = createCircuitBreaker({ rng: seededRng(1) });
    const scheduler = createScheduler({
      breaker,
      transport,
      clock: fixedClock(1_000_000),
      registry,
      ingest,
    });

    const outcomes = await scheduler.pollAllDue();

    expect(ingest).not.toHaveBeenCalled();
    expect(registry.statusCalls[0]).toEqual({
      id: 'src-1',
      status: 'stalled',
      reason: "this feed's server doesn't allow browser access",
    });
    expect(outcomes[0]?.result).toBe('stalled');
  });

  it('a 304 not-modified calls neither ingest nor a status change', async () => {
    const source = makeSource({ etag: '"v1"' });
    const registry = makeRegistry([source]);
    const transport = vi.fn(async (): Promise<FetchResult> => ({ status: 'not-modified' }));
    const ingest = vi.fn<IngestFn>(async () => ({ inserted: 0 }));
    const breaker = createCircuitBreaker({ rng: seededRng(1) });
    const scheduler = createScheduler({
      breaker,
      transport,
      clock: fixedClock(1_000_000),
      registry,
      ingest,
    });

    const outcomes = await scheduler.pollAllDue();

    expect(ingest).not.toHaveBeenCalled();
    expect(registry.statusCalls).toHaveLength(0);
    expect(outcomes).toEqual([{ sourceId: 'src-1', result: 'not-modified' }]);
    // The conditional validator was sent.
    expect(transport).toHaveBeenCalledWith('https://www.nasa.gov/feed/', { etag: '"v1"' });
  });

  it('a user-supplied non-https URL stalls before any fetch (SSRF guard, T-02-18)', async () => {
    const source = makeSource({ endpoint: 'http://evil.example/feed', userSupplied: true });
    const registry = makeRegistry([source]);
    const transport = vi.fn(async () => okResult('x'));
    const ingest = vi.fn<IngestFn>(async () => ({ inserted: 0 }));
    const breaker = createCircuitBreaker({ rng: seededRng(1) });
    const scheduler = createScheduler({
      breaker,
      transport,
      clock: fixedClock(1_000_000),
      registry,
      ingest,
    });

    const outcomes = await scheduler.pollAllDue();

    expect(transport).not.toHaveBeenCalled();
    expect(registry.statusCalls[0]?.status).toBe('stalled');
    expect(outcomes[0]?.result).toBe('stalled');
  });

  it('fetches the RESOLVED endpoint when a resolveEndpoint hook is supplied (WR-11)', async () => {
    const source = makeSource({
      connector: 'holidays',
      endpoint: 'https://date.nager.at/api/v3/PublicHolidays/2026/GB',
      conditionalRequests: false,
    });
    const registry = makeRegistry([source]);
    const transport = vi.fn(async () => okResult('[]'));
    const ingest = vi.fn<IngestFn>(async () => ({ inserted: 0 }));
    const breaker = createCircuitBreaker({ rng: seededRng(1) });
    const scheduler = createScheduler({
      breaker,
      transport,
      clock: fixedClock(1_000_000),
      registry,
      ingest,
      // The hook re-derives the year from the poll clock; the persisted 2026 URL must NOT be hit.
      resolveEndpoint: () => 'https://date.nager.at/api/v3/PublicHolidays/2027/GB',
    });

    await scheduler.pollAllDue();

    expect(transport).toHaveBeenCalledWith(
      'https://date.nager.at/api/v3/PublicHolidays/2027/GB',
      {},
    );
  });

  it('a tombstoned (removed) default is never polled (WR-06)', async () => {
    const source = makeSource({ status: 'removed' });
    const registry = makeRegistry([source]);
    const transport = vi.fn(async () => okResult('x'));
    const ingest = vi.fn<IngestFn>(async () => ({ inserted: 0 }));
    const breaker = createCircuitBreaker({ rng: seededRng(1) });
    const scheduler = createScheduler({
      breaker,
      transport,
      clock: fixedClock(1_000_000),
      registry,
      ingest,
    });

    const outcomes = await scheduler.pollAllDue();

    expect(transport).not.toHaveBeenCalled();
    expect(ingest).not.toHaveBeenCalled();
    expect(outcomes).toEqual([{ sourceId: 'src-1', result: 'skipped-removed' }]);
  });

  it('an external source (status external) is never polled — no fetch, no ingest (05-08)', async () => {
    const registry = makeRegistry([
      makeSource({
        id: 'news-desk',
        connector: 'news-desk',
        status: 'external',
        endpoint: '/alpha/news',
      }),
    ]);
    const transport = vi.fn(async () => okResult('data'));
    const ingest = vi.fn<IngestFn>(async () => ({ inserted: 1 }));
    const scheduler = createScheduler({
      breaker: createCircuitBreaker({ rng: seededRng(1) }),
      transport,
      clock: fixedClock(1_000_000),
      registry,
      ingest,
    });

    expect(await scheduler.pollAllDue()).toEqual([
      { sourceId: 'news-desk', result: 'skipped-external' },
    ]);
    expect(await scheduler.pollSource('news-desk', { force: true })).toEqual({
      sourceId: 'news-desk',
      result: 'skipped-external',
    });
    expect(transport).not.toHaveBeenCalled();
    expect(ingest).not.toHaveBeenCalled();
    expect(registry.pollCalls).toEqual([]);
  });

  it('a source flagged external in config is skipped even after a status flip to active', async () => {
    const registry = makeRegistry([
      makeSource({
        id: 'news-desk',
        connector: 'news-desk',
        status: 'active',
        endpoint: '/alpha/news',
        config: { external: true },
      }),
    ]);
    const transport = vi.fn(async () => okResult('data'));
    const ingest = vi.fn<IngestFn>(async () => ({ inserted: 1 }));
    const scheduler = createScheduler({
      breaker: createCircuitBreaker({ rng: seededRng(1) }),
      transport,
      clock: fixedClock(1_000_000),
      registry,
      ingest,
    });

    expect(await scheduler.refreshOnOpen()).toEqual([
      { sourceId: 'news-desk', result: 'skipped-external' },
    ]);
    expect(transport).not.toHaveBeenCalled();
  });

  it('refreshOnOpen polls all due sources once', async () => {
    const sources = [
      makeSource({ id: 'a', endpoint: 'https://a.example/feed' }),
      makeSource({ id: 'b', endpoint: 'https://b.example/feed' }),
      // Not due: polled recently relative to its 3600s cadence.
      makeSource({ id: 'c', endpoint: 'https://c.example/feed', lastPolledAtMs: 999_999_000 }),
    ];
    const registry = makeRegistry(sources);
    const transport = vi.fn(async () => okResult('data'));
    const ingest = vi.fn<IngestFn>(async () => ({ inserted: 1 }));
    const breaker = createCircuitBreaker({ rng: seededRng(1) });
    const scheduler = createScheduler({
      breaker,
      transport,
      clock: fixedClock(1_000_000),
      registry,
      ingest,
    });

    const outcomes = await scheduler.refreshOnOpen();

    expect(ingest).toHaveBeenCalledTimes(2);
    expect(outcomes.find((o) => o.sourceId === 'c')?.result).toBe('not-due');
  });
});
