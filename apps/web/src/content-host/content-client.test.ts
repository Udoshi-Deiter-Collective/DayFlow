import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type ContentClient,
  type ContentClientDeps,
  createContentClient,
  type WorkerLike,
} from './content-client';
import type { ContentWorkerMessage, ContentWorkerRequest } from './content-protocol';

/** Let queued microtasks (lock grants, channel deliveries) finish. */
const settle = async (): Promise<void> => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

/** One origin: a single exclusive lock, a shared channel, and the workers its tabs started. */
const createOrigin = () => {
  const channels = new Set<{ onmessage: ((e: MessageEvent) => void) | null }>();
  const workers: (WorkerLike & { sent: ContentWorkerRequest[]; dead: boolean })[] = [];
  let held = false;
  const queue: (() => void)[] = [];

  const request = (_name: string, options: LockOptions, cb: (l: unknown) => unknown) =>
    new Promise((resolve, reject) => {
      const grant = (): void => {
        held = true;
        Promise.resolve(cb({})).then(() => {
          held = false;
          queue.shift()?.();
          resolve(undefined);
        });
      };
      if (!held) grant();
      else if (options.ifAvailable) resolve(cb(null));
      else {
        queue.push(grant);
        options.signal?.addEventListener('abort', () => {
          const i = queue.indexOf(grant);
          if (i >= 0) queue.splice(i, 1);
          reject(new Error('AbortError'));
        });
      }
    });

  const broadcast = (from: unknown, data: unknown): void => {
    for (const c of channels) {
      if (c !== from) queueMicrotask(() => c.onmessage?.({ data } as MessageEvent));
    }
  };

  const deps = (over: Partial<ContentClientDeps> = {}): ContentClientDeps => ({
    locks: { request } as unknown as NonNullable<ContentClientDeps['locks']>,
    openChannel: () => {
      const c = {
        onmessage: null as ((e: MessageEvent) => void) | null,
        postMessage: (data: unknown) => broadcast(c, data),
        close: () => {
          channels.delete(c);
        },
      };
      channels.add(c);
      return c;
    },
    createWorker: () => {
      const w = {
        onmessage: null,
        onerror: null,
        sent: [] as ContentWorkerRequest[],
        dead: false,
        postMessage: (m: ContentWorkerRequest) => {
          w.sent.push(m);
        },
        terminate: () => {
          w.dead = true;
        },
      };
      workers.push(w);
      return w;
    },
    ...over,
  });
  const say = (i: number, m: ContentWorkerMessage): void =>
    workers[i]?.onmessage?.({ data: m } as MessageEvent<ContentWorkerMessage>);
  const reply = (i: number, result: unknown): void => {
    const last = workers[i]?.sent.at(-1);
    if (last !== undefined) say(i, { t: 'res', id: last.id, result });
  };
  return { deps, workers, say, reply, broadcast };
};

