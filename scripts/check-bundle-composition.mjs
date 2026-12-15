#!/usr/bin/env node
/**
 * scripts/check-bundle-composition.mjs — the ADR-0006 / ADR-0009 defence at the BUNDLE level,
 * behind `pnpm test:bundle`.
 *
 * This is the artifact-level complement to the dependency-graph rule `no-charting-library` in
 * tools/boundary-rules.cjs. The dependency-cruiser rule catches a charting library in the import
 * graph; this script catches one that reached the shipped production bundle (e.g. via a transitive
 * dependency or a dynamic require). Threat T-05-01.
 *
 * DENYLIST SYNC: the CHARTING_LIBRARIES array below MUST stay string-identical to the denylist in
 * tools/boundary-rules.cjs `no-charting-library`. Change one, change the other. (Cross-referenced
 * there by comment.)
 *
 * Also enforces T-05-02 (Information Disclosure): no `localhost`/`127.0.0.1` baked into a
 * production artifact, and no `sourceMappingURL` pointing outside `assets/`.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIST_ASSETS = join(REPO_ROOT, 'apps', 'web', 'dist', 'assets');

// Keep STRING-IDENTICAL to tools/boundary-rules.cjs `no-charting-library`.
const CHARTING_LIBRARIES = [
  'recharts',
  'd3-scale',
  'd3-shape',
  'd3-array',
  'vega',
  'vega-lite',
  'echarts',
  'chart.js',
  'victory',
  '@nivo/',
  'plotly.js',
  'highcharts',
  'apexcharts',
];

const errors = [];

let assets = [];
try {
  assets = readdirSync(DIST_ASSETS).filter((f) => f.endsWith('.js'));
} catch (cause) {
  console.error(`FAIL: cannot read ${DIST_ASSETS} — run \`pnpm build\` first (${cause.message}).`);
  process.exit(1);
}

if (assets.length === 0) {
  console.error(`FAIL: no .js assets in ${DIST_ASSETS} — did \`pnpm build\` run?`);
  process.exit(1);
}

for (const asset of assets) {
  const source = readFileSync(join(DIST_ASSETS, asset), 'utf8');

  for (const lib of CHARTING_LIBRARIES) {
    // Match a module-path-shaped occurrence or a bare marker. `.` and `/` are literal here.
    if (
      source.includes(`node_modules/${lib}`) ||
      source.includes(`/${lib}/`) ||
      source.includes(`"${lib}"`)
    ) {
      errors.push(`banned charting library "${lib}" appears in ${asset} (ADR-0006 / ADR-0009).`);
    }
  }

  // T-05-02: a DEV-SERVER URL must not ship. A dev-server URL is a NETWORK origin pointing at the
  // loopback host — `http(s)://localhost[:port]`, `ws(s)://localhost`, `//localhost:port`, and the
  // same for 127.0.0.1. A bare `localhost` substring is NOT sufficient: upstream wasm libraries build
  // benign `file://localhost/` bases for path resolution (e.g. @sqlite.org/sqlite-wasm resolves OPFS
  // paths against `new URL(p, 'file://localhost/')`), which is a file: scheme, not a network leak.
  // Matching the network-scheme/authority form keeps the threat posture while avoiding that false
  // positive. (Surfaced in 02-05 when the opfs-sahpool worker first entered the scanned bundle.)
  const DEV_SERVER_URL_RE =
    /(?:https?|wss?):\/\/(?:localhost|127\.0\.0\.1)\b|(?:^|[^a-zA-Z])\/\/(?:localhost|127\.0\.0\.1):\d/;
  if (DEV_SERVER_URL_RE.test(source)) {
    errors.push(
      `production artifact ${asset} contains a dev-server URL (localhost / 127.0.0.1 origin) — it leaked into the bundle.`,
    );
  }

  // sourceMappingURL must point inside assets/ (a relative .map next to the chunk), never out of tree.
  const mapMatch = source.match(/\/\/#\s*sourceMappingURL=(\S+)/);
  if (mapMatch) {
    const url = mapMatch[1];
    const outOfTree =
      url.startsWith('http://') ||
      url.startsWith('https://') ||
      url.startsWith('/') ||
      url.includes('..');
    if (outOfTree) {
      errors.push(`${asset} has a sourceMappingURL pointing outside assets/: ${url}.`);
    }
  }
}

if (errors.length > 0) {
  console.error(`FAIL: ${errors.length} bundle-composition problem(s):`);
  for (const e of errors) {
    console.error(`  - ${e}`);
  }
  process.exit(1);
}

console.log(
  `Bundle composition clean: ${assets.length} asset(s) scanned, no banned library, no leaked URL, no out-of-tree sourcemap.`,
);
