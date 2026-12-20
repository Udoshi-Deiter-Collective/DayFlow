/**
 * Feed bridge (BOARD-03 / D-31): desk payloads the workspace ALREADY fetched are pushed into the
 * store, so there is no second network poll — this module performs no network I/O at all. The
 * wiring site (05-13) supplies `ingest = (g) => ingestNewsGroups({ db, clock, rng }, g)`; the
 * normalizer behind it validates and caps the payload.
 *
 * Fixed-window debounce: the first `push` opens a 2 s window, later pushes inside it only replace
 * the payload, and the window closes with ONE ingest of the latest groups (a steady stream of pushes
 * cannot starve the ingest). At most one ingest is in flight; a window that closes during one is
 * carried over and runs after it settles (T-05-11-02). Errors — from the ingest or a listener — are
 * caught and surfaced through `onError`, never thrown into the caller. `onIngested` fires only when
 * something new was stored; the cadence uses it to `requestSoon()`.
 */

import { INGEST_DEBOUNCE_MS } from './cadence';

export interface FeedBridge {
  push(groups: unknown): void;
  onIngested(fn: (inserted: number) => void): () => void;
  onError(fn: (message: string) => void): () => void;
  dispose(): void;
}

export interface FeedBridgeDeps {
  readonly ingest: (groups: unknown) => Promise<{ inserted: number }>;
  readonly setTimer: (fn: () => void, ms: number) => unknown;
  readonly clearTimer: (h: unknown) => void;
  readonly debounceMs?: number;
}

const messageOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));

export const createFeedBridge = (deps: FeedBridgeDeps): FeedBridge => {
  const debounceMs = deps.debounceMs ?? INGEST_DEBOUNCE_MS;
  const ingestedListeners = new Set<(inserted: number) => void>();
  const errorListeners = new Set<(message: string) => void>();
  let timer: unknown = null;
  let hasPending = false;
  let pending: unknown = null;
  let inFlight = false;
  let disposed = false;

  const reportError = (message: string): void => {
    for (const fn of [...errorListeners]) {
      try {
        fn(message);
      } catch {
        // An error listener that throws has nowhere further to report; drop it on the floor.
      }
    }
  };

  const notifyIngested = (inserted: number): void => {
    for (const fn of [...ingestedListeners]) {
      try {
        fn(inserted);
      } catch (err) {
        reportError(messageOf(err));
      }
    }
  };

  const arm = (): void => {
    if (timer !== null || disposed) return;
    timer = deps.setTimer(() => {
      timer = null;
      void flushPending();
    }, debounceMs);
  };

  const flushPending = async (): Promise<void> => {
    if (disposed || !hasPending || inFlight) return;
    const groups = pending;
    hasPending = false;
    pending = null;
    inFlight = true;
    try {
      const { inserted } = await deps.ingest(groups);
      if (!disposed && inserted > 0) notifyIngested(inserted);
    } catch (err) {
      if (!disposed) reportError(messageOf(err));
    } finally {
      inFlight = false;
      // A window that closed while this ingest ran is carried over to a fresh debounce.
      if (hasPending) arm();
    }
  };

  return {
    push: (groups) => {
      if (disposed) return;
      pending = groups;
      hasPending = true;
      arm();
    },
    onIngested: (fn) => {
      ingestedListeners.add(fn);
      return () => {
        ingestedListeners.delete(fn);
      };
    },
    onError: (fn) => {
      errorListeners.add(fn);
      return () => {
        errorListeners.delete(fn);
      };
    },
    dispose: () => {
      disposed = true;
      if (timer !== null) deps.clearTimer(timer);
      timer = null;
      hasPending = false;
      pending = null;
      ingestedListeners.clear();
      errorListeners.clear();
    },
  };
};
