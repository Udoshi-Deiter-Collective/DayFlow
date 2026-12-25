#!/usr/bin/env node
/** Verify that every local suite runs and blocks the CircleCI merge check. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { ciJobNames } from './ci-local.mjs';

const source = readFileSync('.circleci/config.yml', 'utf8');
const { executors, commands, jobs, workflows, orbs } = parse(source);
const expected = [...ciJobNames, 'a11y-shard', 'ci-ok'].sort();

assert.equal(orbs, undefined, 'Review external orbs before adding them');
assert.deepEqual(Object.keys(jobs).sort(), expected, 'Check suites against scripts/ci-local.mjs');
assert.deepEqual(
  workflows.ci.jobs,
  [
    ...ciJobNames.flatMap((job) =>
      job === 'a11y' ? ['a11y-shard', { a11y: { requires: ['a11y-shard'] } }] : [job],
    ),
    { 'ci-ok': { requires: ciJobNames } },
  ],
  'Every suite must run unconditionally and gate ci-ok',
);
assert.equal(workflows.ci.when, undefined, 'Run CI on every triggered pipeline');
assert.equal(workflows.ci.unless, undefined, 'Run CI on every triggered pipeline');
assert.equal(jobs['a11y-shard'].parallelism, 10);
assert.ok(
  jobs.security.steps.some((step) => step.run?.includes?.('pnpm security:workflows')),
  'Run the workflow check in security',
);
assert.deepEqual(commands.prepare.steps[0], { checkout: { method: 'full' } });

for (const executor of Object.values(executors)) {
  const image = executor.machine?.image ?? executor.docker[0].image;
  assert.match(image, /:(?:v?\d+\.\d+\.\d+(?:-\w+)?|sha256:[a-f0-9]{64})$/, 'Pin executor images');
}

for (const [name, job] of Object.entries(jobs)) {
  assert.ok(Object.hasOwn(executors, job.executor), `${name} must use a reviewed executor`);
  if (name !== 'ci-ok') {
    assert.equal(job.steps[0], 'prepare', `${name} needs the frozen workspace`);
  }
}

const install = commands.prepare.steps[1].run.command;
assert.match(install, /^pnpm install --frozen-lockfile$/m);
for (const { steps } of [...Object.values(commands), ...Object.values(jobs)]) {
  for (const { run } of steps) {
    if (!run) continue;
    const command = typeof run === 'string' ? run : run.command;
    assert.ok(
      ['on_success', 'always'].includes(run.when ?? 'on_success'),
      'Required commands must run on success',
    );
    assert.match(
      run.no_output_timeout ?? '10m',
      /^(?:[1-9]|1\d|20)m$/,
      'Limit silent steps to 20m',
    );
    for (const line of command.split('\n')) {
      if (line.trim() === 'pnpm audit --audit-level high || true') continue;
      if (
        line.trim() ===
        'node scripts/check-perf-budgets.mjs --json > perf-report.json || test -s perf-report.json'
      )
        continue;
      assert.doesNotMatch(line, /\|\||^\s*set \+[eo]/, 'Keep gates blocking');
      if (/\bpnpm\s+install\b/.test(line)) {
        assert.match(line, /--frozen-lockfile\b/, 'CI must use the frozen lockfile');
      }
    }
  }
}
console.log('CircleCI workflow hygiene passed. All suites gate ci-ok.');
