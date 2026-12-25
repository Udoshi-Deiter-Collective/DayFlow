import { defineConfig, devices } from '@playwright/test';
import {
  STATES_PORT,
  STATES_URL,
  TEST_SLOT,
  WEB_PORT,
  WEB_URL,
} from './apps/web/e2e/fixtures/slot.js';
import { slotName } from './scripts/test-slot.mjs';

// Two projects: `visual` (toHaveScreenshot regression) and `a11y` (axe). The project NAMES are a
// plan-01 contract — root package.json declares `test:forms` → --project=visual and `test:a11y` →
// --project=a11y. Determinism settings are load-bearing: a flaky visual gate gets disabled, and a
// disabled gate is worse than none. `retries: 0` is deliberate — a retry converts a real
// regression into an intermittent one. `timezoneId: 'UTC'` + fixed locale remove rendering drift.
//
// Several runs at once: give each its own DAYFLOW_TEST_SLOT, 0 to 5 (scripts/test-slot.mjs). It
// shifts both ports and gives the run its own folders for results. Slot 0 is the run without it.

// Without Vite's lock on a project, which would refuse the servers of a second slot in this folder.
// The fixed ports say when a server is there twice.
const VITE = 'pnpm --filter @dayflow/web exec vite';
const STATES = '-c e2e/messenger-states/vite.config.ts --bypass-lock';

export default defineConfig({
  testDir: './apps/web/e2e',
  outputDir: slotName(TEST_SLOT, 'test-results'),
  fullyParallel: true,
  forbidOnly: !!process.env['CI'],
  retries: 0,
  // Hosted runners draw the WebGL globe in software and take several times as long per page.
  timeout: process.env['CI'] ? 90_000 : 30_000,
  reporter: [
    ['list'],
    ['html', { open: 'never', outputFolder: slotName(TEST_SLOT, 'playwright-report') }],
  ],
  snapshotPathTemplate: '{testDir}/__screenshots__/{projectName}/{arg}{ext}',
  expect: {
    timeout: process.env['CI'] ? 15_000 : 5_000,
    toHaveScreenshot: {
      maxDiffPixelRatio: 0.001,
      animations: 'disabled',
      caret: 'hide',
      scale: 'css',
    },
  },
  // Never reused: whatever already listens there, such as an older build, would be tested in place of
  // this one without a word. Playwright stops instead and says that the port is taken.
  webServer: [
    {
      // The package's `preview` script, with the port of the slot.
      command: `${VITE} preview --port ${WEB_PORT} --strictPort --bypass-lock`,
      // The preview proxies /v1 to the relay, which on some machines is the live one. Requests that a
      // closing page still sends get past the stubs, so they must lead nowhere (port 9 is closed).
      env: { VITE_RELAY_URL: 'http://127.0.0.1:9' },
      url: WEB_URL,
      reuseExistingServer: false,
      timeout: 120_000,
    },
    {
      // The messenger's screens with prepared data (apps/web/e2e/messenger-states).
      // The package's `preview:messenger-states` script, with the port of the slot. The
      // configuration reads the slot too, for the folder that it builds into.
      command: `${VITE} build --logLevel warn ${STATES} && ${VITE} preview ${STATES} --port ${STATES_PORT}`,
      url: STATES_URL,
      reuseExistingServer: false,
      timeout: 120_000,
    },
  ],
  use: {
    baseURL: WEB_URL,
    timezoneId: 'UTC',
    locale: 'en-US',
    colorScheme: 'light',
  },
  projects: [
    {
      name: 'visual',
      testMatch: /visual\.spec\.ts/,
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1280, height: 900 },
        deviceScaleFactor: 1,
      },
    },
    {
      name: 'a11y',
      testMatch: /a11y\.spec\.ts/,
      use: { ...devices['Desktop Chrome'] },
    },
  ],
});
