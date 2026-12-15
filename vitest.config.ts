import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Glob, not a literal path: a wildcard that matches nothing is tolerated, so plans 02 and 03
    // add their own project config without ever editing this file. A literal non-existent path
    // here would break config resolution (verified against vitest 5.1.2).
    projects: ['packages/*/vitest.config.ts', 'tools/*/vitest.config.ts'],
    coverage: {
      provider: 'v8',
      reporter: ['text-summary', 'json-summary', 'lcov'],
      reportsDirectory: './coverage',
    },
  },
});
