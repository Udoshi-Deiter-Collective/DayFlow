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
      'services/*/vitest.config.ts',
    ],
    // QUAL-03 / WH-130 branch-coverage gate — ROOT-WIRED (04-06). In vitest 5.1.2's projects model
    // coverage is a ROOT concern: when the suite runs via `--project core --coverage` (the CI `unit`
    // job + the acceptance command `pnpm --filter @widgethub/core test -- --run --coverage`), vitest
    // reads thresholds from THIS root config, not the per-project one. These five per-directory
    // thresholds therefore GATE the build here (exit 1 on any directory below 95% branch/functions/
    // lines/statements). The identical rows are also declared in packages/core/vitest.config.ts as
    // the co-located source of truth; both are kept in sync and neither may be silently dropped
    // (T-04-02 / T-04-24). Unreachable defensive guards carry documented `/* v8 ignore */` pragmas.
    coverage: {
      provider: 'v8',
      reporter: ['text-summary', 'json-summary', 'lcov'],
      reportsDirectory: './coverage',
      thresholds: {
        'packages/core/src/salience/**': { branches: 95, functions: 95, lines: 95, statements: 95 },
        'packages/core/src/layout/**': { branches: 95, functions: 95, lines: 95, statements: 95 },
        'packages/core/src/baseline/**': { branches: 95, functions: 95, lines: 95, statements: 95 },
        'packages/core/src/rules/**': { branches: 95, functions: 95, lines: 95, statements: 95 },
        'packages/core/src/tuning/**': { branches: 95, functions: 95, lines: 95, statements: 95 },
      },
    },
  },
});
