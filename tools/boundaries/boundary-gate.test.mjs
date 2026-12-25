import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Meta-test for the boundary gate (threat T-02-02).
 *
 * This does NOT test application code. It proves that the boundary RULES still fire, by running
 * `pnpm boundaries:fixtures` against `tools/boundary-fixtures/` — a deliberately broken tree — and
 * asserting each named rule appears in the output. If a rule silently stops matching, or a new rule
 * is added without a fixture (or a recorded exemption), this test fails.
 *
 * The rules are resolved relative to the repo ROOT, not to this file, so a wrong working directory
 * fails loudly instead of silently cruising nothing.
 */

const repoRoot = process.cwd();

// Fail loudly if Vitest is launched from somewhere that is not the workspace root: depcruise would
// then cruise the wrong (or an empty) tree and every assertion below would pass vacuously.
if (!existsSync(join(repoRoot, 'pnpm-workspace.yaml'))) {
  throw new Error(
    `boundary-gate.test.mjs must run from the repo root (cwd=${repoRoot}); pnpm-workspace.yaml not found there.`,
  );
}

const require = createRequire(import.meta.url);
const { boundaryRules } = require(join(repoRoot, 'tools', 'boundary-rules.cjs'));

/**
 * Expectation per rule name.
 * - `expectFixture: true`  — a fixture exists and the rule MUST be observed firing.
 * - `expectFixture: false` — the rule is deliberately unfixturable; it is asserted present in the
 *   rule set but not observed firing. The `reason` is recorded so the exemption is never silent.
 */
const RULE_EXPECTATIONS = {
  'no-unresolvable-import': { expectFixture: true },
  'core-no-runtime-deps': { expectFixture: true },
  'core-no-node-builtins': { expectFixture: true },
  'core-imports-nothing-from-repo': {
    expectFixture: false,
    reason:
      'Covered transitively: any cross-package import from core also trips a more specific rule. ' +
      'A dedicated fixture would duplicate core-no-runtime-deps / core-no-node-builtins coverage.',
  },
  'forms-no-ui': { expectFixture: true },
  'connectors-no-transport': { expectFixture: true },
  'no-charting-library': {
    expectFixture: false,
    reason:
      'Fixturing it would require installing a banned charting library, which defeats the purpose ' +
      'of the rule. Asserted present in the rule set instead.',
  },
  'no-app-imports-app': { expectFixture: true },
  'no-package-imports-app': { expectFixture: true },
  'matrix-sdk-only-in-messenger': { expectFixture: true },
};

/** Run `pnpm boundaries:fixtures`, capturing stdout even on the expected non-zero exit. */
const runFixtureGate = () => {
  try {
    const out = execFileSync('pnpm', ['boundaries:fixtures'], {
      cwd: repoRoot,
      encoding: 'utf8',
    });
    return { exitCode: 0, output: out };
  } catch (err) {
    // depcruise exits with the violation count; execFileSync throws, carrying stdout on the error.
    const stdout = typeof err?.stdout === 'string' ? err.stdout : '';
    const status = typeof err?.status === 'number' ? err.status : 1;
    return { exitCode: status, output: stdout };
  }
};

describe('boundary gate', () => {
  const { exitCode, output } = runFixtureGate();
  const ruleNames = boundaryRules('').map((r) => r.name);

  it('fails against the deliberately broken fixture tree (a passing fixture tree means the gate is broken)', () => {
    expect(exitCode).not.toBe(0);
  });

  it('every rule in the set has a recorded expectation (adding a rule without one fails here)', () => {
    const missing = ruleNames.filter((name) => !(name in RULE_EXPECTATIONS));
    expect(
      missing,
      `rules with no fixture and no recorded exemption: ${missing.join(', ')}`,
    ).toEqual([]);
  });

  for (const name of ruleNames) {
    const expectation = RULE_EXPECTATIONS[name];
    if (expectation?.expectFixture) {
      it(`rule "${name}" is observed firing on its fixture`, () => {
        expect(output).toContain(`error ${name}:`);
      });
    } else {
      it(`rule "${name}" is present in the set (unfixturable: ${expectation?.reason ?? 'no reason recorded'})`, () => {
        expect(ruleNames).toContain(name);
        expect(
          expectation?.reason,
          `unfixturable rule "${name}" needs a recorded reason`,
        ).toBeTruthy();
      });
    }
  }

  it('reports each name of the Matrix SDK, and a second file beside the one exception', () => {
    const reported = output
      .split('\n')
      .filter((line) => line.includes('error matrix-sdk-only-in-messenger:'));
    const from = (file, target) =>
      reported.filter((line) => line.includes(file) && line.split('→')[1]?.includes(target));
    expect(from('apps/web/imports-matrix-sdk.ts', 'matrix-js-sdk')).toHaveLength(1);
    expect(from('apps/web/imports-matrix-sdk.ts', '@matrix-org/')).toHaveLength(1);
    expect(from('integration/second-sdk-user.itest.ts', 'matrix-js-sdk')).toHaveLength(1);
    expect(reported).toHaveLength(3);
  });

  it('the negative control packages/core/src/clean.ts produces no violation', () => {
    expect(output).not.toContain('packages/core/src/clean.ts');
  });
});
