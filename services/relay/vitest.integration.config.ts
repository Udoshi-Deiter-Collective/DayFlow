import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// Started by scripts/test-messenger-integration.mjs. The file name keeps it out of the root
// config's glob, so the default suites never need Docker.
// biome-ignore lint/style/noDefaultExport: vitest's config loader resolves only a default export
export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  test: {
    name: 'relay-integration',
    include: [
      'integration/**/*.itest.ts',
      'src/db/rls.test.ts',
      'src/db/session-revocation.test.ts',
      'src/db/sync-store.test.ts',
      'src/messenger/*.pg.test.ts',
    ],
    setupFiles: ['integration/keep-logs.ts'],
    environment: 'node',
    // All files share one Synapse, one policy stub and one database.
    fileParallelism: false,
    testTimeout: 120_000,
    hookTimeout: 120_000,
  },
});
