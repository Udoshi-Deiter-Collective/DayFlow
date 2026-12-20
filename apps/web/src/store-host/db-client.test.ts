// db-client worker-failure handling (WR-07): a top-level worker crash or an unclonable message
// never produces a correlated `{ id, error }` response, so the client must reject every pending
// request itself — otherwise callers await forever and the inspector wedges with `busy` stuck.
// Node suite: the Worker is a hand-rolled stub (the real module worker is a Playwright concern).

import { describe, expect, it } from 'vitest';
import { createDbClient } from './db-client.js';

/** The structural subset of `Worker` the client touches — assignable handlers + post/terminate. */
interface WorkerStub {
  onmessage:
    | ((event: MessageEvent<{ id: number; result?: unknown; error?: string }>) => void)
    | null;
  onerror: ((event: ErrorEvent) => void) | null;
  onmessageerror: ((event: MessageEvent) => void) | null;
  postMessage(message: unknown): void;
  terminate(): void;
}

const makeWorkerStub = (): { stub: WorkerStub; posted: unknown[] } => {
  const posted: unknown[] = [];
  const stub: WorkerStub = {
    onmessage: null,
    onerror: null,
    onmessageerror: null,
    postMessage(message: unknown): void {
      posted.push(message);
    },
    terminate(): void {
      // no-op
    },
  };
  return { stub, posted };
};

describe('createDbClient worker-failure handling (WR-07)', () => {
  it('a correlated response still resolves normally', async () => {
    const { stub } = makeWorkerStub();
    const client = createDbClient(stub as unknown as Worker);
    const p = client.rebuild();
    stub.onmessage?.({ data: { id: 1, result: { digest: 'abc' } } } as MessageEvent<{
      id: number;
      result?: unknown;
      error?: string;
    }>);
    await expect(p).resolves.toEqual({ digest: 'abc' });
  });

  it('onerror rejects EVERY pending request with the worker message', async () => {
    const { stub } = makeWorkerStub();
    const client = createDbClient(stub as unknown as Worker);
    const p1 = client.rebuild();
    const p2 = client.querySince(0);
    stub.onerror?.({ message: 'boom in worker' } as ErrorEvent);
    await expect(p1).rejects.toThrowError('boom in worker');
    await expect(p2).rejects.toThrowError('boom in worker');
  });

  it('onerror with an empty message still rejects with a plain reason', async () => {
    const { stub } = makeWorkerStub();
    const client = createDbClient(stub as unknown as Worker);
    const p = client.rebuild();
    stub.onerror?.({ message: '' } as ErrorEvent);
    await expect(p).rejects.toThrowError('the store worker crashed');
  });

  it('onmessageerror rejects pending requests (structured-clone failure)', async () => {
    const { stub } = makeWorkerStub();
    const client = createDbClient(stub as unknown as Worker);
    const p = client.exportBackup();
    stub.onmessageerror?.({} as MessageEvent);
    await expect(p).rejects.toThrowError('could not be read');
  });

  it('a request issued AFTER a crash is independent (the pending map was cleared, not poisoned)', async () => {
    const { stub, posted } = makeWorkerStub();
    const client = createDbClient(stub as unknown as Worker);
    const dead = client.rebuild();
    stub.onerror?.({ message: 'boom' } as ErrorEvent);
    await expect(dead).rejects.toThrowError('boom');

    const alive = client.rebuild();
    const lastPosted = posted[posted.length - 1] as { id: number };
    stub.onmessage?.({ data: { id: lastPosted.id, result: { digest: 'ok' } } } as MessageEvent<{
      id: number;
      result?: unknown;
      error?: string;
    }>);
    await expect(alive).resolves.toEqual({ digest: 'ok' });
  });
});

