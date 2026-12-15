import { describe, expect, it } from 'vitest';
import { canonicalJson, contentHash } from './hash.js';

describe('canonicalJson — recursive key sorting', () => {
  it('sorts object keys so {a,b} and {b,a} serialize identically', () => {
    expect(canonicalJson({ a: 1, b: 2 })).toBe(canonicalJson({ b: 2, a: 1 }));
  });

  it('sorts nested object keys recursively', () => {
    const x = { outer: { z: 1, a: 2 }, first: true };
    const y = { first: true, outer: { a: 2, z: 1 } };
    expect(canonicalJson(x)).toBe(canonicalJson(y));
  });

  it('preserves array order (arrays are ordered, not sorted)', () => {
    expect(canonicalJson([3, 1, 2])).not.toBe(canonicalJson([1, 2, 3]));
    expect(canonicalJson([1, 2, 3])).toBe('[1,2,3]');
  });

  it('serializes primitives deterministically', () => {
    expect(canonicalJson(42)).toBe('42');
    expect(canonicalJson('hi')).toBe('"hi"');
    expect(canonicalJson(true)).toBe('true');
    expect(canonicalJson(null)).toBe('null');
  });

  it('round-trips through JSON.parse to an equal structure', () => {
    const value = { b: [1, { d: 4, c: 3 }], a: 'x' };
    expect(JSON.parse(canonicalJson(value))).toEqual(value);
  });
});

describe('contentHash — deterministic FNV-1a', () => {
  it('returns a 16-char lowercase hex string', () => {
    expect(contentHash(['a', 'b'])).toMatch(/^[0-9a-f]{16}$/);
  });

  it('is stable — equal input yields equal output', () => {
    expect(contentHash(['weather', 'london', '2026'])).toBe(
      contentHash(['weather', 'london', '2026']),
    );
  });

  it('changes when any one field changes', () => {
    const base = contentHash(['weather', 'london', '2026']);
    expect(contentHash(['weather', 'paris', '2026'])).not.toBe(base);
    expect(contentHash(['weather', 'london', '2027'])).not.toBe(base);
  });

  it('is order-sensitive across parts (so field boundaries matter)', () => {
    expect(contentHash(['a', 'bc'])).not.toBe(contentHash(['ab', 'c']));
  });

  it('handles the empty input without throwing', () => {
    expect(contentHash([])).toMatch(/^[0-9a-f]{16}$/);
  });
});
