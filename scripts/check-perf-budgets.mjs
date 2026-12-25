#!/usr/bin/env node
/**
 * scripts/check-perf-budgets.mjs — the Phase-1 performance gate behind `pnpm test:perf`.
 *
 * What it enforces (FOUND-03, DF-132, threat T-05-03 / T-05-04):
 *   1. Structural invariant — every budget row is either `enforcement: "enforced"` or
 *      `enforcement: "deferred"` with BOTH `activates_in_phase` and `defer_reason`; every row has
 *      `reference_hardware`. This is what makes a budget undroppable: it can be deferred, never
 *      silently deleted.
 *   2. Doc parity — every metric name in the docs/PERFORMANCE.md Budgets table appears as a
 *      manifest row. A budget added to the doc without a manifest row (or vice-versa) fails here.
 *   3. The hard gates measurable today — the gzipped size of apps/web/dist/assets/main-*.js
 *      against web-main-bundle-gzip.ceiling_bytes, and of the lazy chunk-WorkspaceApp-*.js against
 *      web-workspace-chunk-gzip.ceiling_bytes (05-05, TUNE-03), and the Hub Tasks and
 *      Notebook tabs with their static imports against web-hub-tasks-gzip and web-hub-notebook-gzip. A breach EXITS 1. (The word
 *      "warning" never appears in a failure path — a budget breach fails the build, it does not
 *      warn.)
 *      For the messenger: its SDK and crypto loader, its wasm, and the growth of the two initial
 *      chunks together (D-37).
 *
 * `--json` prints a machine-readable report for plan 06 to upload as a CI artifact.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const MANIFEST_PATH = join(REPO_ROOT, 'perf-budgets.json');
const PERFORMANCE_DOC = join(REPO_ROOT, 'docs', 'PERFORMANCE.md');
const DIST_ASSETS = join(REPO_ROOT, 'apps', 'web', 'dist', 'assets');

const wantJson = process.argv.includes('--json');

/** Normalize a metric name for comparison: strip markdown bold, collapse whitespace, lowercase. */
function normalizeMetric(raw) {
  return raw.replaceAll('**', '').replace(/\s+/g, ' ').trim().toLowerCase();
}

/** The errors that fail the build. Collected so the report lists every problem, not just the first. */
const errors = [];

// ---------------------------------------------------------------------------
// 1. Load the manifest.
// ---------------------------------------------------------------------------
let manifest;
try {
  manifest = JSON.parse(readFileSync(MANIFEST_PATH, 'utf8'));
} catch (cause) {
  console.error(`FAIL: cannot read or parse ${MANIFEST_PATH}: ${cause.message}`);
  process.exit(1);
}

const budgets = Array.isArray(manifest.budgets) ? manifest.budgets : [];
if (budgets.length === 0) {
  console.error('FAIL: perf-budgets.json has no budgets array or it is empty.');
  process.exit(1);
}

// ---------------------------------------------------------------------------
// 2. Structural invariant — the anti-silent-drop check.
// ---------------------------------------------------------------------------
for (const row of budgets) {
  const id = row.id ?? '(row with no id)';
  if (!row.reference_hardware) {
    errors.push(`budget "${id}" is missing reference_hardware.`);
  }
  if (row.enforcement !== 'enforced' && row.enforcement !== 'deferred') {
    errors.push(
      `budget "${id}" has enforcement="${row.enforcement}"; must be "enforced" or "deferred".`,
    );
    continue;
  }
  if (row.enforcement === 'deferred') {
    if (row.activates_in_phase === undefined || row.activates_in_phase === null) {
      errors.push(`deferred budget "${id}" is missing activates_in_phase.`);
    }
    if (!row.defer_reason) {
      errors.push(`deferred budget "${id}" is missing defer_reason.`);
    }
  }
}

// ---------------------------------------------------------------------------
// 3. Doc parity — every metric in the PERFORMANCE.md Budgets table has a manifest row.
// ---------------------------------------------------------------------------
const manifestMetrics = new Set(budgets.map((b) => normalizeMetric(String(b.metric ?? ''))));
let docParityMode = 'parsed';