describe('content client', () => {
  let origin: ReturnType<typeof createOrigin>;
  const open: ContentClient[] = [];
  const tab = async (over: Partial<ContentClientDeps> = {}): Promise<ContentClient> => {
    const c = createContentClient(origin.deps(over));
    open.push(c);
    await settle();
    return c;
  };

  beforeEach(() => {
    vi.useFakeTimers();
    origin = createOrigin();
  });
  afterEach(() => {
    for (const c of open.splice(0)) c.dispose();
    vi.useRealTimers();
  });

  it('calls the worker directly from the owning tab', async () => {
    const a = await tab();
    origin.say(0, { t: 'ready' });
    expect(a.status()).toBe('ready');
    const p = a.request('tasks-list', { scope: 'guest' });
    expect(origin.workers[0]?.sent[0]).toMatchObject({ type: 'tasks-list' });
    origin.reply(0, ['x']);
    await expect(p).resolves.toEqual(['x']);
  });

  it('says when everything asked for is done, and whether it worked', async () => {
    const a = createContentClient(origin.deps());
    open.push(a);
    await settle();
    origin.say(0, { t: 'ready' });
    await expect(a.settled()).resolves.toBe(true);

    let done: boolean | null = null;
    const saved = a.request('task-mutate', { scope: 'guest' });
    void a.settled().then((ok) => {
      done = ok;
    });
    await settle();
    expect(done).toBeNull();
    origin.reply(0, {});
    await saved;
    await settle();
    expect(done).toBe(true);

    const lost = a.request('task-mutate', { scope: 'guest' });
    const outcome = a.settled();
    origin.say(0, { t: 'res', id: origin.workers[0]?.sent.at(-1)?.id ?? '', error: 'disk full' });
    await expect(lost).rejects.toThrow('disk full');
    await expect(outcome).resolves.toBe(false);
    await expect(a.settled()).resolves.toBe(true);
  });

  it('answers a second tab over the channel with one worker for the origin', async () => {
    await tab();
    origin.say(0, { t: 'ready' });
    const b = await tab();
    expect(origin.workers).toHaveLength(1);
    expect(b.status()).toBe('ready');
    const ok = b.request('tasks-list', { scope: 'guest' });
    await settle();
    origin.reply(0, [1]);
    await expect(ok).resolves.toEqual([1]);

    const bad = b.request('tasks-list', { scope: 'guest' });
    await settle();
    origin.say(0, { t: 'res', id: origin.workers[0]?.sent.at(-1)?.id ?? '', error: 'nope' });
    await expect(bad).rejects.toThrow('nope');
  });

  it('resends an unanswered write, unchanged, when its tab becomes the owner', async () => {
    const a = await tab();
    origin.say(0, { t: 'ready' });
    const b = await tab();
    const payload = { opId: 'op-1', scope: 'guest', command: {} };
    const p = b.request('task-mutate', payload);
    await settle();
    a.dispose();
    await settle();
    expect(origin.workers[0]?.dead).toBe(true);
    expect(origin.workers[1]?.sent).toMatchObject([{ type: 'task-mutate', payload }]);
    origin.say(1, { t: 'ready' });
    origin.reply(1, 'done');
    await expect(p).resolves.toBe('done');
  });

  it('resends to a new owner from a tab that stays a follower', async () => {
    const a = await tab();
    await tab();
    const c = await tab();
    const p = c.request('tasks-list', { scope: 'guest' });
    await settle();
    a.dispose();
    await settle();
    origin.reply(1, 'from b');
    await expect(p).resolves.toBe('from b');
  });

  it('rejects a follower request that gets no reply in 5 seconds', async () => {
    await tab();
    const b = await tab();
    const p = b.request('tasks-list', { scope: 'guest' });
    const rejected = expect(p).rejects.toThrow('did not answer');
    await vi.advanceTimersByTimeAsync(5_000);
    await rejected;
  });

  it('ignores malformed and unknown channel messages', async () => {
    await tab();
    for (const m of [null, 1, {}, { t: 'req' }, { t: 'req', from: 'x', id: '1', type: 'drop' }]) {
      origin.broadcast(null, m);
    }
    await settle();
    expect(origin.workers[0]?.sent).toEqual([]);
  });

  it('tells every tab about a write, and nobody about a read', async () => {
    const a = await tab();
    origin.say(0, { t: 'ready' });
    const b = await tab();
    const seen: string[] = [];
    a.subscribe((c) => c !== 'status' && seen.push(`a:${c.scope}:${c.topic}`));
    b.subscribe((c) => c !== 'status' && seen.push(`b:${c.scope}:${c.topic}`));
    void b.request('task-mutate', { scope: 'guest' });
    await settle();
    origin.reply(0, {});
    void a.request('tasks-list', { scope: 'guest' });
    origin.reply(0, []);
    void a.request('scope-adopt', { from: 'guest', to: 'acct' });
    origin.reply(0, {});
    await settle();
    const adopted = ['acct:pages', 'acct:tasks', 'guest:pages', 'guest:tasks', 'guest:tasks'];
    expect(seen.sort()).toEqual(['a', 'b'].flatMap((t) => adopted.map((c) => `${t}:${c}`)));
  });

  it('announces a body save by page, and the page list only when a record changed', async () => {
    const a = await tab();
    origin.say(0, { t: 'ready' });
    const seen: unknown[] = [];
    a.subscribe((c) => seen.push(c));
    void a.request('page-update', { scope: 'guest', id: 'p1' });
    origin.reply(0, { recordChanged: false });
    expect(seen).toEqual([{ scope: 'guest', topic: 'body', id: 'p1' }]);
    seen.length = 0;
    void a.request('page-update', { scope: 'guest', id: 'p1' });
    origin.reply(0, { recordChanged: false, movedTo: 'acct' });
    expect(seen).toEqual([{ scope: 'acct', topic: 'body', id: 'p1' }]);
    seen.length = 0;
    void a.request('page-update', { scope: 'guest', id: 'p1' });
    origin.reply(0, { recordChanged: true });
    expect(seen.at(-1)).toEqual({ scope: 'guest', topic: 'pages', id: null });
  });

  it('reads an announcement from an older tab as tasks, and drops an unknown topic', async () => {
    const a = await tab();
    const seen: unknown[] = [];
    a.subscribe((c) => seen.push(c));
    origin.broadcast(null, { t: 'changed', scope: 'guest' });
    origin.broadcast(null, { t: 'changed', scope: 'guest', topic: 'evil', id: null });
    await settle();
    expect(seen).toEqual([{ scope: 'guest', topic: 'tasks', id: null }]);
  });

  it('reports a database that cannot open, in every tab', async () => {
    const a = await tab();
    const b = await tab();
    const waiting = a.request('tasks-list', { scope: 'guest' });
    const rejected = expect(waiting).rejects.toThrow('blocked');
    origin.say(0, { t: 'failed', message: 'blocked' });
    await rejected;
    await settle();
    expect([a.status(), b.status()]).toEqual(['unavailable', 'unavailable']);
    await expect(a.request('tasks-list', { scope: 'guest' })).rejects.toThrow();
  });

  it('fails requests instead of hanging when the lock cannot be requested', async () => {
    const locks = { request: () => Promise.reject(new Error('denied')) };
    const c = createContentClient(origin.deps({ locks: locks as never }));
    open.push(c);
    await expect(c.request('tasks-list', { scope: 'guest' })).rejects.toThrow('denied');
    await expect(c.request('tasks-list', { scope: 'guest' })).rejects.toThrow('denied');
    expect(c.status()).toBe('unavailable');
  });

  it('opens the worker directly when the browser has no Web Locks', async () => {
    const { locks: _none, ...noLocks } = origin.deps();
    const c = createContentClient(noLocks);
    open.push(c);
    await settle();
    expect(origin.workers).toHaveLength(1);
  });
});
