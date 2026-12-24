/**
 * Main-thread access to the content database from any number of tabs.
 *
 * The database allows one connection per origin, so the tab holding the Web Lock runs the worker
 * and answers the others over a BroadcastChannel. When that tab closes, the browser hands the lock
 * to the next one, and every unanswered request is sent again. That is safe because each write
 * carries an operation id that the database applies at most once.
 *
 * Channel messages are same-origin but still untrusted: anything malformed is dropped here, and the
 * worker validates every payload again before writing.
 */

import { saveBeforeReload } from '../version/unsaved';
import {
  type ContentOpType,
  type ContentWorkerMessage,
  type ContentWorkerRequest,
  isContentOpType,
  type PageSaved,
  type SyncApplied,
} from './content-protocol';

export const CONTENT_LOCK = 'dayflow-content';
export const CONTENT_CHANNEL = 'dayflow-content';
const REPLY_TIMEOUT_MS = 5_000;
/** Sync can carry a whole notebook in one request. */
const SYNC_TIMEOUT_MS = 30_000;

export type ContentStatus = 'starting' | 'ready' | 'unavailable';
export type ContentTopic = 'tasks' | 'pages' | 'body' | 'file';
export interface ContentNotice {
  readonly scope: string;
  /** What to read again. Typing in a page announces `body`, so task lists are left alone. */
  readonly topic: ContentTopic;
  /** The page, for `body`; the file, for `file`; otherwise null. */
  readonly id: string | null;
}
export type ContentChange = ContentNotice | 'status';

export interface ContentClient {
  status(): ContentStatus;
  request<T>(type: ContentOpType, payload: unknown): Promise<T>;
  subscribe(fn: (change: ContentChange) => void): () => void;
  dispose(): void;
}

/** The tab's own client, which knows everything the tab has asked for. */
export interface TabContentClient extends ContentClient {
  /** Wait for the answer to every open request. Answers whether all of them succeeded. */
  settled(): Promise<boolean>;
}

export interface WorkerLike {
  onmessage: ((e: MessageEvent<ContentWorkerMessage>) => void) | null;
  onerror: ((e: ErrorEvent) => void) | null;
  postMessage(message: ContentWorkerRequest): void;
  terminate(): void;
}

export interface ChannelLike {
  onmessage: ((e: MessageEvent) => void) | null;
  postMessage(message: unknown): void;
  close(): void;
}

export interface ContentClientDeps {
  readonly locks?: Pick<LockManager, 'request'>;
  readonly openChannel: () => ChannelLike;
  readonly createWorker: () => WorkerLike;
}

type Reply = { readonly result: unknown } | { readonly error: string };
type Settle = (reply: Reply) => void;

type ChannelMessage =
  | {
      readonly t: 'req';
      readonly from: string;
      readonly id: string;
      readonly type: ContentOpType;
      readonly payload: unknown;
    }
  | ({ readonly t: 'res'; readonly to: string; readonly id: string } & Reply)
  | ({ readonly t: 'changed' } & ContentNotice)
  | { readonly t: 'status'; readonly status: ContentStatus; readonly fresh: boolean }
  | { readonly t: 'hello' };

interface Pending {
  readonly request: ContentWorkerRequest;
  readonly settle: Settle;
  timer: ReturnType<typeof setTimeout> | null;
}

const TOPICS: ReadonlySet<unknown> = new Set<ContentTopic>(['tasks', 'pages', 'body', 'file']);
const STATUSES: ReadonlySet<unknown> = new Set<ContentStatus>(['starting', 'ready', 'unavailable']);
const isStr = (v: unknown): v is string => typeof v === 'string';

const parse = (data: unknown): ChannelMessage | null => {
  if (typeof data !== 'object' || data === null) return null;
  const raw = data as Readonly<Record<string, unknown>>;
  // A tab from before the notebook announces a scope only, and it can only have changed tasks.
  const m =
    raw['t'] === 'changed' && !('topic' in raw) ? { ...raw, topic: 'tasks', id: null } : raw;
  const ok = (): boolean => {
    switch (m['t']) {
      case 'req':
        return isStr(m['from']) && isStr(m['id']) && isContentOpType(m['type']);
      case 'res':
        return isStr(m['to']) && isStr(m['id']) && ('result' in m || isStr(m['error']));
      case 'changed':
        return isStr(m['scope']) && TOPICS.has(m['topic']) && (m['id'] === null || isStr(m['id']));
      case 'status':
        return STATUSES.has(m['status']) && typeof m['fresh'] === 'boolean';
      case 'hello':
        return true;
      default:
        return false;
    }
  };
  return ok() ? (m as unknown as ChannelMessage) : null;
};

