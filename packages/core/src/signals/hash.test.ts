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

  it('keeps field boundaries significant even when parts contain spaces (WR-03)', () => {
    // RSS hashes [title, link, date] and titles routinely contain spaces: a space separator would
    // make ['a b','c'] and ['a','b c'] collide and silently dedupe two distinct feed items.
    expect(contentHash(['a b', 'c'])).not.toBe(contentHash(['a', 'b c']));
  });

  it('distinguishes non-Latin-1 characters from their low-byte Latin-1 shadow (WR-03)', () => {
    // 'š' is U+0161; folding onto the low byte would hash it as 'a' (0x61).
    expect(contentHash(['š'])).not.toBe(contentHash(['a']));
    // Two different code units sharing a low byte must hash differently (U+014D vs U+004D).
    expect(contentHash(['ō'])).not.toBe(contentHash(['M']));
    expect(contentHash(['日本'])).not.toBe(contentHash(['本日']));
  });

  it('handles the empty input without throwing', () => {
    expect(contentHash([])).toMatch(/^[0-9a-f]{16}$/);
  });
});
