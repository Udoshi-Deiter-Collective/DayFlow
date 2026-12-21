/**
 * "Show the calm shelf" requests (`board:shelf-show`, D-16). The handler only raises a request;
 * whichever view is mounted takes it: the grid's `CalmShelf` expands and focuses its heading, and
 * in Orbit view `WorkspaceApp` focuses the first node on the dimmed shelf ring. No DOM queries in
 * the handler, and no React import here, so the action handlers stay in the workspace chunk
 * without pulling the lazily loaded grid in.
 *
 * A request is taken at most once and expires after `SHELF_FOCUS_TTL_MS`, so a view that mounts
 * much later (another route, a slow chunk) never steals focus for a stale click.
 */

export const SHELF_FOCUS_TTL_MS = 5_000;

export interface ShelfFocusStore {
  /** Raise a request (the handler). */
  request(now?: number): void;
  /** True while an untaken request is younger than the TTL. */
  pending(now?: number): boolean;
  /** Take the pending request; true exactly once per request. */
  take(now?: number): boolean;
  subscribe(listener: () => void): () => void;
  /** The request sequence number; changes on every request. */
  getSnapshot(): number;
}

export const createShelfFocusStore = (ttlMs = SHELF_FOCUS_TTL_MS): ShelfFocusStore => {
  let seq = 0;
  let taken = 0;
  let requestedAt = 0;
  const listeners = new Set<() => void>();

  const pending = (now = Date.now()): boolean => seq > taken && now - requestedAt <= ttlMs;

  return {
    request(now = Date.now()) {
      seq += 1;
      requestedAt = now;
      for (const listener of [...listeners]) listener();
    },
    pending,
    take(now = Date.now()) {
      if (!pending(now)) return false;
      taken = seq;
      return true;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot: () => seq,
  };
};

/** The workspace's one store. */
export const shelfFocusRequest: ShelfFocusStore = createShelfFocusStore();
