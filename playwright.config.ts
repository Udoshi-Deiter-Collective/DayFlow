import { defineConfig, devices } from '@playwright/test';

// Two projects: `visual` (toHaveScreenshot regression) and `a11y` (axe). The project NAMES are a
// plan-01 contract — root package.json declares `test:forms` → --project=visual and `test:a11y` →
// --project=a11y. Determinism settings are load-bearing: a flaky visual gate gets disabled, and a
// disabled gate is worse than none. `retries: 0` is deliberate — a retry converts a real
// regression into an intermittent one. `timezoneId: 'UTC'` + fixed locale remove rendering drift.
export default defineConfig({
  testDir: './apps/web/e2e',
  fullyParallel: true,
  forbidOnly: !!process.env['CI'],
  retries: 0,
  // Hosted runners draw the WebGL globe in software and take several times as long per page.
  timeout: process.env['CI'] ? 90_000 : 30_000,
  reporter: [['list'], ['html', { open: 'never' }]],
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
      command: 'pnpm --filter @dayflow/web preview',
      // The preview proxies /v1 to the relay, which on some machines is the live one. Requests that a
      // closing page still sends get past the stubs, so they must lead nowhere (port 9 is closed).
      env: { VITE_RELAY_URL: 'http://127.0.0.1:9' },
      url: 'http://127.0.0.1:4173',
      reuseExistingServer: false,
      timeout: 120_000,
    },
    {
      // The messenger's screens with prepared data (apps/web/e2e/messenger-states).
      command: 'pnpm --filter @dayflow/web preview:messenger-states',
      url: 'http://127.0.0.1:4174',
      reuseExistingServer: false,
      timeout: 120_000,
    },
  ],
  use: {
    baseURL: 'http://127.0.0.1:4173',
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
