import type { Page } from '@playwright/test';
import { FIXED_NOW_MS } from './routes.js';

/**
 * Install Playwright's fake clock before navigation so `Date.now()`, timers and RAF all start at a
 * known instant. The engine itself takes an injected clock; this pins the host that feeds it.
 */
export async function installClock(page: Page, startMs: number = FIXED_NOW_MS): Promise<void> {
  await page.context().addInitScript(keepRealTimers);
  await page.clock.install({ time: startMs });
  await page.addInitScript(timeEngineRepliesForReal);
}

interface RealTimers {
  readonly set: (fn: () => void, ms: number) => number;
  readonly clear: (id: number) => void;
}

/** Runs in the page before the fake clock replaces the timers. */
function keepRealTimers(): void {
  const timers: RealTimers = {
    set: window.setTimeout.bind(window),
    clear: window.clearTimeout.bind(window),
  };
  Object.assign(window, { __dfRealTimers: timers });
}

/**
 * Runs in the page. The app gives the engine worker a few seconds to answer. The worker runs in real
 * time, so a jump of the fake clock over that deadline makes a healthy engine look dead, and the
 * board falls back to its simple order. Keep the deadline, but measure it in real time too: the
 * engine client arms its timer right before it posts the request, so move that timer over.
 */
function timeEngineRepliesForReal(): void {
  const real = (window as unknown as { __dfRealTimers: RealTimers }).__dfRealTimers;
  const fakeSet = window.setTimeout.bind(window) as (fn: () => void, ms?: number) => number;
  const fakeClear = window.clearTimeout.bind(window) as (id?: number) => void;
  const moved = new Map<number, number>();
  let latest: { id: number; fn: () => void; ms: number } | null = null;

  window.setTimeout = ((fn: () => void, ms = 0) => {
    const id = fakeSet(fn, ms);
    latest = { id, fn, ms };
    return id;
  }) as typeof window.setTimeout;
  window.clearTimeout = ((id?: number) => {
    const realId = id === undefined ? undefined : moved.get(id);
    if (id === undefined || realId === undefined) return fakeClear(id);
    moved.delete(id);
    real.clear(realId);
  }) as typeof window.clearTimeout;

  const Native = window.Worker;
  window.Worker = class extends Native {
    constructor(url: string | URL, options?: WorkerOptions) {
      super(url, options);
      if (!String(url).includes('engine-worker')) return;
      const post = this.postMessage.bind(this) as (message: unknown) => void;
      this.postMessage = (message: unknown): void => {
        if (latest !== null) {
          const { id, fn, ms } = latest;
          latest = null;
          fakeClear(id);
          moved.set(id, real.set(fn, ms));
        }
        post(message);
      };
    }
  };
}

/** Advance the fake clock, firing every due timer — one call drives N engine ticks deterministically. */
export async function advanceTicks(page: Page, ms: number): Promise<void> {
  await page.clock.fastForward(ms);
}
