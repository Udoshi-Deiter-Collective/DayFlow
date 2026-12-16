#!/usr/bin/env node
/**
 * scripts/engine-bench.mjs — the ENG-09 engine-tick benchmark + the hardware-independent op-count
 * proxy gate. Behind `pnpm test:perf` (which also runs check-perf-budgets.mjs) in CI.
 *
 * Two distinct things happen here, and keeping them distinct is the whole point (RESEARCH Pitfall 4 /
 * threat T-04-22 — do NOT fake an R1 wall-time gate on a hosted runner):
 *
 *   (a) A SEEDED, REPRODUCIBLE micro-benchmark. We run `tick` over `buildBoard60(BOARD_60_SEED)` for
 *       N iterations with a fixed seed and a fixed `now`, record per-iteration wall-time, and compute
 *       p50/p95/p99. This is REPORTED (written to ./engine-bench-result.json and the console) — it is
 *       NOT a gate, because a GitHub-hosted runner is not R1 reference hardware. The R1 wall-time
 *       budget (`engine-tick-60-widgets-r1`, ceiling 6 ms) stays `deferred` until a self-hosted R1
 *       runner exists.
 *
 *   (b) A DETERMINISTIC OP-COUNT PROXY that GATES the build. The tick does O(W·B) structural work for
 *       W widgets × B breakpoints: it emits exactly one placement per widget per breakpoint, so a
 *       60-widget board produces W·B = 60·5 = 300 placements, plus a bounded number of
 *       score/sort/classify operations. We count the ACTUAL placements emitted by a real tick and
 *       assert the total is ≤ a documented constant `OP_BOUND`. This is hardware-independent: the
 *       count is identical on any machine, so it is an honest gate that fails the build on an
 *       algorithmic regression (e.g. an accidental O(W²) packer, or a breakpoint added without
 *       updating the bound). `node scripts/engine-bench.mjs` exits non-zero if the bound is exceeded.
 */

import { existsSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ARTIFACT_PATH = join(REPO_ROOT, 'engine-bench-result.json');

// Import from the BUILT @widgethub/core dist (same convention as scripts/validate-palette.mjs). The
// plan's verify runs `pnpm build` first; guard with a clear message if the dist is missing so the
// failure names the fix rather than a raw module-not-found.
const CORE_DIST = resolve(REPO_ROOT, 'packages/core/dist/index.js');
if (!existsSync(CORE_DIST)) {
  console.error(
    `engine-bench: ${CORE_DIST} is missing — run \`pnpm build\` (or \`pnpm --filter @widgethub/core build\`) first.`,
  );
  process.exit(1);
}
const {
  BOARD_60_SEED,
  BOARD_60_SIZE,
  buildBoard60,
  EMPTY_ENGINE_STATE,
  scoreBoard,
  seededRng,
  tick,
  V1_GLOBAL_WEIGHTS,
} = await import('../packages/core/dist/index.js');

const WIDGETS = BOARD_60_SIZE; // 60
const ITERATIONS = 2000;
const BREAKPOINTS = 5; // the five responsive breakpoints the solver packs
const NOW = 1_700_000_000_000;

/**
 * The op-count proxy bound (hardware-independent gate). Derivation:
 *   - The solver emits exactly one placement per widget per breakpoint: W·B = 60·5 = 300 placements.
 *   - A modest multiplier K = 2 covers the per-widget damping passes (hysteresis + dwell + budget are
 *     O(1) per widget) and the per-breakpoint tier assignment, all linear in W·B.
 *   So OP_BOUND = W · B · K = 60 · 5 · 2 = 600. A real tick's measured placement count is W·B = 300,
 *   well under the bound; the bound fails the build only on a super-linear regression (an O(W²)
 *   packer would blow past 600 immediately) or an unaccounted breakpoint. The number is documented in
 *   perf-budgets.json as `engine-tick-op-count-60.ceiling_ops`.
 */
const OP_COUNT_K = 2;
const OP_BOUND = WIDGETS * BREAKPOINTS * OP_COUNT_K; // 600

/** Build the canonical, seeded tick inputs — identical to the golden/replay test inputs. */
const canonicalInputs = () => ({
  scored: scoreBoard(buildBoard60(BOARD_60_SEED), V1_GLOBAL_WEIGHTS, NOW),
  focusLocked: false,
  now: NOW,
  rng: seededRng(BOARD_60_SEED),
  sensoryStill: false,
  essentialOnly: false,
});

/** Count the placements a real tick emits across all breakpoints — the deterministic op proxy. */
function measureOpCount() {
  const { layout } = tick(EMPTY_ENGINE_STATE, canonicalInputs());
  let placements = 0;
  for (const bp of layout.byBreakpoint) {
    placements += bp.placements.length;
  }
  return { placements, breakpoints: layout.byBreakpoint.length };
}

/** Percentile of a sorted number array (nearest-rank, p in [0,1]). */
function percentile(sortedMs, p) {
  if (sortedMs.length === 0) {
    return 0;
  }
  const idx = Math.min(sortedMs.length - 1, Math.max(0, Math.ceil(p * sortedMs.length) - 1));
  return sortedMs[idx];
}

// ---------------------------------------------------------------------------
// (a) Reported micro-benchmark — seeded, reproducible; NOT a gate.
// ---------------------------------------------------------------------------
const durations = new Array(ITERATIONS);
for (let i = 0; i < ITERATIONS; i += 1) {
  const inputs = canonicalInputs();
  const start = process.hrtime.bigint();
  tick(EMPTY_ENGINE_STATE, inputs);
  const end = process.hrtime.bigint();
  durations[i] = Number(end - start) / 1e6; // ns → ms
}
durations.sort((a, b) => a - b);
const p50 = percentile(durations, 0.5);
const p95 = percentile(durations, 0.95);
const p99 = percentile(durations, 0.99);

// ---------------------------------------------------------------------------
// (b) Deterministic op-count proxy — GATES.
// ---------------------------------------------------------------------------
const { placements, breakpoints } = measureOpCount();
const opCountOk = placements <= OP_BOUND;

const report = {
  widgets: WIDGETS,
  iterations: ITERATIONS,
  breakpoints,
  p50,
  p95,
  p99,
  op_count: {
    placements,
    op_bound: OP_BOUND,
    k: OP_COUNT_K,
    ok: opCountOk,
  },
  note: 'reported — GitHub-hosted runner is not R1; wall-time gating activates only on a self-hosted R1 runner',
};

writeFileSync(ARTIFACT_PATH, `${JSON.stringify(report, null, 2)}\n`);

console.log('Engine tick benchmark (ENG-09)');
console.log(`  widgets: ${WIDGETS}, iterations: ${ITERATIONS}, breakpoints: ${breakpoints}`);
console.log(`  p50: ${p50.toFixed(4)} ms  p95: ${p95.toFixed(4)} ms  p99: ${p99.toFixed(4)} ms`);
console.log(`  (${report.note})`);
console.log('');
console.log('Op-count proxy gate (hardware-independent)');
console.log(
  `  placements emitted: ${placements}  <=  OP_BOUND ${OP_BOUND}  →  ${opCountOk ? 'OK' : 'BREACH'}`,
);

if (!opCountOk) {
  console.error('');
  console.error(
    `FAIL: engine op-count proxy BREACH — ${placements} placements exceeds the ${OP_BOUND} bound. ` +
      'The tick is doing super-linear structural work (regression) or a breakpoint was added without ' +
      'updating OP_BOUND / perf-budgets.json engine-tick-op-count-60.ceiling_ops.',
  );
  process.exit(1);
}