/** What a completed request may have changed; empty for reads. */
const noticesFor = (
  type: ContentOpType,
  payload: unknown,
  result: unknown,
): readonly ContentNotice[] => {
  const p = (payload ?? {}) as Readonly<Record<string, unknown>>;
  const lists = (scope: unknown, ...topics: ContentTopic[]): readonly ContentNotice[] =>
    isStr(scope) ? topics.map((topic) => ({ scope, topic, id: null })) : [];
  switch (type) {
    case 'task-mutate':
      return lists(p['scope'], 'tasks');
    case 'page-mutate':
      return lists(p['scope'], 'pages');
    case 'page-update': {
      const { id } = p;
      const { recordChanged, movedTo } = (result ?? {}) as Partial<PageSaved>;
      const scope = movedTo ?? p['scope'];
      if (!isStr(scope) || !isStr(id)) return [];
      return [{ scope, topic: 'body', id }, ...(recordChanged ? lists(scope, 'pages') : [])];
    }
    case 'attachment-add': {
      const { scope, id } = p;
      return isStr(scope) && isStr(id) ? [{ scope, topic: 'file', id }] : [];
    }
    case 'sync-apply': {
      const { scope } = p;
      const { tasks, pages, bodies = [] } = (result ?? {}) as Partial<SyncApplied>;
      if (!isStr(scope)) return [];
      return [
        ...(tasks ? lists(scope, 'tasks') : []),
        ...(pages ? lists(scope, 'pages') : []),
        ...bodies.map((id) => ({ scope, topic: 'body' as const, id })),
      ];
    }
    case 'scope-adopt':
      return [...lists(p['from'], 'tasks', 'pages'), ...lists(p['to'], 'tasks', 'pages')];
    default:
      return [];
  }
};

/** Owners from before the notebook drop page requests, so silence has a likely cause to name. */
const silenceMessage = (type: ContentOpType): string =>
  /^(page|attachment|sync)/.test(type)
    ? 'Another DayFlow tab is out of date. Reload it, then try again.'
    : 'the tab that stores your content did not answer';

