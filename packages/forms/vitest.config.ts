import { defineConfig } from 'vitest/config';

// biome-ignore lint/style/noDefaultExport: vitest's config loader resolves only a default export
export default defineConfig({
  test: { name: 'forms', include: ['src/**/*.test.ts'], environment: 'node' },
});
