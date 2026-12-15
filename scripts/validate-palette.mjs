// The palette build gate (FOUND-02 / WH-023). A hard gate, not a warning:
//
//   - runs validateTheme for each of the four THEME_IDS INDEPENDENTLY, one verdict line per surface
//   - applies palette-exemptions.json: a blocking finding is suppressed only by a named, dated,
//     justified waiver that re-fails the moment the measurement regresses past measuredAtGrant
//   - applies palette-baseline.json: the three non-blocking rules are ratcheted - they may improve
//     but a regression beyond 0.01 fails the build
//   - runs scripts/scan-raw-colors.mjs: raw color literals and dangling var(--wh-*) references fail
//   - writes packages/tokens/palette-report.json (git-ignored CI artifact)
//   - exits 1 on ANY unexempted blocking finding, stale exemption, ratchet regression, or scan hit
//
// PREREQUISITE: `pnpm typecheck` (tsc -b) must run first - this reads the compiled validator from
// packages/tokens/dist. scripts/check.mjs orders typecheck before validate:palette.
//
// Flags:
//   --update-baseline   rewrite palette-baseline.json from the current reported measurements
//   --json              machine output only, no human report

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  collectScanFiles,
  readTokenNames,
  scanRawColors,
  scanTokenReferences,
} from './scan-raw-colors.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, '..');
const DIST_INDEX = resolve(REPO_ROOT, 'packages/tokens/dist/index.js');
const EXEMPTIONS_PATH = resolve(REPO_ROOT, 'packages/tokens/palette-exemptions.json');
const BASELINE_PATH = resolve(REPO_ROOT, 'packages/tokens/palette-baseline.json');
const REPORT_PATH = resolve(REPO_ROOT, 'packages/tokens/palette-report.json');

const ARGS = new Set(process.argv.slice(2));
const UPDATE_BASELINE = ARGS.has('--update-baseline');
const JSON_ONLY = ARGS.has('--json');

/** The tolerance beyond which a ratcheted measurement counts as a regression. */
const RATCHET_EPSILON = 0.01;

const fail = (message) => {
  console.error(message);
  process.exit(1);
};

if (!existsSync(DIST_INDEX)) {
  fail(
    'validate-palette: packages/tokens/dist/index.js is missing.\n' +
      '  The validator reads the compiled token package, not the TypeScript source.\n' +
      '  Run `pnpm typecheck` (tsc -b) first, then re-run this command.',
  );
}

const { THEME_IDS, THEMES, validateTheme } = await import('../packages/tokens/dist/index.js');

