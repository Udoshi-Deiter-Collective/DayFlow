import { defineConfig } from 'vitest/config';

// biome-ignore lint/style/noDefaultExport: vitest's config loader resolves only a default export
export default defineConfig({
  test: {
    name: 'core',
    include: ['src/**/*.test.ts'],
    environment: 'node',
    // QUAL-03 / WH-130 branch-coverage gate — NOW LIVE (04-06). The five engine directories
    // (salience, layout, baseline, rules, tuning) must each reach >=95% branch — plus
    // functions/lines/statements — coverage. This is a hard build step, not advisory.
    //
    // ENFORCEMENT (04-06): these per-directory thresholds GATE when the core suite is run with
    // coverage directly against this project config — `vitest run --project core --coverage`
    // (exit 1 on any directory below threshold, verified 2026-12-16). The CI `unit` job runs
    // exactly that command (pnpm test:core:coverage) so a breach fails the build. All five rows
    // are declared (never deleted) so the gate can never be silently dropped (T-04-02 / T-04-24).
    // Unreachable defensive guards (e.g. the solver's negative-col / shelf-floor branches and the
    // recipe `never` exhaustiveness default) carry `/* v8 ignore */` with a documented rationale
    // rather than being faked with impossible inputs.
    coverage: {
      provider: 'v8',
      include: [
        'src/salience/**',
        'src/layout/**',
        'src/baseline/**',
        'src/rules/**',
        'src/tuning/**',
      ],
      exclude: ['**/*.test.ts', 'src/__fixtures__/**', '**/index.ts'],
      thresholds: {
        'src/salience/**': { branches: 95, functions: 95, lines: 95, statements: 95 },
        'src/layout/**': { branches: 95, functions: 95, lines: 95, statements: 95 },
        'src/baseline/**': { branches: 95, functions: 95, lines: 95, statements: 95 },
        'src/rules/**': { branches: 95, functions: 95, lines: 95, statements: 95 },
        'src/tuning/**': { branches: 95, functions: 95, lines: 95, statements: 95 },
      },
    },
  },
});
