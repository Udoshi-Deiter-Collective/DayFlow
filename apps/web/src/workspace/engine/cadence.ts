/**
 * Tick cadence (BOARD-02 / ENGINE.md Stage 4 §3): 30 s while the board is visible and the user is
 * active, 60 s once idle, 300 s while hidden. The interval is chosen when each tick COMPLETES, from
 * the state at that moment, so a tab that goes hidden slows on its next tick. A tick that takes more
 * than half of the interval it ran under doubles the interval (capped at 300 s) until a fast tick
 * resets it, and a failed tick counts as an overrun (T-05-11-01). Ticks never overlap: the next one
 * is scheduled only after the current one settles.
 *
 * `requestSoon()` (new data arrived, the app foregrounded) pulls the next tick forward to no earlier
 * than 2 s after the last tick ended; repeated calls coalesce onto the same single timer, and a call
 * made while a tick is in flight queues exactly one follow-up. The wiring (05-13) calls it from the
 * feed bridge's `onIngested` and on `visibilitychange → visible`, so a hidden 300 s timer never
 * delays a returning user.
 *
 * Clock and timers are injected; nothing here reads an ambient clock.
 */

export const TICK_VISIBLE_MS = 30_000;
export const TICK_IDLE_MS = 60_000;
export const TICK_HIDDEN_MS = 300_000;
export const INGEST_DEBOUNCE_MS = 2_000;
/** No pointer/key/scroll activity for this long reads as idle. [ASSUMED] */
export const IDLE_AFTER_MS = 120_000;
/** A tick slower than this fraction of its interval is an overrun. */
const OVERRUN_FRACTION = 0.5;
/** Bound on the backoff factor; the interval itself is capped at TICK_HIDDEN_MS. */
const MAX_BACKOFF_FACTOR = 16;

export interface TickCadenceDeps {
  /** Run one tick; resolves with how long it took (ms). */
  readonly run: () => Promise<number>;
  readonly now: () => number;
  readonly setTimer: (fn: () => void, ms: number) => unknown;
  readonly clearTimer: (h: unknown) => void;
  readonly isHidden: () => boolean;
  readonly lastActivityAt: () => number;
}

export interface TickCadence {
  /** Begin ticking; the first tick runs at once. A second call while running is a no-op. */
  start(): void;
  requestSoon(): void;
  stop(): void;
  currentIntervalMs(): number;
}

export const createTickCadence = (deps: TickCadenceDeps): TickCadence => {
  let running = false;
  let inFlight = false;
  let soonPending = false;
  let backoff = 1;
  let timer: unknown = null;
  let dueAt = Number.POSITIVE_INFINITY;
  let lastEndAt = Number.NEGATIVE_INFINITY;

  const baseIntervalMs = (): number => {
    if (deps.isHidden()) return TICK_HIDDEN_MS;
    return deps.now() - deps.lastActivityAt() > IDLE_AFTER_MS ? TICK_IDLE_MS : TICK_VISIBLE_MS;
  };

  const currentIntervalMs = (): number => Math.min(baseIntervalMs() * backoff, TICK_HIDDEN_MS);

  const clear = (): void => {
    if (timer !== null) deps.clearTimer(timer);
    timer = null;
    dueAt = Number.POSITIVE_INFINITY;
  };

  const schedule = (delayMs: number): void => {
    clear();
    const delay = Math.max(0, delayMs);
    dueAt = deps.now() + delay;
    timer = deps.setTimer(() => {
      timer = null;
      dueAt = Number.POSITIVE_INFINITY;
      void tick();
    }, delay);
  };

  const tick = async (): Promise<void> => {
    if (!running || inFlight) return;
    inFlight = true;
    const interval = currentIntervalMs();
    let duration: number;
    try {
      duration = await deps.run();
    } catch {
      // A failed tick is treated as an overrun: back off rather than hammer a failing engine.
      duration = interval;
    }
    inFlight = false;
    lastEndAt = deps.now();
    backoff =
      duration > interval * OVERRUN_FRACTION ? Math.min(backoff * 2, MAX_BACKOFF_FACTOR) : 1;
    if (!running) return;
    const next = currentIntervalMs();
    schedule(soonPending ? Math.min(INGEST_DEBOUNCE_MS, next) : next);
    soonPending = false;
  };

  return {
    start: () => {
      if (running) return;
      running = true;
      schedule(0);
    },
    requestSoon: () => {
      if (!running) return;
      if (inFlight) {
        soonPending = true;
        return;
      }
      const target = Math.max(deps.now(), lastEndAt + INGEST_DEBOUNCE_MS);
      if (target < dueAt) schedule(target - deps.now());
    },
    stop: () => {
      running = false;
      soonPending = false;
      clear();
    },
    currentIntervalMs,
  };
};
