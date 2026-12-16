import { describe, expect, it } from 'vitest';
import { classifyTier, specForTier, tierCap } from './tiers.js';
import { TIER_SPECS } from './types.js';

describe('classifyTier — band lookup (ENGINE.md Stage 5)', () => {
  it('maps scores to tiers by the highest band they meet', () => {
    expect(classifyTier(0.9, TIER_SPECS)).toBe('hero');
    expect(classifyTier(0.82, TIER_SPECS)).toBe('hero');
    expect(classifyTier(0.6, TIER_SPECS)).toBe('primary');
    expect(classifyTier(0.4, TIER_SPECS)).toBe('standard');
    expect(classifyTier(0.2, TIER_SPECS)).toBe('compact');
    expect(classifyTier(0.1, TIER_SPECS)).toBe('shelved');
    expect(classifyTier(0, TIER_SPECS)).toBe('shelved');
  });

  it('falls back to shelved when given empty specs (stays total)', () => {
    expect(classifyTier(0.5, [])).toBe('shelved');
  });
});

describe('tierCap — per-tier max count', () => {
  it('returns the ENGINE.md Stage 5 caps', () => {
    expect(tierCap('hero', TIER_SPECS)).toBe(1);
    expect(tierCap('primary', TIER_SPECS)).toBe(4);
    expect(tierCap('standard', TIER_SPECS)).toBe(8);
    expect(tierCap('compact', TIER_SPECS)).toBe(12);
    expect(tierCap('shelved', TIER_SPECS)).toBeNull(); // unbounded
  });

  it('returns null for an unknown tier', () => {
    // @ts-expect-error — intentionally passing a non-tier to exercise the fallback.
    expect(tierCap('nope', TIER_SPECS)).toBeNull();
  });
});

describe('specForTier — full spec lookup', () => {
  it('returns the matching spec', () => {
    expect(specForTier('hero', TIER_SPECS)?.colSpan12).toBe(6);
    expect(specForTier('compact', TIER_SPECS)?.rowSpan).toBe(1);
  });

  it('returns undefined for an unknown tier', () => {
    // @ts-expect-error — intentionally passing a non-tier to exercise the undefined path.
    expect(specForTier('nope', TIER_SPECS)).toBeUndefined();
  });
});