export const createContentClient = (deps: ContentClientDeps): TabContentClient => {
  const self = crypto.randomUUID();
  const channel = deps.openChannel();
  const listeners = new Set<(change: ContentChange) => void>();
  /** This tab's own unanswered requests. */
  const pending = new Map<string, Pending>();
  const outcomes = new Set<Promise<boolean>>();
  /** Owner only: what the worker is working on, for this tab and for others. */
  const working = new Map<string, Settle>();
  const abort = new AbortController();
  let role: 'undecided' | 'owner' | 'follower' = 'undecided';
  let status: ContentStatus = 'starting';
  let failure = 'content storage is unavailable';
  let worker: WorkerLike | null = null;
  let releaseLock: (() => void) | null = null;
  let disposed = false;
  let sequence = 0;

  const post = (message: ChannelMessage): void => {
    if (!disposed) channel.postMessage(message);
  };
  const emit = (change: ContentChange): void => {
    for (const fn of [...listeners]) fn(change);
  };
  const setStatus = (next: ContentStatus): void => {
    if (next === status) return;
    status = next;
    emit('status');
  };

  const finish = (id: string, reply: Reply): void => {
    const entry = pending.get(id);
    if (entry === undefined) return;
    pending.delete(id);
    if (entry.timer !== null) clearTimeout(entry.timer);
    entry.settle(reply);
  };

  const runInWorker = ({ type, payload }: ContentWorkerRequest, settle: Settle): void => {
    if (worker === null || status === 'unavailable') {
      settle({ error: failure });
      return;
    }
    const id = String(++sequence);
    working.set(id, (reply) => {
      settle(reply);
      if ('error' in reply) return;
      for (const notice of noticesFor(type, payload, reply.result)) {
        emit(notice);
        post({ t: 'changed', ...notice });
      }
    });
    worker.postMessage({ id, type, payload });
  };

  const send = (entry: Pending): void => {
    const { request } = entry;
    if (role === 'owner') {
      if (entry.timer !== null) clearTimeout(entry.timer);
      entry.timer = null;
      runInWorker(request, (reply) => finish(request.id, reply));
    } else if (role === 'follower') {
      if (entry.timer !== null) clearTimeout(entry.timer);
      entry.timer = setTimeout(
        () => finish(request.id, { error: silenceMessage(request.type) }),
        request.type.startsWith('sync') ? SYNC_TIMEOUT_MS : REPLY_TIMEOUT_MS,
      );
      post({ t: 'req', from: self, ...request });
    } else if (status === 'unavailable') {
      finish(request.id, { error: failure });
    }
  };
  const sendAll = (): void => {
    for (const entry of [...pending.values()]) send(entry);
  };

  const fail = (message: string): void => {
    failure = message;
    setStatus('unavailable');
    post({ t: 'status', status, fresh: false });
    const waiting = [...working.values()];
    working.clear();
    for (const settle of waiting) settle({ error: message });
  };

  const own = (): void => {
    role = 'owner';
    setStatus('starting');
    const w = deps.createWorker();
    worker = w;
    w.onmessage = ({ data }) => {
      if (data.t === 'failed') fail(data.message);
      else if (data.t === 'ready') {
        setStatus('ready');
        post({ t: 'status', status, fresh: false });
      } else {
        const settle = working.get(data.id);
        working.delete(data.id);
        settle?.('error' in data ? { error: data.error } : { result: data.result });
      }
    };
    w.onerror = (event) => fail(event.message || 'the content worker crashed');
    // `fresh` tells followers their requests went to an owner that is gone.
    post({ t: 'status', status, fresh: true });
    sendAll();
  };

  channel.onmessage = (event) => {
    const m = parse(event.data);
    if (m === null || disposed) return;
    if (m.t === 'changed') emit({ scope: m.scope, topic: m.topic, id: m.id });
    else if (role === 'owner') {
      if (m.t === 'hello') post({ t: 'status', status, fresh: false });
      else if (m.t === 'req') {
        const { from: to, id } = m;
        runInWorker(m, (reply) => post({ t: 'res', to, id, ...reply }));
      }
    } else if (m.t === 'res' && m.to === self) {
      finish(m.id, 'error' in m ? { error: m.error } : { result: m.result });
    } else if (m.t === 'status') {
      setStatus(m.status);
      if (m.fresh) sendAll();
    }
  };

  /** Resolves only on dispose; the browser holds the lock until then. */
  const hold = (): Promise<void> =>
    new Promise((resolve) => {
      releaseLock = resolve;
      own();
    });

  const elect = (locks: Pick<LockManager, 'request'>): void => {
    const follow = (): void => {
      role = 'follower';
      post({ t: 'hello' });
      sendAll();
      locks
        .request(CONTENT_LOCK, { signal: abort.signal }, () => (disposed ? undefined : hold()))
        .catch(() => {
          // Withdrawn by dispose(), or the page is going away: this tab simply stays a follower.
        });
    };
    locks
      .request(CONTENT_LOCK, { ifAvailable: true }, (lock) => {
        if (disposed) return undefined;
        if (lock !== null) return hold();
        follow();
        return undefined;
      })
      .catch((err: unknown) => {
        if (disposed) return;
        fail(err instanceof Error ? err.message : String(err));
        sendAll();
      });
  };

  if (deps.locks === undefined) own();
  else elect(deps.locks);

  return {
    status: () => status,
    request: <T>(type: ContentOpType, payload: unknown): Promise<T> => {
      const answer = new Promise<T>((resolve, reject) => {
        if (disposed) {
          reject(new Error('the content client is closed'));
          return;
        }
        const id = String(++sequence);
        const entry: Pending = {
          request: { id, type, payload },
          settle: (reply) =>
            'error' in reply ? reject(new Error(reply.error)) : resolve(reply.result as T),
          timer: null,
        };
        pending.set(id, entry);
        send(entry);
      });
      const outcome = answer.then(
        () => true,
        () => false,
      );
      outcomes.add(outcome);
      void outcome.then(() => outcomes.delete(outcome));
      return answer;
    },
    settled: async () => (await Promise.all(outcomes)).every(Boolean),
    subscribe: (fn) => {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    dispose: () => {
      if (disposed) return;
      disposed = true;
      abort.abort();
      worker?.terminate();
      working.clear();
      for (const id of [...pending.keys()]) finish(id, { error: 'the content client is closed' });
      listeners.clear();
      channel.onmessage = null;
      channel.close();
      releaseLock?.();
    },
  };
};

const nullChannel = (): ChannelLike => ({
  onmessage: null,
  postMessage: () => {},
  close: () => {},
});

let shared: ContentClient | null = null;

/** The tab's one content client, started on first use. */
export const contentClient = (): ContentClient => {
  if (shared !== null) return shared;
  const client = createContentClient({
    ...(navigator.locks === undefined ? {} : { locks: navigator.locks }),
    openChannel: () =>
      typeof BroadcastChannel === 'function'
        ? (new BroadcastChannel(CONTENT_CHANNEL) as ChannelLike)
        : nullChannel(),
    createWorker: () =>
      new Worker(new URL('./content-worker.ts', import.meta.url), {
        type: 'module',
      }) as unknown as WorkerLike,
  });
  saveBeforeReload(client.settled);
  shared = client;
  return client;
};
