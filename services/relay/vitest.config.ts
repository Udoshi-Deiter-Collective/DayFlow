import { defineConfig } from 'vitest/config';

// The files with `.pg.` share one database, and some of them claim whatever jobs they find there.
const hasDatabase = Boolean(process.env['TEST_DATABASE_MIGRATE_URL']);

export default defineConfig({
  test: {
    name: 'relay',
    include: ['src/**/*.test.ts'],
    environment: 'node',
    ...(hasDatabase ? { fileParallelism: false, testTimeout: 60_000 } : {}),
  },
});
