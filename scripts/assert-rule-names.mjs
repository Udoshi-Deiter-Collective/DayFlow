#!/usr/bin/env node
/**
 * Static assertion on the boundary rule set, independent of running dependency-cruiser.
 *
 * Guards the CONTRACT of tools/boundary-rules.cjs: the nine named rules exist, in the exact order
 * the plan and the meta-test depend on, every rule is error-severity (FOUND-01: violations fail
 * CI, never warn), and every rule carries a non-empty comment naming the requirement or ADR it
 * enforces. A reordering, a demoted severity, or a dropped comment fails loudly here.
 */
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(scriptDir, '..');
const require = createRequire(import.meta.url);
const { boundaryRules } = require(resolve(repoRoot, 'tools', 'boundary-rules.cjs'));

const EXPECTED_NAMES = [
  'no-unresolvable-import',
  'core-no-runtime-deps',
  'core-no-node-builtins',
  'core-imports-nothing-from-repo',
  'forms-no-ui',
  'connectors-no-transport',
  'no-charting-library',
  'no-app-imports-app',
  'no-package-imports-app',
];

/** @type {string[]} */
const problems = [];

const rules = boundaryRules('');
const actualNames = rules.map((r) => r.name);

if (actualNames.length !== EXPECTED_NAMES.length) {
  problems.push(
    `expected ${EXPECTED_NAMES.length} rules, found ${actualNames.length}: ${actualNames.join(', ')}`,
  );
}

for (let i = 0; i < EXPECTED_NAMES.length; i += 1) {
  if (actualNames[i] !== EXPECTED_NAMES[i]) {
    problems.push(
      `rule ${i}: expected "${EXPECTED_NAMES[i]}", found "${actualNames[i] ?? '(missing)'}"`,
    );
  }
}

for (const rule of rules) {
  if (rule.severity !== 'error') {
    problems.push(`rule "${rule.name}" has severity "${rule.severity}", expected "error"`);
  }
  if (typeof rule.comment !== 'string' || rule.comment.trim().length === 0) {
    problems.push(`rule "${rule.name}" has an empty comment`);
  }
}

if (problems.length > 0) {
  console.error('boundary rule-name contract FAILED:');
  for (const p of problems) {
    console.error(`  ${p}`);
  }
  process.exit(1);
}

console.log(`boundary rule-name contract OK: ${actualNames.length} named error-severity rules.`);
