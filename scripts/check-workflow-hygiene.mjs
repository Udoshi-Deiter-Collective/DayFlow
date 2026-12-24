#!/usr/bin/env node
/**
 * scripts/check-workflow-hygiene.mjs — the gate that protects the gates.
 *
 * A CI gate is only as trustworthy as the workflow that runs it. This checker makes it mechanically
 * impossible to quietly weaken `.github/workflows/*.yml`: it fails the build on the seven ways a
 * workflow silently stops gating.
 *
 *   1. `continue-on-error` anywhere — the exact mechanism by which a failing step becomes a warning
 *      and the job stays green (FOUND-03 requires a breach to FAIL, not warn).
 *   2. A `uses:` whose reference is not a 40-character lowercase hex commit SHA — a mutable tag can be
 *      repointed at malicious code (PRD 17.1 T-3, provenance).
 *   3. A `uses:` SHA with no trailing `# v...` version comment — an unlabelled 40-hex string is
 *      unreviewable; a human cannot tell v7.0.1 from a typo.
 *   4. A job with no `timeout-minutes` — a hung job that never fails burns the queue (DoS).
 *   5. A workflow whose TOP-LEVEL `permissions:` is broader than `contents: read` — least privilege
 *      for the token third-party action code runs under.
 *   6. A `run:` step using a plain `pnpm install` without `--frozen-lockfile` — lockfile drift lets an
 *      unreviewed dependency into CI.
 *   7. Drift between the job names in `ci.yml` and the job-name array in scripts/ci-local.mjs — so the
 *      local reproduction (`pnpm ci`) cannot diverge from the PR gate.
 *
 * Deliberately line-oriented + regex, with no YAML-parser dependency: every assertion above is
 * textual, and adding a parser toolchain for it would be disproportionate. The one legitimate
 * non-blocking step in the workflow — the dev-dependency advisory report — uses an explicit shell
 * `|| true`, NOT `continue-on-error`, precisely so check 1 stays a clean textual assertion and the
 * exception is visible in the diff.
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ciJobNames } from './ci-local.mjs';

const REPO_ROOT = process.cwd();
const WORKFLOW_DIR = join(REPO_ROOT, '.github', 'workflows');
const SHA_RE = /^[0-9a-f]{40}$/;

// Jobs that exist only in the workflow and have no local-reproduction equivalent:
// `ci-ok` is the "all jobs succeeded" aggregator; `replay` is a commented Phase-6 stub. The job-name
// parity check (#7) excludes these — they are not suites `pnpm ci` runs. `a11y-shard` is how the
// workflow splits the `a11y` suite across runners; locally `a11y` runs it whole.
const WORKFLOW_ONLY_JOBS = new Set(['a11y-shard', 'ci-ok', 'replay']);

main();

function main() {
  if (!existsSync(WORKFLOW_DIR)) {
    fail(`No .github/workflows directory at ${WORKFLOW_DIR}.`);
  }

  const files = readdirSync(WORKFLOW_DIR)
    .filter((f) => f.endsWith('.yml') || f.endsWith('.yaml'))
    .map((f) => join(WORKFLOW_DIR, f));

  if (files.length === 0) {
    fail('No workflow files found under .github/workflows.');
  }

  /** @type {string[]} */
  const problems = [];

  for (const file of files) {
    problems.push(...checkFile(file));
  }

  // Check 7 spans ci.yml specifically.
  problems.push(...checkJobNameParity());

  if (problems.length === 0) {
    console.log(`OK: workflow hygiene clean (${files.length} workflow file(s) checked).`);
    console.log(
      '  - no continue-on-error; every uses: SHA-pinned + version-commented; every job timed;',
    );
    console.log(
      '  - permissions ≤ contents:read; no bare pnpm install; ci.yml jobs ⇔ ci-local.mjs jobs.',
    );
    process.exit(0);
  }

  console.error('FAIL: workflow hygiene violations:\n');
  for (const p of problems) {
    console.error(`  - ${p}`);
  }
  console.error('');
  process.exit(1);
}

/**
 * @param {string} file
 * @returns {string[]}
 */
