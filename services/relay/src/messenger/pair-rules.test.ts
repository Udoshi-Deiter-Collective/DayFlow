import { describe, expect, it } from 'vitest';
import {
  AGE_BANDS,
  type AgeBand,
  type ContactMethod,
  isMinorBand,
  PAIR_RULES,
  ruleTable,
} from './pair-rules.js';

// Written out on purpose: a table derived from PAIR_RULES would agree with any mistake in it.
const EXPECTED: readonly (readonly [AgeBand, AgeBand, ContactMethod, boolean])[] = [
  ['13-15', '13-15', 'link', true],
  ['13-15', '13-15', 'code', true],
  ['13-15', '16-17', 'link', true],
  ['13-15', '16-17', 'code', true],
  ['13-15', '18+', 'link', false],
  ['13-15', '18+', 'code', true],
  ['16-17', '13-15', 'link', true],
  ['16-17', '13-15', 'code', true],
  ['16-17', '16-17', 'link', true],
  ['16-17', '16-17', 'code', true],
  ['16-17', '18+', 'link', false],
  ['16-17', '18+', 'code', true],
  ['18+', '13-15', 'link', false],
  ['18+', '13-15', 'code', true],
  ['18+', '16-17', 'link', false],
  ['18+', '16-17', 'code', true],
  ['18+', '18+', 'link', true],
  ['18+', '18+', 'code', true],
];

describe('pair rules', () => {
  it('cover every ordered pair with both methods', () => {
    expect(AGE_BANDS).toEqual(['13-15', '16-17', '18+']);
    expect(new Set(EXPECTED.map(([a, b, method]) => `${a} ${b} ${method}`)).size).toBe(18);
  });

  it.each(EXPECTED)('%s with %s by %s: %s', (a, b, method, allowed) => {
    expect(PAIR_RULES[a][b].includes(method)).toBe(allowed);
  });

  it('are symmetric', () => {
    for (const a of AGE_BANDS) {
      for (const b of AGE_BANDS) expect(PAIR_RULES[a][b]).toEqual(PAIR_RULES[b][a]);
    }
  });

  it('hold adults only while messaging for minors is off', () => {
    expect(ruleTable(false)).toEqual({ '18+': { '18+': ['link', 'code'] } });
  });

  it('hold every band while messaging for minors is on', () => {
    expect(ruleTable(true)).toEqual(PAIR_RULES);
  });

  it('survive JSON unchanged, because SQL receives them as jsonb', () => {
    for (const on of [true, false]) {
      expect(JSON.parse(JSON.stringify(ruleTable(on)))).toEqual(ruleTable(on));
    }
  });
});

describe('isMinorBand', () => {
  it.each([
    ['13-15', true],
    ['16-17', true],
    ['18+', false],
  ] as const)('%s: %s', (band, minor) => {
    expect(isMinorBand(band)).toBe(minor);
  });
});
