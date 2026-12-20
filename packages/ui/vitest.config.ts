import { defineConfig } from 'vitest/config';

// Default export is what vitest's config loader resolves; biome's noDefaultExport does not flag
// *.config.ts here, so no suppression comment is needed (one would be reported as unused).
export default defineConfig({
  test: { name: 'ui', include: ['src/**/*.test.ts'], environment: 'node' },
});
