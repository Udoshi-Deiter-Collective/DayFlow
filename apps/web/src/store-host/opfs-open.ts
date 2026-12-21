/**
 * Opening the opfs-sahpool VFS when another context may still hold its files (05-FIX-opfs-reload-handle).
 *
 * An OPFS sync access handle is exclusive. On a reload or a fast navigation, the previous document's
 * DB worker can keep the store's handles for about a second after the new document starts. The Web
 * Lock that elects the leader is freed as soon as the old document unloads, so the new leader's DB
 * worker can reach `installOpfsSAHPoolVfs` while those handles are still held. Chromium then throws
 * `NoModificationAllowedError` ("Access Handles cannot be created if there is another open Access
 * Handle…"). That contention is transient, so the open is retried with bounded exponential backoff
 * instead of failing the session to simple ordering. Any other error fails at once.
 *
 * The install options matter for safety, not only for retrying:
 * - `preserveOnInitFailure: true`: by default a failed init calls `removeVfs()`, which deletes the
 *   pool directory. If the other context released its handles in between, that would wipe the
 *   user's store. A failed attempt must only unregister the VFS and release its own handles.
 * - `forceReinitIfPreviouslyFailed: true`: sqlite-wasm caches a failed init per VFS name. Without
 *   this option, every retry in the same worker would just return the cached rejection.
 *
 * The clock and sleep are injected so the policy can be tested deterministically.
 */

/** Bounded exponential backoff: first wait, cap per wait, and total time budget. */
export interface OpfsRetryPolicy {
  readonly initialDelayMs: number;
  readonly maxDelayMs: number;
  readonly budgetMs: number;
}

/**
 * 50 ms doubling, capped at 1 s, and at most 5 s in total. The longest hold measured under load
 * (machine load ~19 on 20 cores, 6 parallel browsers) was ~1.4 s, so this budget covers it with room
 * to spare. It still fails well inside the time a user waits for the board to leave "Starting…".
 */
export const OPFS_OPEN_RETRY: OpfsRetryPolicy = {
  initialDelayMs: 50,
  maxDelayMs: 1_000,
  budgetMs: 5_000,
};

export interface RetryDeps {
  readonly now: () => number;
  readonly sleep: (ms: number) => Promise<void>;
  readonly policy?: OpfsRetryPolicy;
}

const CONTENTION_MESSAGE = /access handles? cannot be created|another open access handle/i;

/** True for the transient "another context holds this file's access handle" failure. */
export const isAccessHandleContention = (err: unknown): boolean => {
  if (typeof err !== 'object' || err === null) return false;
  const { name, message } = err as { name?: unknown; message?: unknown };
  if (name === 'NoModificationAllowedError') return true;
  return typeof message === 'string' && CONTENTION_MESSAGE.test(message);
};

/**
 * Run `attempt`, retrying only on access-handle contention, until it succeeds or the next wait would
 * exceed the policy's budget. The last contention error is rethrown unchanged.
 */
export const retryOnContention = async <T>(
  attempt: () => Promise<T>,
  deps: RetryDeps,
): Promise<T> => {
  const policy = deps.policy ?? OPFS_OPEN_RETRY;
  const startedAt = deps.now();
  let delay = policy.initialDelayMs;
  for (;;) {
    try {
      return await attempt();
    } catch (err) {
      if (!isAccessHandleContention(err)) throw err;
      if (deps.now() - startedAt + delay > policy.budgetMs) throw err;
      await deps.sleep(delay);
      delay = Math.min(delay * 2, policy.maxDelayMs);
    }
  }
};

/** The sqlite-wasm install options this module relies on (the rest keep their defaults). */
export interface SahPoolInstallOptions {
  readonly name: string;
  readonly preserveOnInitFailure: true;
  readonly forceReinitIfPreviouslyFailed: true;
}

/**
 * Install the named opfs-sahpool VFS, retrying while another context holds its access handles.
 * Every attempt uses options that keep the pool's files on failure and bypass the cached rejection.
 */
export const openSahPool = <P>(
  install: (options: SahPoolInstallOptions) => Promise<P>,
  name: string,
  deps: RetryDeps,
): Promise<P> =>
  retryOnContention(
    () => install({ name, preserveOnInitFailure: true, forceReinitIfPreviouslyFailed: true }),
    deps,
  );
