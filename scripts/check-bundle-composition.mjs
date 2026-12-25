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
 *
 * 05-26 (TUNE-03 ~0 KB): the Phase 5 lazy surfaces (Tune drawer, studio and quick popover, command
 * palette, widget spread, grid, Why overlay and popover) must stay their own chunks, out of the main
 * bundle and the workspace chunk.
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

// --- Phase 5 lazy surfaces (TUNE-03 ~0 KB) ------------------------------------------------------
// The Tune drawer/studio/quick popover, the command palette, the widget spread, the grid and the Why
// overlay/popover are React.lazy chunks: none of them may cost the boot path anything. For each
// surface: exactly one chunk named after it exists, its marker (a class name only that component
// renders) is in that chunk, and the marker is in neither the main bundle nor the workspace chunk.
// The main bundle must also not carry the surfaces' own words.
const LAZY_SURFACES = [
  { name: 'TuneDrawer', marker: 'df-tune-grid' },
  { name: 'TuneStudio', marker: 'df-tune-schedule__row' },
  { name: 'TuneQuickPopover', marker: 'df-tune-quick__row' },
  { name: 'CommandPalette', marker: 'df-ws-palette__option' },
  { name: 'WidgetSpread', marker: 'df-spread__stories' },
  { name: 'BoardGrid', marker: 'df-grid__empty' },
  { name: 'WhyOverlay', marker: 'df-why-overlay__list' },
  { name: 'WhyPopover', marker: 'df-why-popover__body' },
  { name: 'HubTasksTab', marker: 'df-tasks__quick-add' },
  { name: 'HubNotebookTab', marker: 'df-notebook__tree' },
  { name: 'pageMarkdown', marker: 'Missing page' },
  { name: 'zip', marker: 'too much to put in one ZIP file' },
  { name: 'openItemNote', marker: 'Open the event' },
  { name: 'ReminderHost', marker: 'df-reminder__actions' },
  { name: 'SyncHost', marker: 'argon2id-m65536-t3-p4' },
  { name: 'SyncDialog', marker: 'df-sync__code' },
  { name: 'AuthenticatorSetup', marker: 'df-setup__codes' },
  { name: 'SignOutGuard', marker: 'Do you have your recovery key?' },
  { name: 'MessengerNotices', marker: 'df-msg-notice__actions' },
];
const MAIN_FORBIDDEN_TEXT = ['Tuning Studio', 'Command palette', 'Chronotype'];

const chunkFor = (name) =>
  assets.filter((a) => new RegExp(`^(?:chunk-)?${name}-[A-Za-z0-9_-]+\\.js$`).test(a));
const read = (asset) => readFileSync(join(DIST_ASSETS, asset), 'utf8');

const mains = assets.filter((a) => /^main-[A-Za-z0-9_-]+\.js$/.test(a));
const workspaces = chunkFor('WorkspaceApp');
if (mains.length !== 1) errors.push(`expected exactly one main-*.js, found ${mains.length}.`);
if (workspaces.length !== 1) {
  errors.push(`expected exactly one WorkspaceApp chunk, found ${workspaces.length}.`);
}
const bootPath = [...mains, ...workspaces].map((asset) => ({ asset, source: read(asset) }));
let lazyChecked = 0;

for (const { name, marker } of LAZY_SURFACES) {
  const chunks = chunkFor(name);
  if (chunks.length !== 1) {
    errors.push(
      `lazy surface ${name}: expected exactly one ${name}-*.js chunk, found ${chunks.length} (it was inlined into another chunk or split twice).`,
    );
    continue;
  }
  if (!read(chunks[0]).includes(marker)) {
    errors.push(`lazy surface ${name}: its marker "${marker}" is not in ${chunks[0]}.`);
    continue;
  }
  for (const { asset, source } of bootPath) {
    if (source.includes(marker)) {
      errors.push(`lazy surface ${name} leaked into ${asset} (marker "${marker}").`);
    }
  }
  lazyChecked += 1;
}

// The content worker reads page bodies without the editor; an import slip would add ~190 KB to it.
const contentWorkers = assets.filter((a) => /^content-worker-[A-Za-z0-9_-]+\.js$/.test(a));
if (contentWorkers.length !== 1) {
  errors.push(`expected exactly one content-worker-*.js, found ${contentWorkers.length}.`);
}
for (const asset of contentWorkers) {
  if (/prosemirror|tiptap/i.test(read(asset))) errors.push(`editor code leaked into ${asset}.`);
}

// The Matrix SDK and its crypto loader: only in their own two chunks, and nothing that the app loads
// at its start imports those (D-05). `main` and the workspace chunk hold no messenger logic (D-37).
const SDK_CHUNKS = [
  { name: 'client', marker: 'm.megolm.v1.aes-sha2' },
  { name: 'rust-crypto', marker: 'matrix_sdk_crypto_wasm_bg' },
];
const MESSENGER_LOGIC = ['/v1/messenger/identity-check', '/v1/messenger/session', 'MESSENGER_'];

/** Every asset loaded with `entry`: itself and its static imports, all the way down. */
const staticClosure = (entry, seen = new Set()) => {
  if (seen.has(entry)) return seen;
  seen.add(entry);
  for (const [, next] of read(entry).matchAll(/(?:from|import)\s*"\.\/([^"]+\.js)"/g)) {
    staticClosure(next, seen);
  }
  return seen;
};
const loadedAtStart = new Set(bootPath.flatMap(({ asset }) => [...staticClosure(asset)]));
const sdkChunks = SDK_CHUNKS.flatMap(({ name }) => chunkFor(name));

for (const { name, marker } of SDK_CHUNKS) {
  const chunks = chunkFor(name);
  if (chunks.length !== 1) {
    errors.push(`messenger: expected exactly one ${name}-*.js chunk, found ${chunks.length}.`);
  } else if (!read(chunks[0]).includes(marker)) {
    errors.push(`messenger: the marker "${marker}" is not in ${chunks[0]}.`);
  }
  for (const asset of assets) {
    if (!sdkChunks.includes(asset) && read(asset).includes(marker)) {
      errors.push(`Matrix SDK code (marker "${marker}") leaked into ${asset}.`);
    }
  }
}
for (const asset of sdkChunks) {
  if (loadedAtStart.has(asset)) errors.push(`${asset} is loaded at the start of the app.`);
}
const wasmFiles = readdirSync(DIST_ASSETS).filter((f) => /^matrix_sdk_crypto.*\.wasm$/.test(f));
if (wasmFiles.length !== 1) {
  errors.push(`expected exactly one crypto wasm file, found ${wasmFiles.length}.`);
}
for (const { asset, source } of bootPath) {
  for (const text of MESSENGER_LOGIC) {
    if (source.includes(text)) errors.push(`messenger logic ("${text}") leaked into ${asset}.`);
  }
}

for (const { asset, source } of bootPath.filter((b) => mains.includes(b.asset))) {
  for (const text of MAIN_FORBIDDEN_TEXT) {
    if (source.includes(text)) errors.push(`"${text}" leaked into the main bundle ${asset}.`);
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
  `Bundle composition clean: ${assets.length} asset(s) scanned, no banned library, no leaked URL, no out-of-tree sourcemap; ${lazyChecked} lazy surface(s) stay out of the main bundle and the workspace chunk.`,
);
