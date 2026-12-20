import type { Page } from '@playwright/test';
import { FIXED_NOW_MS } from './routes.js';

/**
 * Install Playwright's fake clock before navigation so `Date.now()`, timers and RAF all start at a
 * known instant. The engine itself takes an injected clock; this pins the host that feeds it.
 */
export async function installClock(page: Page, startMs: number = FIXED_NOW_MS): Promise<void> {
  await page.clock.install({ time: startMs });
}

/** Advance the fake clock, firing every due timer — one call drives N engine ticks deterministically. */
export async function advanceTicks(page: Page, ms: number): Promise<void> {
  await page.clock.fastForward(ms);
}
