#!/usr/bin/env node
/**
 * scripts/check.mjs - the composite Phase-1 build gate behind `pnpm check`.
 *
 * THIS IS THE PHASE-EXIT GATE, NOT A PER-PLAN GATE. It stays RED until plan 06 lands,
 * because several of the gates below invoke scripts that later plans in this phase create
 * (check-core-purity.mjs -> plan 02, emit-tokens.mjs -> plan 03, validate-palette.mjs -> plan 04,
 * check-perf-budgets.mjs / check-bundle-composition.mjs -> plan 05, check-no-postinstall.mjs /
 * check-workflow-hygiene.mjs -> plan 06). Invoking one before its plan has run fails here with a
 * module-not-found error, which is the correct and expected mid-phase behaviour.
 *
 * Plans 01 through 05 verify with their own scripts DIRECTLY and MUST NOT invoke `pnpm check`.
 *
 * scripts/ci-local.mjs (plan 06) covers the same ground split across CI jobs. The two lists -
 * GATES below and ci-local.mjs's job matrix - MUST agree; a gate in one and not the other is a
 * hole in the phase-exit contract.
 *
 * Strict by design: a step whose target script file does not yet exist is a FAILURE, not a skip.
 */

import { spawnSync } from 'node:child_process';

/**
 * The full ordered Phase-1 gate list. Each entry is the name of a `pnpm` script declared in the
 * root package.json. The order is intentional: cheap static gates first, then tests, then build,
 * then the budget and security gates that need the build output.
 */
const GATES = [
  'lint',
  'typecheck',
  'boundaries',
  'boundaries:core-purity',
  'tokens:check',
  'validate:palette',
  'test',
  'build',
  'test:perf',
  'test:bundle',
  'security:deps',
  'security:licenses',
  'security:workflows',
];

/** @type {{ gate: string; status: 'PASS' | 'FAIL'; detail: string }[]} */
const results = [];

let failed = false;

for (const gate of GATES) {
  if (failed) {
    // Stop at the first failure: later gates are not run, and are not reported as skipped either -
    // the table only lists what was actually attempted.
    break;
  }

  const run = spawnSync('pnpm', ['run', gate], {
    stdio: 'inherit',
    shell: false,
    encoding: 'utf8',
  });

  // A nonzero exit - including the module-not-found error a missing target script produces, and
  // the ENOENT that spawnSync surfaces if the command itself cannot be launched - is a FAILURE.
  // There is deliberately no "skip" branch: a gate whose script is absent is red, not green.
  if (run.error || run.status !== 0) {
    failed = true;
    const detail = run.error
      ? `could not run (${run.error.code ?? run.error.message})`
      : `exited ${run.status}`;
    results.push({ gate, status: 'FAIL', detail });
  } else {
    results.push({ gate, status: 'PASS', detail: 'exited 0' });
  }
}

const width = Math.max(...GATES.map((g) => g.length), 'gate'.length);
const line = `+-${'-'.repeat(width)}-+--------+`;

console.log('');
console.log(line);
console.log(`| ${'gate'.padEnd(width)} | status |`);
console.log(line);
for (const { gate, status } of results) {
  console.log(`| ${gate.padEnd(width)} | ${status.padEnd(6)} |`);
}
console.log(line);

const ran = results.length;
const passed = results.filter((r) => r.status === 'PASS').length;
console.log(`\n${passed}/${GATES.length} gates passed (${ran} attempted).`);

if (failed) {
  const firstFail = results.find((r) => r.status === 'FAIL');
  if (firstFail) {
    console.error(`\nFAILED at gate "${firstFail.gate}": ${firstFail.detail}`);
  }
  process.exit(1);
}

console.log('\nAll Phase-1 gates passed.');
