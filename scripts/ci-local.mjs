#!/usr/bin/env node
/**
 * scripts/ci-local.mjs — reproduce the PR gate locally, in the same order CI runs it.
 *
 * Run with pnpm run ci. Set RUN_BROWSER=1 to include Playwright.
 * scripts/check-workflow-hygiene.mjs checks the suite IDs against .circleci/config.yml.
 * CircleCI also runs network-dependent security checks and splits accessibility over ten nodes.
 */

import { spawnSync } from 'node:child_process';

/**
 * The CI suite jobs, in workflow order. `job` matches the job ID in config.yml character for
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
      // Only the core project, as in CircleCI. Other projects load the compiled copy of core, and a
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
