import { describe, expect, it } from 'vitest';

import { THEMES } from '../themes/index.js';
import type { Theme } from '../types.js';
import { CONTRAST_EXEMPT_BY_ROLE, PALETTE_RULES, validateTheme } from './rules.js';

const lumenLight = THEMES['lumen-light'];

describe('PALETTE_RULES metadata', () => {
  it('has exactly the eleven named rule ids', () => {
    expect(PALETTE_RULES.map((rule) => rule.id)).toEqual([
      'lightness-band',
      'chroma-floor',
      'normal-vision-separation',
      'cvd-adjacent-separation',
      'text-contrast-floor',
      'chrome-contrast-floor',
      'diverging-neutral-midpoint',
      'sequential-monotonic-lightness',
      'categorical-surface-contrast',
      'status-surface-contrast',
      'cvd-all-pairs-separation',
    ]);
  });

  it('has exactly 8 blocking rules and exactly 3 reported rules', () => {
    expect(PALETTE_RULES.filter((rule) => rule.blocking)).toHaveLength(8);
    expect(PALETTE_RULES.filter((rule) => !rule.blocking)).toHaveLength(3);
  });

  it('gives every rule a unique id, a blocking boolean, and a substantive rationale', () => {
    const ids = new Set(PALETTE_RULES.map((rule) => rule.id));
    expect(ids.size).toBe(PALETTE_RULES.length);
    for (const rule of PALETTE_RULES) {
      expect(typeof rule.blocking).toBe('boolean');
      expect(rule.rationale.length).toBeGreaterThanOrEqual(40);
    }
  });

  it('names the two decorative chrome tokens as exempt by role', () => {
    expect(CONTRAST_EXEMPT_BY_ROLE).toEqual(['chrome.gridline', 'chrome.baseline']);
  });
});

describe('validateTheme on the shipped lumen-light surface', () => {
  const result = validateTheme(lumenLight);

  it('blocks exactly the two tritanopia slot-4/slot-5 entries and nothing else', () => {
    expect(result.blocking.map((f) => `${f.ruleId}:${f.subject}`)).toEqual([
      'cvd-adjacent-separation:cat-4|cat-5|trit',
    ]);
  });

  it('records the measured tritanopia separation at approximately 7.5 against the threshold 8', () => {
    const finding = result.blocking[0];
    expect(finding?.measured).toBeCloseTo(7.5, 1);
    expect(finding?.threshold).toBe(8);
  });

  it('reports the three non-blocking rule families without blocking them', () => {
    const reportedRules = new Set(result.reported.map((f) => f.ruleId));
    expect(reportedRules).toEqual(
      new Set([
        'categorical-surface-contrast',
        'status-surface-contrast',
        'cvd-all-pairs-separation',
      ]),
    );
  });

  it('is deterministic: two runs produce byte-identical findings', () => {
    expect(validateTheme(lumenLight)).toEqual(validateTheme(lumenLight));
  });
});

describe('validateTheme on mutated negative fixtures', () => {
  it('reports lightness-band and chroma-floor failures naming slot 4 when slot 4 is near-white', () => {
    const mutated: Theme = {
      ...lumenLight,
      categorical: [
        lumenLight.categorical[0],
        lumenLight.categorical[1],
        lumenLight.categorical[2],
        '#fcfcfb',
        lumenLight.categorical[4],
        lumenLight.categorical[5],
        lumenLight.categorical[6],
        lumenLight.categorical[7],
      ],
    };
    const { blocking } = validateTheme(mutated);
    const hits = blocking.filter((f) => f.subject === 'cat-4');
    expect(hits.map((f) => f.ruleId).sort()).toEqual(['chroma-floor', 'lightness-band']);
  });

  it('reports a text-contrast-floor failure naming ink.primary and both surfaces when primary is light gray', () => {
    const mutated: Theme = {
      ...lumenLight,
      ink: { ...lumenLight.ink, primary: '#cccccc' },
    };
    const { blocking } = validateTheme(mutated);
    const hits = blocking.filter((f) => f.ruleId === 'text-contrast-floor');
    expect(hits.map((f) => f.subject).sort()).toEqual([
      'ink.primary|surface.chart',
      'ink.primary|surface.page',
    ]);
  });

  it('reports a diverging-neutral-midpoint failure when the midpoint carries a hue', () => {
    const mutated: Theme = { ...lumenLight, divergingMidpoint: '#2a78d6' };
    const { blocking } = validateTheme(mutated);
    expect(blocking.some((f) => f.ruleId === 'diverging-neutral-midpoint')).toBe(true);
  });
});