try {
  const doc = readFileSync(PERFORMANCE_DOC, 'utf8');
  const lines = doc.split('\n');

  // Find the "## Budgets" section and read its markdown table rows (leading `|`), skipping the
  // header row ("| Metric | R1 | ...") and the separator row ("|---|---|...").
  const budgetsHeadingIdx = lines.findIndex((l) => /^##\s+Budgets\b/.test(l));
  if (budgetsHeadingIdx === -1) {
    throw new Error('could not find a "## Budgets" heading');
  }

  const docMetrics = [];
  for (let i = budgetsHeadingIdx + 1; i < lines.length; i += 1) {
    const line = lines[i].trim();
    if (/^##\s/.test(lines[i])) {
      break; // next section — table is over
    }
    if (!line.startsWith('|')) {
      continue;
    }
    const cells = line
      .slice(1, line.endsWith('|') ? -1 : undefined)
      .split('|')
      .map((c) => c.trim());
    const first = cells[0] ?? '';
    if (first === '' || /^-+$/.test(first)) {
      continue; // separator row
    }
    if (normalizeMetric(first) === 'metric') {
      continue; // header row
    }
    docMetrics.push(first);
  }

  if (docMetrics.length < 11) {
    throw new Error(
      `parsed only ${docMetrics.length} metric rows from the Budgets table; expected >= 11`,
    );
  }

  for (const docMetric of docMetrics) {
    if (!manifestMetrics.has(normalizeMetric(docMetric))) {
      errors.push(
        `PERFORMANCE.md Budgets table row "${docMetric}" has no matching perf-budgets.json metric.`,
      );
    }
  }
} catch (cause) {
  // The parse is the intended path because drift between the published table and the enforced
  // manifest is exactly the failure mode this guards. If the markdown shape ever defeats the
  // parse, fall back to a committed count assertion so the gate still has teeth, and record it.
  docParityMode = `fallback (${cause.message})`;
  const EXPECTED_DOC_ROWS = 12;
  if (budgets.length < EXPECTED_DOC_ROWS) {
    errors.push(
      `doc-parity parse failed AND the manifest has only ${budgets.length} rows (< ${EXPECTED_DOC_ROWS}).`,
    );
  }
}

// ---------------------------------------------------------------------------
// 4. The hard gates measurable today — gzip size of single, deterministically named chunks.
// ---------------------------------------------------------------------------
let distAssets = null;
try {
  distAssets = readdirSync(DIST_ASSETS);
} catch (cause) {
  errors.push(`cannot read ${DIST_ASSETS} — run \`pnpm build\` first (${cause.message}).`);
}

/**
 * Gate one enforced gzip budget against exactly one chunk matching `pattern` in dist/assets.
 * Zero or several matches are errors (a renamed or split chunk must not silently escape the
 * gate); a size over the ceiling is a BREACH that exits 1. Returns the measurement or null.
 */
function gateChunkGzip(budgetId, pattern, globLabel) {
  const budget = budgets.find((b) => b.id === budgetId);
  if (!budget) {
    errors.push(`manifest has no ${budgetId} budget to enforce.`);
    return null;
  }
  if (budget.enforcement !== 'enforced') {
    errors.push(`${budgetId} must be enforcement="enforced".`);
    return null;
  }
  if (distAssets === null) return null;
  const files = distAssets.filter((f) => pattern.test(f));
  if (files.length === 0) {
    errors.push(`no apps/web/dist/assets/${globLabel} found — did \`pnpm build\` run?`);
    return null;
  }
  if (files.length > 1) {
    errors.push(
      `expected exactly one ${globLabel} chunk, found ${files.length}: ${files.join(', ')}.`,
    );
    return null;
  }
  const gzipped = gzipSync(readFileSync(join(DIST_ASSETS, files[0]))).length;
  const ceiling = budget.ceiling_bytes;
  const pct = ((gzipped / ceiling) * 100).toFixed(1);
  if (gzipped > ceiling) {
    errors.push(
      `${budgetId} BREACH: ${gzipped} B gzip exceeds the ${ceiling} B ceiling (${pct}% of ceiling) in ${files[0]}.`,
    );
  }
  return {
    file: files[0],
    gzip_bytes: gzipped,
    ceiling_bytes: ceiling,
    percent_of_ceiling: Number(pct),
  };
}

const bundleMeasurement = gateChunkGzip('web-main-bundle-gzip', /^main-.*\.js$/, 'main-*.js');
// The React workspace is lazy (its own chunk), so the main-bundle ceiling cannot see it; TUNE-03's
// ~0 KB main-bundle intent is measured here instead.
const workspaceMeasurement = gateChunkGzip(
  'web-workspace-chunk-gzip',
  /^chunk-WorkspaceApp-.*\.js$/,
  'chunk-WorkspaceApp-*.js',
);

/** Every asset loaded with `entry`: itself and its static imports, followed all the way down. */
function staticClosure(entry, seen = new Set()) {
  if (seen.has(entry)) return seen;
  seen.add(entry);
  const source = readFileSync(join(DIST_ASSETS, entry), 'utf8');
  for (const [, dep] of source.matchAll(/(?:from|import)\s*"\.\/([^"]+\.js)"/g)) {
    staticClosure(dep, seen);
  }
  return seen;
}

