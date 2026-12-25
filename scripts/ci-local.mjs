#!/usr/bin/env node
/**
 * scripts/ci-local.mjs — reproduce the PR gate locally, in the same order CI runs it.
 *
 * `pnpm ci` runs every Phase-1 CI suite the way `.github/workflows/ci.yml` does, stops at the first
 * failure, and prints a per-suite pass/fail table. A contributor can reproduce the exact gate that
 * guards `main` without reading YAML or waiting on a runner.
 *
 * SINGLE SOURCE OF TRUTH for the job-name list is the CI_JOBS array below. It MUST stay in step
 * with the `name:` values of the suite jobs in `.github/workflows/ci.yml`:
 * scripts/check-workflow-hygiene.mjs asserts, mechanically, that the two match — so a job added to
 * one and forgotten in the other fails the `security` gate. The `ci-ok` aggregator and the
 * commented `replay` stub are workflow-only (there is no local equivalent of "all jobs succeeded")
 * and are deliberately NOT in this array; the hygiene checker knows to exclude them.
 *
 * Each entry lists the shell commands that job runs, in order. The commands are the same `pnpm`
 * scripts the workflow invokes — the local run and the PR gate cannot drift because they call the
 * identical script names. Two suites (visual, a11y) need a browser the plain local run may not have;
 * they are marked `browser: true` and skipped with a loud note unless RUN_BROWSER=1, because a
 * contributor's first `pnpm ci` should not fail on a missing Playwright download rather than on
 * their actual change. CI always runs them (the workflow has the browser), and that is where they
 * are authoritative.
 */

import { spawnSync } from 'node:child_process';

/**
 * The CI suite jobs, in workflow order. `job` matches the `name:` in ci.yml character for
 * character. `cmds` is the ordered command list; a job fails on the first non-zero command.
 * `browser: true` marks a job that needs a real browser — skipped locally unless RUN_BROWSER=1.
 *
 * @type {{ job: string; cmds: string[][]; browser?: boolean }[]}
 */
const CI_JOBS = [
  { job: 'lint', cmds: [['pnpm', 'run', 'lint']] },
  { job: 'typecheck', cmds: [['pnpm', 'run', 'typecheck']] },
  {
    job: 'boundaries',
    cmds: [
      ['pnpm', 'run', 'boundaries'],
      ['pnpm', 'run', 'boundaries:core-purity'],
      ['pnpm', 'run', 'typecheck'],
      ['pnpm', 'run', 'check:actions'],
      ['pnpm', 'run', 'test:check-actions'],
      ['pnpm', 'exec', 'vitest', 'run', '--project', 'boundaries'],
    ],
  },
  {
    job: 'palette',
    // typecheck first: the validator imports packages/tokens/dist, which tsc -b produces.
    cmds: [
      ['pnpm', 'run', 'typecheck'],
      ['pnpm', 'run', 'tokens:check'],
      ['pnpm', 'run', 'validate:palette'],
    ],
  },
  {
    job: 'unit',
    cmds: [
      ['pnpm', 'run', 'test'],
      // Only the core project, as in ci.yml. Other projects load the compiled copy of core, and a
      // merged report counts those functions a second time, as uncovered.
      ['pnpm', 'run', 'test:core:coverage'],
    ],
  },
  { job: 'build', cmds: [['pnpm', 'run', 'build']] },
  {
    job: 'visual',
    browser: true,
    cmds: [
      ['pnpm', 'run', 'build'],
      ['pnpm', 'run', 'test:forms'],
    ],
  },
  {
    job: 'a11y',
    browser: true,
    cmds: [
      ['pnpm', 'run', 'build'],
      ['pnpm', 'exec', 'playwright', 'install', '--with-deps', 'chromium'],
      ['pnpm', 'run', 'test:a11y'],
    ],
  },
  {
    job: 'perf',
    cmds: [
      ['pnpm', 'run', 'build'],
      ['pnpm', 'run', 'test:perf'],
      ['pnpm', 'run', 'test:bundle'],
    ],
  },
  {
    job: 'security',
    // gitleaks runs only in CI (it downloads a pinned, checksum-verified binary there). Locally the
    // security suite is the gate scripts that need no network; `pnpm audit` is advisory here.
    cmds: [
      ['pnpm', 'run', 'security:deps'],
      ['pnpm', 'run', 'security:licenses'],
      ['node', '--test', 'scripts/check-web-licenses.test.mjs'],
      ['pnpm', 'run', 'security:bridges'],
      ['node', '--test', 'scripts/check-no-bridges.test.mjs'],
      ['pnpm', 'run', 'security:workflows'],
      ['pnpm', 'audit', '--audit-level', 'high', '--prod'],
    ],
  },
  {
    // Phase-2 cross-package integration: store SQL round-trips (node:sqlite) + connector normalizer
    // matrices. Needs no browser — these run in plain Node, so they run locally by default.
    job: 'integration',
    cmds: [
      ['pnpm', 'run', 'test:store'],
      ['pnpm', 'run', 'test:connectors'],
    ],
  },
  {
    // The relay's tests with a throwaway Postgres 17. Needs Docker.
    job: 'relay-database',
    cmds: [
      ['pnpm', 'run', 'typecheck'],
      ['pnpm', 'run', 'test:relay:database'],
    ],
  },
];

