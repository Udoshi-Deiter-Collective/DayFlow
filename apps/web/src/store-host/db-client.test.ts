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