function checkFile(file) {
  const rel = file.replace(`${REPO_ROOT}/`, '');
  const text = readFileSync(file, 'utf8');
  const lines = text.split(/\r?\n/);
  const problems = [];

  let sawTopLevelPermissions = false;
  let topLevelPermissionsOk = false;

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    // A "live" line has had its trailing comment stripped so we never flag text inside a `#` comment.
    const code = stripComment(raw);
    const lineNo = i + 1;

    // Skip entirely-commented or blank lines for all textual-directive checks.
    if (code.trim() === '') {
      continue;
    }

    // 1. continue-on-error anywhere (as a directive, not in a comment).
    if (/\bcontinue-on-error\b/.test(code)) {
      problems.push(
        `${rel}:${lineNo}: forbidden "continue-on-error" — a gate that warns is not a gate`,
      );
    }

    // 2 & 3. uses: pin discipline.
    const usesMatch = code.match(/^\s*-?\s*uses:\s*(\S+)/);
    if (usesMatch) {
      const ref = usesMatch[1];
      const atIdx = ref.lastIndexOf('@');
      const refPart = atIdx === -1 ? '' : ref.slice(atIdx + 1);
      if (!SHA_RE.test(refPart)) {
        problems.push(
          `${rel}:${lineNo}: uses: "${ref}" is not pinned to a 40-char commit SHA (a tag is mutable)`,
        );
      } else {
        // SHA present — require a trailing version comment on the ORIGINAL (uncommented) line.
        if (!/#\s*v?\d/.test(raw)) {
          problems.push(
            `${rel}:${lineNo}: uses: "${ref}" has a SHA but no trailing "# v..." version comment (unreviewable)`,
          );
        }
      }
    }

    // 6. plain `pnpm install` without --frozen-lockfile in a run: step.
    if (/\bpnpm\s+install\b/.test(code) && !/--frozen-lockfile\b/.test(code)) {
      problems.push(
        `${rel}:${lineNo}: "pnpm install" without --frozen-lockfile (lockfile drift can smuggle a dependency into CI)`,
      );
    }

    // 5. top-level permissions must be ≤ contents: read. Detect the top-level `permissions:` key
    //    (column 0) and inspect its block.
    if (/^permissions:\s*(\S.*)?$/.test(raw) && !raw.startsWith(' ')) {
      sawTopLevelPermissions = true;
      const inline = raw.slice('permissions:'.length).trim();
      if (inline !== '' && inline !== 'read-all') {
        // inline form like `permissions: {}` — treat empty object as fine, anything else inspect.
        topLevelPermissionsOk = inline === '{}';
      } else {
        // Block form: read the indented entries until dedent.
        const perms = readPermissionsBlock(lines, i);
        topLevelPermissionsOk = permsAreMinimal(perms);
        if (inline === 'read-all') {
          topLevelPermissionsOk = false;
        }
      }
      if (!topLevelPermissionsOk) {
        problems.push(
          `${rel}:${lineNo}: top-level permissions are broader than "contents: read" (least privilege for the workflow token)`,
        );
      }
    }
  }

  if (!sawTopLevelPermissions) {
    problems.push(
      `${rel}: no top-level "permissions:" block — declare "permissions: { contents: read }" explicitly`,
    );
  }

  // 4. every job has timeout-minutes.
  problems.push(...checkJobTimeouts(rel, lines));

  return problems;
}

/**
 * Read a top-level block-form permissions map into { scope: level }.
 * @param {string[]} lines
 * @param {number} headerIdx
 * @returns {Record<string,string>}
 */
function readPermissionsBlock(lines, headerIdx) {
  /** @type {Record<string,string>} */
  const perms = {};
  for (let i = headerIdx + 1; i < lines.length; i++) {
    const line = lines[i];
    if (line.trim() === '' || line.trimStart().startsWith('#')) {
      continue;
    }
    if (/^\S/.test(line)) {
      break; // dedent to another top-level key
    }
    const m = line.match(/^\s+([\w-]+):\s*([\w-]+)\s*$/);
    if (m) {
      perms[m[1]] = m[2];
    } else {
      break;
    }
  }
  return perms;
}

/**
 * Minimal = only `contents: read` (or a strict subset: nothing write, nothing beyond contents:read).
 * @param {Record<string,string>} perms
 * @returns {boolean}
 */
function permsAreMinimal(perms) {
  const scopes = Object.keys(perms);
  if (scopes.length === 0) {
    return false; // empty block form is ambiguous — require the explicit contents: read
  }
  for (const [scope, level] of Object.entries(perms)) {
    if (level === 'write' || level === 'write-all') {
      return false;
    }
    if (scope !== 'contents' && level !== 'none') {
      return false; // any non-contents scope granted (even read) is broader than contents:read
    }
    if (scope === 'contents' && level !== 'read' && level !== 'none') {
      return false;
    }
  }
  return true;
}