/** Read a JSON file, failing loudly on a parse error (the gate's own config must be well-formed). */
const readJson = (path, label) => {
  let raw;
  try {
    raw = readFileSync(path, 'utf8');
  } catch (err) {
    fail(
      `validate-palette: cannot read ${label} at ${path}: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  try {
    return JSON.parse(raw);
  } catch (err) {
    fail(
      `validate-palette: ${label} at ${path} is not valid JSON: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  return undefined;
};

const exemptionsFile = readJson(EXEMPTIONS_PATH, 'palette-exemptions.json');
const exemptions = Array.isArray(exemptionsFile.exemptions) ? exemptionsFile.exemptions : [];

const findingKey = (ruleId, themeId, subject) => `${ruleId}|${themeId}|${subject}`;

/**
 * Find the exemption (if any) that covers a blocking finding. themeId '*' is a wildcard. Returns
 * { exemption, status } where status is 'active', 'pending', or 'stale', or null if none applies.
 */
const matchExemption = (finding, themeMode) => {
  for (const ex of exemptions) {
    if (ex.ruleId !== finding.ruleId) continue;
    if (ex.themeId !== '*' && ex.themeId !== finding.themeId) continue;
    if (ex.subject !== finding.subject) continue;

    // The grant records a per-mode measured value (light / dark). The exemption goes STALE if the
    // current measurement is worse (lower separation / lower contrast) than the grant by > epsilon.
    const grant = ex.measuredAtGrant;
    const grantValue =
      grant && typeof grant === 'object'
        ? grant[themeMode]
        : typeof grant === 'number'
          ? grant
          : undefined;
    if (typeof grantValue === 'number' && finding.measured < grantValue - RATCHET_EPSILON) {
      return { exemption: ex, status: 'stale', grantValue };
    }
    const pending = ex.granted === 'PENDING-CHECKPOINT' || ex.decision === 'PENDING-CHECKPOINT';
    return { exemption: ex, status: pending ? 'pending' : 'active', grantValue };
  }
  return null;
};

/** The ratchet state for the reported (non-blocking) rules. */
const baselineFile = existsSync(BASELINE_PATH)
  ? readJson(BASELINE_PATH, 'palette-baseline.json')
  : { entries: {} };
const baseline =
  baselineFile.entries && typeof baselineFile.entries === 'object' ? baselineFile.entries : {};

// --- Evaluate every surface independently --------------------------------------------------------

const surfaces = [];
const freshBaseline = {};
let blockingFailures = 0;
let staleExemptions = 0;
let ratchetRegressions = 0;
let pendingDecisions = 0;

for (const themeId of THEME_IDS) {
  const theme = THEMES[themeId];
  const { blocking, reported } = validateTheme(theme);

  const unexempted = [];
  const activeExemptions = [];
  for (const finding of blocking) {
    const match = matchExemption(finding, theme.mode);
    if (match === null) {
      unexempted.push(finding);
      blockingFailures += 1;
      continue;
    }
    if (match.status === 'stale') {
      staleExemptions += 1;
      unexempted.push({ ...finding, stale: true, grantValue: match.grantValue });
      continue;
    }
    if (match.status === 'pending') {
      pendingDecisions += 1;
    }
    activeExemptions.push({ finding, status: match.status });
  }

  // Ratchet the reported rules.
  const regressions = [];
  const improvements = [];
  for (const finding of reported) {
    const key = findingKey(finding.ruleId, finding.themeId, finding.subject);
    freshBaseline[key] = finding.measured;
    const floor = baseline[key];
    if (typeof floor !== 'number') {
      continue; // No baseline yet; --update-baseline will record it.
    }
    if (finding.measured < floor - RATCHET_EPSILON) {
      regressions.push({ finding, floor });
      ratchetRegressions += 1;
    } else if (finding.measured > floor + RATCHET_EPSILON) {
      improvements.push({ finding, floor });
    }
  }

  surfaces.push({
    themeId,
    mode: theme.mode,
    blockingRuleCount: 8,
    unexempted,
    activeExemptions,
    reportedCount: reported.length,
    regressions,
    improvements,
  });
}

// --- Scans ---------------------------------------------------------------------------------------

const tokenNames = readTokenNames();
const scanFiles = collectScanFiles();
const rawHits = scanRawColors(scanFiles);
const refHits = scanTokenReferences(scanFiles, tokenNames);

// --- --update-baseline -------------------------------------------------------------------------

if (UPDATE_BASELINE) {
  const sortedKeys = Object.keys(freshBaseline).sort();
  const entries = {};
  for (const k of sortedKeys) entries[k] = freshBaseline[k];
  const out = {
    $comment: baselineFile.$comment ?? 'Ratchet floor for the three non-blocking palette rules.',
    entries,
  };
  writeFileSync(BASELINE_PATH, `${JSON.stringify(out, null, 2)}\n`);
  if (!JSON_ONLY) {
    console.log(
      `validate-palette: wrote ${sortedKeys.length} ratchet entries to palette-baseline.json`,
    );
  }
  process.exit(0);
}

// --- Report --------------------------------------------------------------------------------------

const totalFailures =
  blockingFailures + staleExemptions + ratchetRegressions + rawHits.length + refHits.length;

const report = {
  generatedBy: 'scripts/validate-palette.mjs',
  surfaces: surfaces.map((s) => ({
    themeId: s.themeId,
    mode: s.mode,
    verdict: s.unexempted.length === 0 ? 'PASS' : 'FAIL',
    blockingRuleCount: s.blockingRuleCount,
    failures: s.unexempted,
    activeExemptions: s.activeExemptions.map((e) => ({
      ruleId: e.finding.ruleId,
      subject: e.finding.subject,
      measured: e.finding.measured,
      status: e.status,
    })),
    reportedCount: s.reportedCount,
    ratchetRegressions: s.regressions.map((r) => ({
      ruleId: r.finding.ruleId,
      subject: r.finding.subject,
      measured: r.finding.measured,
      baseline: r.floor,
    })),
  })),
  scans: {
    rawColors: rawHits,
    tokenReferences: refHits,
  },
  totals: {
    blockingFailures,
    staleExemptions,
    ratchetRegressions,
    rawColorHits: rawHits.length,
    tokenReferenceHits: refHits.length,
    pendingDecisions,
  },
};

writeFileSync(REPORT_PATH, `${JSON.stringify(report, null, 2)}\n`);

if (JSON_ONLY) {
  console.log(JSON.stringify(report));
  process.exit(totalFailures > 0 ? 1 : 0);
}

// Human report.
for (const s of surfaces) {
  const verdict = s.unexempted.length === 0 ? 'PASS' : 'FAIL';
  const exText =
    s.activeExemptions.length > 0
      ? `   (${s.activeExemptions.length} exemption${s.activeExemptions.length > 1 ? 's' : ''} active: ${s.activeExemptions
          .map(
            (e) =>
              `${e.finding.ruleId} ${e.finding.subject}${e.status === 'pending' ? ' [PENDING DECISION]' : ''}`,
          )
          .join('; ')})`
      : '';
  console.log(
    `${s.themeId.padEnd(13)} ${verdict}  ${s.blockingRuleCount} blocking rules, ${s.unexempted.length} failures${exText}`,
  );
  for (const f of s.unexempted) {
    const prefix = f.stale ? '  EXEMPTION STALE' : '  BLOCKING';
    console.error(
      `${prefix}: ${f.ruleId} ${f.subject} measured ${f.measured} vs threshold ${f.threshold} — ${f.message}`,
    );
  }
  for (const r of s.regressions) {
    console.error(
      `  RATCHET REGRESSION: ${r.finding.ruleId} ${r.finding.subject} measured ${r.finding.measured} worse than baseline ${r.floor}`,
    );
  }
  for (const imp of s.improvements) {
    console.log(
      `  improved: ${imp.finding.ruleId} ${imp.finding.subject} ${imp.floor} -> ${imp.finding.measured}  (run \`pnpm validate:palette:update-baseline\` to record)`,
    );
  }
}

if (pendingDecisions > 0) {
  console.log('');
  console.log(
    `PENDING DECISION: ${pendingDecisions} exemption(s) carry a PENDING-CHECKPOINT placeholder and must be ratified or revised (phase-01 plan-04 Task 3).`,
  );
}

if (rawHits.length > 0) {
  console.error('\nraw-color-scan: a raw color value was found outside the token source files.');
  for (const h of rawHits) {
    console.error(`  ${h.path}:${h.line}:${h.col}  ${h.literal}`);
  }
}
if (refHits.length > 0) {
  console.error('\ntoken-reference-scan: a var(--wh-*) reference resolves to no defined token.');
  for (const h of refHits) {
    console.error(
      `  ${h.path}:${h.line}:${h.col}  ${h.name}  (did you mean: ${h.suggestions.join(', ')})`,
    );
  }
}

console.log('');
console.log(
  `summary: ${blockingFailures} blocking failure(s), ${staleExemptions} stale exemption(s), ${ratchetRegressions} ratchet regression(s), ${rawHits.length} raw-color hit(s), ${refHits.length} bad token reference(s), ${pendingDecisions} pending decision(s).`,
);

process.exit(totalFailures > 0 ? 1 : 0);
