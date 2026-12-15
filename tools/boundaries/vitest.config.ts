import { defineConfig } from 'vitest/config';

// biome-ignore lint/style/noDefaultExport: vitest's config loader resolves only a default export
export default defineConfig({
  test: {
    name: 'boundaries',
    include: ['boundary-gate.test.mjs'],
    environment: 'node',
    // depcruise with tsPreCompilationDeps on a cold run is slow; a short timeout would flake.
    testTimeout: 120_000,
  },
});
