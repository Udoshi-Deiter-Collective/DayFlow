import { defineConfig } from 'vitest/config';

// The store-host units (transport, url-guard, circuit-breaker, scheduler, ingest) are Node-testable:
// they are DOM-free except for a mocked `fetch`, and they inject every port (clock, rng, dbClient,
// transport). The real opfs-sahpool DB worker path (db-worker.ts) needs a browser and is exercised
// by the inspector Playwright test in 02-05, NOT here — so db-worker.ts is excluded below to keep
// this project a fast Node unit suite with no sqlite-wasm/OPFS load.

// biome-ignore lint/style/noDefaultExport: vitest's config loader resolves only a default export
export default defineConfig({
  test: {
    name: 'web',
    include: ['src/**/*.test.ts', '*.test.ts'],
    exclude: ['src/store-host/db-worker.ts', 'src/content-host/content-worker.ts'],
    environment: 'node',
  },
});
