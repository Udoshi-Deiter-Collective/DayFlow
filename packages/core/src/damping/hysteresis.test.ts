import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { TIER_SPECS } from '../layout/types.js';
import type { SizeTier } from '../salience/types.js';
import { HYSTERESIS_DELTA, resolveTierWithHysteresis } from './hysteresis.js';

describe('resolveTierWithHysteresis — δ=0.06 band (ENG-03)', () => {
  it('exposes δ = 0.06', () => {
    expect(HYSTERESIS_DELTA).toBe(0.06);
  });

  it('cold start (no current tier) classifies strictly by band', () => {
    // 0.9 → hero, 0.6 → primary, 0.4 → standard, 0.2 → compact, 0.1 → shelved.
    expect(resolveTierWithHysteresis(0.9, undefined, TIER_SPECS)).toBe('hero');
    expect(resolveTierWithHysteresis(0.6, undefined, TIER_SPECS)).toBe('primary');
    expect(resolveTierWithHysteresis(0.4, undefined, TIER_SPECS)).toBe('standard');
    expect(resolveTierWithHysteresis(0.2, undefined, TIER_SPECS)).toBe('compact');
    expect(resolveTierWithHysteresis(0.1, undefined, TIER_SPECS)).toBe('shelved');
  });

  it('a widget oscillating ±0.05 around the standard↔primary boundary (0.58) stays put', () => {
    // currentTier = standard. Boundary to primary is 0.58; promotion needs > 0.58 + 0.06 = 0.64.
    // 0.58 + 0.05 = 0.63 < 0.64 → must NOT promote.
    expect(resolveTierWithHysteresis(0.63, 'standard', TIER_SPECS)).toBe('standard');
    // currentTier = primary. Demotion needs < 0.58 - 0.06 = 0.52. 0.58 - 0.05 = 0.53 > 0.52 → stay.
    expect(resolveTierWithHysteresis(0.53, 'primary', TIER_SPECS)).toBe('primary');
  });

  it('crossing a boundary by +0.07 (> δ) DOES promote', () => {
    // standard → primary needs > 0.64. 0.58 + 0.07 = 0.65 > 0.64 → promote.
    expect(resolveTierWithHysteresis(0.65, 'standard', TIER_SPECS)).toBe('primary');
  });

  it('crossing a boundary downward by more than δ DOES demote', () => {
    // primary → below needs < 0.52. 0.58 - 0.07 = 0.51 < 0.52 → demote to standard.
    expect(resolveTierWithHysteresis(0.51, 'primary', TIER_SPECS)).toBe('standard');
  });

  it('promotion jumps more than one tier if the score clears the band + δ', () => {
    // shelved → a 0.9 score is well above hero + δ; it should resolve to hero directly.
    expect(resolveTierWithHysteresis(0.9, 'shelved', TIER_SPECS)).toBe('hero');
  });

  it('demotion drops more than one tier if the score falls far below', () => {
    // hero → 0.05 clears every demotion dead-band down to shelved
    // (compact→shelved needs < 0.16 - 0.06 = 0.10; 0.05 < 0.10 → shelved).
    expect(resolveTierWithHysteresis(0.05, 'hero', TIER_SPECS)).toBe('shelved');
  });

  it('a score exactly in the compact→shelved dead-band (0.10–0.16) keeps compact', () => {
    // Demotion compact→shelved needs score < 0.16 - 0.06 = 0.10. A score of 0.1 is NOT below it, so a
    // compact widget stays compact — the hysteresis dead-band at work.
    expect(resolveTierWithHysteresis(0.1, 'compact', TIER_SPECS)).toBe('compact');
  });

  it('is pure and total — any score in [0,1] with any current tier returns a valid tier', () => {
    const tiers: readonly (SizeTier | undefined)[] = [
      undefined,
      'hero',
      'primary',
      'standard',
      'compact',
      'shelved',
    ];
    fc.assert(
      fc.property(
        fc.float({ min: 0, max: 1, noNaN: true }),
        fc.constantFrom(...tiers),
        (score, current) => {
          const tier = resolveTierWithHysteresis(score, current, TIER_SPECS);
          const valid = TIER_SPECS.some((s) => s.tier === tier);
          // Determinism: same inputs twice → same tier.
          const again = resolveTierWithHysteresis(score, current, TIER_SPECS);
          return valid && tier === again;
        },
      ),
    );
  });
});