/** Gate a lazy surface by what opening it downloads: its closure minus what boot already loaded. */
function gateSurfaceGzip(budgetId, pattern, globLabel) {
  const entry = gateChunkGzip(budgetId, pattern, globLabel);
  if (!entry || !bundleMeasurement || !workspaceMeasurement) return null;
  const boot = new Set([
    ...staticClosure(bundleMeasurement.file),
    ...staticClosure(workspaceMeasurement.file),
  ]);
  if (boot.has(entry.file)) {
    errors.push(`${budgetId}: ${entry.file} is part of the boot path; it must stay lazy.`);
    return null;
  }
  const files = [...staticClosure(entry.file)].filter((f) => !boot.has(f));
  const total = files.reduce(
    (sum, f) => sum + gzipSync(readFileSync(join(DIST_ASSETS, f))).length,
    0,
  );
  const pct = ((total / entry.ceiling_bytes) * 100).toFixed(1);
  if (total > entry.ceiling_bytes && entry.gzip_bytes <= entry.ceiling_bytes) {
    errors.push(
      `${budgetId} BREACH: ${total} B gzip exceeds the ${entry.ceiling_bytes} B ceiling (${pct}% of ceiling) across ${files.join(', ')}.`,
    );
  }
  return { ...entry, file: files.join(', '), gzip_bytes: total, percent_of_ceiling: Number(pct) };
}

const tasksMeasurement = gateSurfaceGzip(
  'web-hub-tasks-gzip',
  /^chunk-HubTasksTab-.*\.js$/,
  'chunk-HubTasksTab-*.js',
);
const notebookMeasurement = gateSurfaceGzip(
  'web-hub-notebook-gzip',
  /^chunk-HubNotebookTab-.*\.js$/,
  'chunk-HubNotebookTab-*.js',
);
/** Gate two lazy chunks, of which one loads the other on demand, with everything they import. */
function gatePair(id, first, second) {
  const parts = [first, second].map((name) =>
    gateSurfaceGzip(id, new RegExp(`^chunk-${name}-.*\\.js$`), `chunk-${name}-*.js`),
  );
  if (parts.includes(null)) return null;
  const files = [...new Set(parts.flatMap(({ file }) => file.split(', ')))];
  const total = files.reduce(
    (sum, f) => sum + gzipSync(readFileSync(join(DIST_ASSETS, f))).length,
    0,
  );
  return gateTotal(id, total, parts[0].ceiling_bytes, files.join(', '));
}

/** Gate how much `main` and the workspace chunk together grew since the base in the manifest. */
function gateInitialGrowth() {
  const id = 'web-initial-growth-gzip';
  const { base, ceiling_bytes: ceiling } = budgets.find((b) => b.id === id) ?? {};
  if (![base?.main_bytes, base?.workspace_bytes, ceiling].every(Number.isInteger)) {
    errors.push(`${id} needs base.main_bytes, base.workspace_bytes and ceiling_bytes.`);
    return null;
  }
  // A missing chunk is already an error above.
  if (!bundleMeasurement || !workspaceMeasurement) return null;
  const main = bundleMeasurement.gzip_bytes - base.main_bytes;
  const workspace = workspaceMeasurement.gzip_bytes - base.workspace_bytes;
  const parts = `main ${main} B, workspace ${workspace} B since ${base.commit}`;
  // gzip sizes differ by some 250 B between Node versions, so another version can hide a breach.
  const wanted = readFileSync(new URL('../.nvmrc', import.meta.url), 'utf8').trim();
  if (process.versions.node.split('.')[0] !== wanted) {
    console.warn(`    ${id}: measured with Node ${process.versions.node}; CI uses Node ${wanted}.`);
  }
  return gateTotal(id, main + workspace, ceiling, parts);
}

