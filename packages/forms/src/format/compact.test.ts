import { describe, expect, it } from 'vitest';
import { compact } from './compact.js';

describe('compact — auto-compact number formatting', () => {
  it('shows values under 10,000 in full with thousands grouping', () => {
    expect(compact(1284)).toBe('1,284');
    expect(compact(999)).toBe('999');
    expect(compact(9999)).toBe('9,999');
  });

  it('compacts thousands to K with one trimmed decimal', () => {
    expect(compact(12900)).toBe('12.9K');
    expect(compact(10000)).toBe('10K');
    expect(compact(150000)).toBe('150K');
  });

  it('compacts millions to M with one trimmed decimal', () => {
    expect(compact(4_200_000)).toBe('4.2M');
    expect(compact(1_000_000)).toBe('1M');
  });

  it('compacts billions to B', () => {
    expect(compact(3_000_000_000)).toBe('3B');
  });

  it('prefixes a currency symbol', () => {
    expect(compact(1284, { currency: 'USD' })).toBe('$1,284');
    expect(compact(4_200_000, { currency: 'USD' })).toBe('$4.2M');
    expect(compact(50, { currency: 'EUR' })).toBe('€50');
  });

  it('handles zero and negatives with the sign leading the token', () => {
    expect(compact(0)).toBe('0');
    expect(compact(-1284)).toBe('-1,284');
    expect(compact(-4_200_000, { currency: 'USD' })).toBe('-$4.2M');
  });

  it('falls back to the ISO code for an unknown currency', () => {
    expect(compact(50, { currency: 'CHF' })).toBe('CHF 50');
  });

  // WR-01: fractional values below the compact threshold must not be corrupted — the decimal point
  // was previously grouped as a digit position ('12,.27'). The live daylight arc-meter path feeds
  // 2-decimal floats into compact(), so this is a render-correctness defect, not a cosmetic one.
  it('keeps fractional values below 10,000 intact — the decimal is never grouped (WR-01)', () => {
    expect(compact(12.27)).toBe('12.27');
    expect(compact(1284.5)).toBe('1,284.5');
    expect(compact(-12.27)).toBe('-12.27');
    expect(compact(0.5)).toBe('0.5');
  });
});