describe('createDbClient board/tuning ops (05-08)', () => {
  /** Resolve the most recently posted request with `result`; returns the posted message. */
  const answerLast = (
    stub: WorkerStub,
    posted: unknown[],
    result: unknown,
  ): { id: number; type: string; payload?: unknown } => {
    const last = posted[posted.length - 1] as { id: number; type: string; payload?: unknown };
    stub.onmessage?.({ data: { id: last.id, result } } as MessageEvent<{
      id: number;
      result?: unknown;
      error?: string;
    }>);
    return last;
  };

  it.each([
    ['readBoardActions', 'board-read', { scope: 'guest', limit: 10 }, [{ id: 'b-1' }]],
    ['readInteractions', 'interaction-read', { scope: 'guest', sinceMs: 5 }, []],
    ['readKv', 'kv-read', { scope: 'guest', key: 'k' }, 'v'],
    ['topicVolume', 'topic-volume', { streamKey: 'feed.story', fromMs: 1 }, []],
    ['publisherMix', 'publisher-mix', { streamKey: 'feed.story', desk: 'world', fromMs: 1 }, []],
    ['firstLaunchAt', 'first-launch', undefined, 123],
    ['readTuningProfile', 'tuning-read', { profileId: 'p' }, null],
    ['readTuningLedger', 'tuning-ledger-read', { limit: 5 }, []],
    ['readActiveMutes', 'mutes-active', { nowIso: '2026-12-20T00:00:00.000Z' }, []],
  ] as const)(
    '%s posts %s and resolves with the worker result',
    async (method, type, payload, result) => {
      const { stub, posted } = makeWorkerStub();
      const client = createDbClient(stub as unknown as Worker);
      const args: Record<string, () => Promise<unknown>> = {
        readBoardActions: () => client.readBoardActions('guest', 10),
        readInteractions: () => client.readInteractions('guest', 5),
        readKv: () => client.readKv('guest', 'k'),
        topicVolume: () => client.topicVolume('feed.story', 1),
        publisherMix: () => client.publisherMix('feed.story', 'world', 1),
        firstLaunchAt: () => client.firstLaunchAt(),
        readTuningProfile: () => client.readTuningProfile('p'),
        readTuningLedger: () => client.readTuningLedger(5),
        readActiveMutes: () => client.readActiveMutes('2026-12-20T00:00:00.000Z'),
      };
      const call = args[method];
      if (call === undefined) throw new Error('no call for ' + method);
      const p = call();
      const msg = answerLast(stub, posted, result);
      expect(msg.type).toBe(type);
      expect(msg.payload).toEqual(payload);
      await expect(p).resolves.toEqual(result);
    },
  );

  it('write methods post their op type and resolve to undefined', async () => {
    const { stub, posted } = makeWorkerStub();
    const client = createDbClient(stub as unknown as Worker);
    const writes: [Promise<void>, string][] = [
      [
        client.appendBoardAction({
          id: 'b',
          createdAt: 'c',
          actor: 'user',
          reason: 'r',
          widgetId: 'w',
          op: 'pin',
          before: null,
          after: null,
          scope: 'guest',
        }),
        'board-append',
      ],
      [
        client.appendInteraction({
          id: 'i',
          widgetId: 'w',
          kind: 'expand',
          atMs: 1,
          dwellMs: 0,
          scope: 'guest',
        }),
        'interaction-append',
      ],
      [client.writeKv('guest', 'k', 'v', '2026-12-20T00:00:00.000Z'), 'kv-write'],
      [
        client.appendTuningLedger({
          id: 't',
          createdAt: 'c',
          actor: 'user',
          reason: 'r',
          diffs: [],
        }),
        'tuning-ledger-append',
      ],
      [
        client.upsertMute({ topic: 't', scope: 'guest', createdAt: 'c', expiresAt: null }),
        'mute-upsert',
      ],
    ];
    for (const [p, type] of writes) {
      const msg = posted.find((m) => (m as { type: string }).type === type) as
        | { id: number }
        | undefined;
      expect(msg).toBeDefined();
      stub.onmessage?.({ data: { id: msg?.id ?? -1, result: { ok: true } } } as MessageEvent<{
        id: number;
        result?: unknown;
        error?: string;
      }>);
      await expect(p).resolves.toBeUndefined();
    }
  });

  it('a worker-side validation error rejects the typed method', async () => {
    const { stub, posted } = makeWorkerStub();
    const client = createDbClient(stub as unknown as Worker);
    const p = client.readKv('guest', 'BAD KEY');
    const last = posted[posted.length - 1] as { id: number };
    stub.onmessage?.({
      data: { id: last.id, error: 'invalid kv-read payload' },
    } as MessageEvent<{ id: number; result?: unknown; error?: string }>);
    await expect(p).rejects.toThrowError('invalid kv-read payload');
  });
});