/**
 * Parse job ids (2-space-indented keys under `jobs:`) and assert each has a `timeout-minutes:`.
 * @param {string} rel
 * @param {string[]} lines
 * @returns {string[]}
 */
function checkJobTimeouts(rel, lines) {
  const problems = [];
  const jobsStart = lines.findIndex((l) => l === 'jobs:');
  if (jobsStart === -1) {
    return problems; // not a jobs workflow
  }
  /** @type {{ id: string; start: number; end: number }[]} */
  const jobs = [];
  let current = null;
  for (let i = jobsStart + 1; i < lines.length; i++) {
    const line = lines[i];
    const jobMatch = line.match(/^ {2}([\w-]+):\s*$/);
    if (jobMatch) {
      if (current) {
        current.end = i;
        jobs.push(current);
      }
      current = { id: jobMatch[1], start: i, end: lines.length };
      continue;
    }
    // A top-level key (column 0, non-blank, not a comment) ends the jobs section.
    if (/^\S/.test(line) && line.trim() !== '' && !line.startsWith('#')) {
      break;
    }
  }
  if (current) {
    jobs.push(current);
  }
  for (const job of jobs) {
    const body = lines.slice(job.start + 1, job.end).join('\n');
    if (!/^\s+timeout-minutes:\s*\d+/m.test(body)) {
      problems.push(`${rel}: job "${job.id}" has no timeout-minutes (a hung job never fails)`);
    }
  }
  return problems;
}

/**
 * Check 7 — the set of REAL suite job names in ci.yml matches the job array in ci-local.mjs.
 * Workflow-only jobs (ci-ok aggregator, commented replay stub) are excluded from the comparison.
 * @returns {string[]}
 */
function checkJobNameParity() {
  const ciPath = join(WORKFLOW_DIR, 'ci.yml');
  if (!existsSync(ciPath)) {
    return [`.github/workflows/ci.yml not found — cannot check job-name parity with ci-local.mjs`];
  }
  const lines = readFileSync(ciPath, 'utf8').split(/\r?\n/);
  const jobsStart = lines.findIndex((l) => l === 'jobs:');
  if (jobsStart === -1) {
    return ['ci.yml has no `jobs:` section'];
  }
  const workflowJobs = [];
  for (let i = jobsStart + 1; i < lines.length; i++) {
    const line = lines[i];
    const m = line.match(/^ {2}([\w-]+):\s*$/);
    if (m) {
      workflowJobs.push(m[1]);
    } else if (/^\S/.test(line) && line.trim() !== '' && !line.startsWith('#')) {
      break;
    }
  }
  const workflowSuites = workflowJobs.filter((j) => !WORKFLOW_ONLY_JOBS.has(j));
  const local = ciJobNames;

  const problems = [];
  const missingLocally = workflowSuites.filter((j) => !local.includes(j));
  const missingInWorkflow = local.filter((j) => !workflowSuites.includes(j));
  if (missingLocally.length > 0) {
    problems.push(
      `ci.yml has suite job(s) not in scripts/ci-local.mjs ciJobNames: ${missingLocally.join(', ')}`,
    );
  }
  if (missingInWorkflow.length > 0) {
    problems.push(
      `scripts/ci-local.mjs lists job(s) not present in ci.yml: ${missingInWorkflow.join(', ')}`,
    );
  }
  // Order must also match so the local sequence reflects the workflow's intended order.
  if (problems.length === 0 && workflowSuites.join(',') !== local.join(',')) {
    problems.push(
      `ci.yml suite order [${workflowSuites.join(', ')}] != ci-local.mjs order [${local.join(', ')}]`,
    );
  }
  return problems;
}

/** Strip a `#` comment from a line, ignoring `#` inside single/double quotes. */
function stripComment(line) {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === "'" && !inDouble) {
      inSingle = !inSingle;
    } else if (c === '"' && !inSingle) {
      inDouble = !inDouble;
    } else if (c === '#' && !inSingle && !inDouble) {
      return line.slice(0, i);
    }
  }
  return line;
}

/** @param {string} message */
function fail(message) {
  console.error(`FAIL: ${message}`);
  process.exit(1);
}
