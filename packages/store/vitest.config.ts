import { defineConfig } from 'vitest/config';

// TEST-SQLITE STRATEGY (02-RESEARCH Pitfall 2 / A3): store SQL round-trip tests use Node 22's
// built-in `node:sqlite` (DatabaseSync). It needs NO new dependency and NO onlyBuiltDependencies
// allowlist entry, so the empty supply-chain allowlist from Phase 1 is preserved — we deliberately
// do NOT add better-sqlite3 (which has a native install script). The browser opfs-sahpool VFS path
// is exercised separately in Playwright inside the pinned container, not here.

// biome-ignore lint/style/noDefaultExport: vitest's config loader resolves only a default export
export default defineConfig({
  test: { name: 'store', include: ['src/**/*.test.ts'], environment: 'node' },
});
