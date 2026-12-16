import { defineConfig } from 'vitest/config';

// biome-ignore lint/style/noDefaultExport: vitest's config loader resolves only a default export
export default defineConfig({
  test: {
    name: 'core',
    include: ['src/**/*.test.ts'],
    environment: 'node',
    // QUAL-03 / WH-130 branch-coverage gate. The five engine directories
    // (salience, layout, baseline, rules, tuning) must each reach >=95% branch — plus
    // functions/lines/statements — coverage. This is a hard build step, not advisory.
    //
    // ENFORCEMENT NOTE (vitest 5.1.2 projects model, verified 2026-12-16): coverage is a
    // ROOT-level concern. When the suite runs via the root `projects: [...]` composition
    // (`vitest run --project core --coverage`), vitest reads the coverage config from the ROOT
    // vitest.config.ts, NOT from this per-project file — a per-project `coverage.thresholds`
    // declared here does not gate the run (proven: a deliberate 100% threshold on the 83%-branch
    // baseline still exits 0 via `--project core`). This plan (04-01) is scoped NOT to edit the
    // root config, so this block stands as the VERSION-CONTROLLED SOURCE OF TRUTH for the five
    // thresholds the gate must enforce. 04-06 owns flipping on real enforcement by wiring these
    // five per-directory thresholds into the root vitest.config.ts coverage block once salience/
    // layout/rules/tuning each carry their tests (at 04-01, baseline/ is the only gated directory
    // that has source+tests; baseline/compute.ts currently sits at 83% branch, so even if these
    // thresholds were live they must not be activated on baseline until its branch tests are
    // completed — tracked for 04-06).
    //
    // All five threshold rows are declared (never deleted) so the gate can never be silently
    // dropped (T-04-02). The four non-baseline directories are TODO-marked because their source
    // and/or tests land in Waves 2–4.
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
        // TODO(04-06): activate (root-wire) once salience/layout/rules/tuning carry tests and
        // baseline/compute.ts reaches 95% branch. Rows are retained so the five-directory gate is
        // fully declared.
        'src/salience/**': { branches: 95, functions: 95, lines: 95, statements: 95 },
        'src/layout/**': { branches: 95, functions: 95, lines: 95, statements: 95 },
        'src/baseline/**': { branches: 95, functions: 95, lines: 95, statements: 95 },
        'src/rules/**': { branches: 95, functions: 95, lines: 95, statements: 95 },
        'src/tuning/**': { branches: 95, functions: 95, lines: 95, statements: 95 },
      },
    },
  },
});
