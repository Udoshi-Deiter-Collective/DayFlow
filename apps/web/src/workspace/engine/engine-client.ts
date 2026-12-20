/**
 * The main-thread engine client — a typed request/response bridge to the engine worker.
 *
 * Mirrors the DB client (store-host/db-client.ts): requests carry a monotonic id, replies are
 * correlated by id, and a crashed (`onerror`), unreadable (`onmessageerror`) or silent (no reply
 * within `ENGINE_REQUEST_TIMEOUT_MS`) worker rejects EVERY pending request via `failAllPending` and
 * flips the status to `failed` (T-05-10-01). Once failed, calls reject immediately without posting,
 * so the board port (05-12) can fall back to the stub instead of hanging.
 *
 * Timers are injectable so the timeout is testable without a real clock.
 */

import type { CrossDomainRecipe, SizeTier, TuningProfile } from '@dayflow/core';
import type {
  EngineRequest,
  EngineResponse,
  EngineSnapshot,
  EngineTickRequest,
} from './protocol.js';

export const ENGINE_REQUEST_TIMEOUT_MS = 5000;

export type EngineClientStatus = 'starting' | 'live' | 'failed';

export interface EngineClient {
  readonly status: () => EngineClientStatus;
  init(seed: number, profile: TuningProfile): Promise<void>;
  tick(req: EngineTickRequest): Promise<EngineSnapshot>;
  intent(ids: readonly string[]): Promise<void>;
  setProfile(p: TuningProfile): Promise<void>;
  setRecipes(r: readonly CrossDomainRecipe[]): Promise<void>;
  restore(
    boardKey: string,
    order: readonly string[],
    tiers: Readonly<Record<string, SizeTier>>,
  ): Promise<void>;
  onStatus(listener: (s: EngineClientStatus) => void): () => void;
  dispose(): void;
}

export interface EngineClientDeps {
  readonly worker?: Worker;
  readonly setTimer?: (fn: () => void, ms: number) => unknown;
  readonly clearTimer?: (h: unknown) => void;
}

interface Pending {
  readonly resolve: (r: EngineResponse) => void;
  readonly reject: (reason: Error) => void;
  readonly timer: unknown;
}

/** A request body without its id; the client assigns the id. */
type RequestBody = EngineRequest extends infer R
  ? R extends EngineRequest
    ? Omit<R, 'id'>
    : never
  : never;

const FAILED_MESSAGE = 'engine worker failed';
const DISPOSED_MESSAGE = 'engine client disposed';

export const createEngineClient = (deps: EngineClientDeps = {}): EngineClient => {
  const w =
    deps.worker ?? new Worker(new URL('./engine-worker.ts', import.meta.url), { type: 'module' });
  const setTimer =
    deps.setTimer ?? ((fn: () => void, ms: number): unknown => globalThis.setTimeout(fn, ms));
  const clearTimer =
    deps.clearTimer ??
    ((h: unknown): void => globalThis.clearTimeout(h as ReturnType<typeof setTimeout>));

  const pending = new Map<number, Pending>();
  const listeners = new Set<(s: EngineClientStatus) => void>();
  let nextId = 1;
  let status: EngineClientStatus = 'starting';
  let disposed = false;

  const setStatus = (next: EngineClientStatus): void => {
    if (status === next) return;
    status = next;
    for (const l of [...listeners]) l(next);
  };

  /** Reject every in-flight request — a dead worker must never hang its callers. */
  const failAllPending = (message: string): void => {
    for (const entry of pending.values()) {
      clearTimer(entry.timer);
      entry.reject(new Error(message));
    }
    pending.clear();
  };

  const fail = (message: string): void => {
    if (status === 'failed' || disposed) return;
    failAllPending(message);
    setStatus('failed');
    w.terminate();
  };

  w.onmessage = (event: MessageEvent<EngineResponse>): void => {
    const res = event.data;
    const entry = pending.get(res.id);
    if (entry === undefined) return;
    pending.delete(res.id);
    clearTimer(entry.timer);
    if (res.error !== undefined) entry.reject(new Error(res.error));
    else entry.resolve(res);
  };
  w.onerror = (event: ErrorEvent): void => {
    fail(event.message !== '' ? event.message : 'engine worker crashed');
  };
  w.onmessageerror = (): void => {
    fail('engine worker sent a message that could not be read');
  };

  const request = (body: RequestBody): Promise<EngineResponse> => {
    if (disposed) return Promise.reject(new Error(DISPOSED_MESSAGE));
    if (status === 'failed') return Promise.reject(new Error(FAILED_MESSAGE));
    const id = nextId++;
    return new Promise<EngineResponse>((resolve, reject) => {
      const timer = setTimer(() => fail('engine worker timed out'), ENGINE_REQUEST_TIMEOUT_MS);
      pending.set(id, { resolve, reject, timer });
      w.postMessage({ ...body, id } as EngineRequest);
    });
  };

  const ack = async (body: RequestBody): Promise<void> => {
    await request(body);
  };

  return {
    status: () => (disposed ? 'failed' : status),
    init: async (seed, profile) => {
      try {
        await request({ type: 'init', seed, profile });
      } catch (err) {
        fail(err instanceof Error ? err.message : String(err));
        throw err;
      }
      if (status === 'starting') setStatus('live');
    },
    tick: async (req) => {
      const res = await request({ type: 'tick', req });
      if (res.snapshot === undefined) throw new Error('engine worker replied with no snapshot');
      return res.snapshot;
    },
    intent: (widgetIds) => ack({ type: 'intent', widgetIds }),
    setProfile: (profile) => ack({ type: 'profile', profile }),
    setRecipes: (recipes) => ack({ type: 'recipes', recipes }),
    restore: (boardKey, order, tiers) => ack({ type: 'restore', boardKey, order, tiers }),
    onStatus: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    dispose: () => {
      if (disposed) return;
      disposed = true;
      listeners.clear();
      failAllPending(DISPOSED_MESSAGE);
      w.onmessage = null;
      w.onerror = null;
      w.onmessageerror = null;
      w.terminate();
    },
  };
};
