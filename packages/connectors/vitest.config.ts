import { defineConfig } from 'vitest/config';

// Connectors run their six-fixture golden-and-failure matrix in Node (fast-xml-parser and ical.js
// are isomorphic, so the same normalizer runs in Node tests and the browser host). The per-connector
// `--connector=<name>` filter documented in TESTING.md is a vitest `-t <name>` testNamePattern the
// 02-03 executor passes through to this project.

// biome-ignore lint/style/noDefaultExport: vitest's config loader resolves only a default export
export default defineConfig({
  test: { name: 'connectors', include: ['src/**/*.test.ts'], environment: 'node' },
});
