import { defineConfig } from 'vitest/config';

// biome-ignore lint/style/noDefaultExport: vitest's config loader resolves only a default export
export default defineConfig({
  test: {
    // Glob, not a literal path: a wildcard that matches nothing is tolerated, so plans 02 and 03
    // add their own project config without ever editing this file. A literal non-existent path
    // here would break config resolution (verified against vitest 5.1.2). The `apps/*` glob is the
    // store-host unit suite (02-04): transport/url-guard/circuit-breaker/scheduler/ingest, all
    // Node-testable with injected ports — the opfs-sahpool DB worker path is a Playwright test (02-05).
    projects: [
      'packages/*/vitest.config.ts',
      'tools/*/vitest.config.ts',
      'apps/*/vitest.config.ts',
    ],
    coverage: {
      provider: 'v8',
      reporter: ['text-summary', 'json-summary', 'lcov'],
      reportsDirectory: './coverage',
    },
  },
});