// Exported for scripts/check-workflow-hygiene.mjs to read without executing anything.
export const ciJobNames = CI_JOBS.map((j) => j.job);

// Guard: when run as a module (hygiene checker import), do not execute the pipeline.
const invokedDirectly = import.meta.url === `file://${process.argv[1]}`;
if (invokedDirectly) {
  runPipeline();
}

function runPipeline() {
  const runBrowser = process.env['RUN_BROWSER'] === '1';

  /** @type {{ job: string; status: 'PASS' | 'FAIL' | 'SKIP'; detail: string }[]} */
  const results = [];
  let failed = false;

  for (const { job, cmds, browser } of CI_JOBS) {
    if (failed) {
      break;
    }

    if (browser && !runBrowser) {
      results.push({
        job,
        status: 'SKIP',
        detail: 'browser suite — set RUN_BROWSER=1 to run locally; CI always runs it',
      });
      continue;
    }

    console.log(`\n=== ${job} ===`);
    let jobFailed = false;
    let detail = 'ok';

    for (const cmd of cmds) {
      console.log(`$ ${cmd.join(' ')}`);
      const run = spawnSync(cmd[0], cmd.slice(1), {
        stdio: 'inherit',
        shell: false,
        encoding: 'utf8',
      });
      if (run.error || run.status !== 0) {
        jobFailed = true;
        detail = run.error
          ? `could not run "${cmd.join(' ')}" (${run.error.code ?? run.error.message})`
          : `"${cmd.join(' ')}" exited ${run.status}`;
        break;
      }
    }

    if (jobFailed) {
      failed = true;
      results.push({ job, status: 'FAIL', detail });
    } else {
      results.push({ job, status: 'PASS', detail: 'ok' });
    }
  }

  printTable(results);

  if (failed) {
    const firstFail = results.find((r) => r.status === 'FAIL');
    if (firstFail) {
      console.error(`\nFAILED at job "${firstFail.job}": ${firstFail.detail}`);
    }
    process.exit(1);
  }

  const skipped = results.filter((r) => r.status === 'SKIP');
  if (skipped.length > 0) {
    console.log(
      `\nAll run suites passed. ${skipped.length} browser suite(s) skipped locally ` +
        `(${skipped.map((s) => s.job).join(', ')}); they run in CI. Use RUN_BROWSER=1 to run them here.`,
    );
  } else {
    console.log('\nAll CI suites passed locally.');
  }
}

/** Print a per-suite status table so a contributor sees the whole gate at a glance. */
function printTable(results) {
  const width = Math.max(...CI_JOBS.map((j) => j.job.length), 'suite'.length);
  const line = `+-${'-'.repeat(width)}-+--------+`;
  console.log('');
  console.log(line);
  console.log(`| ${'suite'.padEnd(width)} | status |`);
  console.log(line);
  for (const { job, status } of results) {
    console.log(`| ${job.padEnd(width)} | ${status.padEnd(6)} |`);
  }
  console.log(line);
  const passed = results.filter((r) => r.status === 'PASS').length;
  console.log(`\n${passed}/${CI_JOBS.length} suites passed (${results.length} attempted).`);
}