function gateTotal(budgetId, total, ceiling, file) {
  const pct = ((total / ceiling) * 100).toFixed(1);
  if (total > ceiling) {
    errors.push(`${budgetId} BREACH: ${total} B gzip exceeds the ${ceiling} B ceiling (${file}).`);
  }
  return {
    file,
    gzip_bytes: total,
    ceiling_bytes: ceiling,
    percent_of_ceiling: Number(pct),
  };
}

const messengerMeasurement = gatePair('web-messenger-js-gzip', 'client', 'rust-crypto');
const messengerPageMeasurement = gatePair('web-messenger-page-gzip', 'MessagesPage', 'ChatsPage');
const wasmMeasurement = gateChunkGzip(
  'web-messenger-wasm-gzip',
  /^matrix_sdk_crypto_wasm_bg-.*\.wasm$/,
  'matrix_sdk_crypto_wasm_bg-*.wasm',
);
const growthMeasurement = gateInitialGrowth();
const chunkMeasurements = {
  'web-messenger-js-gzip': messengerMeasurement,
  'web-messenger-page-gzip': messengerPageMeasurement,
  'web-messenger-wasm-gzip': wasmMeasurement,
  'web-initial-growth-gzip': growthMeasurement,
  'web-main-bundle-gzip': bundleMeasurement,
  'web-workspace-chunk-gzip': workspaceMeasurement,
  'web-hub-tasks-gzip': tasksMeasurement,
  'web-hub-notebook-gzip': notebookMeasurement,
};

// ---------------------------------------------------------------------------
// 5. Report.
// ---------------------------------------------------------------------------
if (wantJson) {
  console.log(
    JSON.stringify(
      {
        ok: errors.length === 0,
        doc_parity: docParityMode,
        bundle: bundleMeasurement,
        workspace_chunk: workspaceMeasurement,
        hub_tasks: tasksMeasurement,
        hub_notebook: notebookMeasurement,
        messenger_js: messengerMeasurement,
        messenger_page: messengerPageMeasurement,
        messenger_wasm: wasmMeasurement,
        initial_growth: growthMeasurement,
        enforced: budgets.filter((b) => b.enforcement === 'enforced').map((b) => b.id),
        deferred: budgets
          .filter((b) => b.enforcement === 'deferred')
          .map((b) => ({ id: b.id, activates_in_phase: b.activates_in_phase })),
        errors,
      },
      null,
      2,
    ),
  );
} else {
  console.log('Performance budgets — docs/PERFORMANCE.md');
  console.log(`  doc parity: ${docParityMode}`);
  console.log('');
  console.log('  Enforced today:');
  for (const b of budgets.filter((x) => x.enforcement === 'enforced')) {
    const m = chunkMeasurements[b.id];
    if (m) {
      console.log(
        `    ${b.id}: ${m.gzip_bytes} B gzip of ${m.ceiling_bytes} B ` +
          `(${m.percent_of_ceiling}% of the ${b.ceiling_human} ceiling) [${m.file}]`,
      );
    } else {
      console.log(`    ${b.id}: ${b.metric}`);
    }
  }
  console.log('');
  console.log('  Deferred (visible on every run so the set cannot quietly decay):');
  for (const b of budgets.filter((x) => x.enforcement === 'deferred')) {
    console.log(`    ${b.id}: activates in Phase ${b.activates_in_phase} — ${b.metric}`);
  }
}

if (errors.length > 0) {
  console.error('');
  console.error(`FAIL: ${errors.length} performance-budget problem(s):`);
  for (const e of errors) {
    console.error(`  - ${e}`);
  }
  process.exit(1);
}

if (!wantJson) {
  console.log('\nAll performance-budget checks passed.');
}
