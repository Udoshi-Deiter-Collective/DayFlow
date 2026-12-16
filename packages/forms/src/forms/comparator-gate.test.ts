import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ComparatorSpec, QuantitativeInput, StatTileInput, StatusListInput } from './types.js';

describe('comparator requirement (FORM-02 / D-12)', () => {
  it('typechecks a quantitative input WITH a comparator', () => {
    const input: StatTileInput = {
      comparator: { kind: 'target', value: 10000, label: 'Daily goal' },
      label: 'Steps',
      value: 8420,
    };
    expect(input.comparator.kind).toBe('target');
  });

  it('fails to typecheck a quantitative input WITHOUT a comparator', () => {
    // @ts-expect-error FORM-02: QuantitativeInput.comparator is REQUIRED. If the field ever becomes
    // optional this @ts-expect-error goes unused and the test file fails to compile — the type-level
    // proof that omission is impossible.
    const missing: QuantitativeInput = { label: 'Steps' };
    // Reference `missing` so noUnusedVariables stays quiet; the proof is the @ts-expect-error above.
    expect(missing).toBeDefined();
  });

  // Note: the `comparator: undefined` escape hatch is proven to fail by the GritQL meta-test at the
  // bottom of this file (the backstop fires on that exact literal). A static `comparator: undefined`
  // line is NOT kept here because the plugin — correctly — flags it as a lint error in this file,
  // which is the very behavior the meta-test asserts. tsc + GritQL together close both the omission
  // and the undefined-literal cases.

  it('allows a non-quantitative form (status list) to carry NO comparator', () => {
    const statusList: StatusListInput = {
      rows: [{ status: 'warning', label: 'Battery', value: '18%', action: 'Charge' }],
    };
    expect(statusList.rows).toHaveLength(1);
  });
});

describe('ComparatorSpec kinds (all four variants construct)', () => {
  it('target carries a value and a label', () => {
    const c: ComparatorSpec = { kind: 'target', value: 10000, label: 'Daily goal' };
    expect(c).toStrictEqual({ kind: 'target', value: 10000, label: 'Daily goal' });
  });

  it('baseline carries an envelope and a label', () => {
    const c: ComparatorSpec = { kind: 'baseline', envelope: [6200, 9800], label: 'Your usual' };
    expect(c.kind === 'baseline' && c.envelope).toStrictEqual([6200, 9800]);
  });

  it('priorPeriod carries a value and a named period', () => {
    const c: ComparatorSpec = { kind: 'priorPeriod', value: 7800, period: 'last week' };
    expect(c.kind === 'priorPeriod' && c.period).toBe('last week');
  });

  it('normative carries a band and a label', () => {
    const c: ComparatorSpec = { kind: 'normative', band: [7000, 10000], label: 'Recommended' };
    expect(c.kind === 'normative' && c.band).toStrictEqual([7000, 10000]);
  });
});

// Repo root is five levels up from this file: forms/ → src/ → packages/forms/ → packages/ → root.
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
// The probe MUST live inside packages/forms/** so the comparator-required.grit plugin scans it.
const PROBE_DIR = `${REPO_ROOT}/packages/forms/src`;

// Run `biome check` on a single path, returning the combined output. biome exits non-zero on error,
// so a thrown error still carries stdout/stderr — we capture and inspect that.
const biomeCheck = (filePath: string): string => {
  try {
    return execFileSync('pnpm', ['exec', 'biome', 'check', '--no-errors-on-unmatched', filePath], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (err: unknown) {
    const e = err as { stdout?: string; stderr?: string };
    return `${e.stdout ?? ''}${e.stderr ?? ''}`;
  }
};

describe('comparator-required GritQL backstop fires (FORM-02 / D-12, Pitfall 7)', () => {
  let probeDir = '';
  let probePath = '';

  beforeAll(() => {
    // A real temp directory nested under packages/forms/src so the plugin include matches, then a
    // probe file holding each escape hatch the type checker cannot see.
    probeDir = mkdtempSync(`${PROBE_DIR}/__comparator_probe__`);
    probePath = `${probeDir}/probe.ts`;
    writeFileSync(
      probePath,
      [
        "const bad = { comparator: undefined, label: 'x' };",
        'const sneaky = bad as any;',
        'const double = bad as unknown as number;',
        'export { bad, sneaky, double };',
        '',
      ].join('\n'),
    );
  });

  afterAll(() => {
    if (probeDir) rmSync(probeDir, { recursive: true, force: true });
  });

  it('reports the comparator diagnostic on an escape-hatch probe staged inside packages/forms', () => {
    const output = biomeCheck(probePath);
    expect(output).toContain('comparator');
    expect(output).toContain('FORM-02');
  });
});
