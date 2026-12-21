import { describe, expect, it } from 'vitest';
import { MINDFUL_BATCH, pageSlice, remaining, showMoreLabel } from './mindfulPaging';

const items = (n: number): readonly number[] => Array.from({ length: n }, (_, i) => i);

describe('mindful paging (D-20)', () => {
  it('pages in batches of five', () => {
    expect(MINDFUL_BATCH).toBe(5);
  });

  it('pageSlice(items, 1) returns the first five', () => {
    expect(pageSlice(items(12), 1)).toEqual([0, 1, 2, 3, 4]);
  });

  it('pageSlice(items, 2) returns the first ten', () => {
    expect(pageSlice(items(12), 2)).toEqual(items(10));
  });

  it('never returns more than the list holds', () => {
    expect(pageSlice(items(3), 4)).toEqual([0, 1, 2]);
    expect(pageSlice([], 1)).toEqual([]);
  });

  it('treats pages below one, fractions and NaN as one page', () => {
    expect(pageSlice(items(12), 0)).toEqual(items(5));
    expect(pageSlice(items(12), -3)).toEqual(items(5));
    expect(pageSlice(items(12), 1.7)).toEqual(items(5));
    expect(pageSlice(items(12), Number.NaN)).toEqual(items(5));
  });

  it('does not mutate its input', () => {
    const source = [1, 2, 3, 4, 5, 6];
    const frozen = Object.freeze([...source]);
    pageSlice(frozen, 1);
    expect(frozen).toEqual(source);
  });

  it('remaining() is total minus shown, never negative', () => {
    expect(remaining(12, 1)).toBe(7);
    expect(remaining(12, 2)).toBe(2);
    expect(remaining(12, 3)).toBe(0);
    expect(remaining(3, 1)).toBe(0);
    expect(remaining(0, 1)).toBe(0);
  });

  it('showMoreLabel names the next batch, at most five', () => {
    expect(showMoreLabel(7)).toBe('Show 5 more');
    expect(showMoreLabel(5)).toBe('Show 5 more');
    expect(showMoreLabel(3)).toBe('Show 3 more');
    expect(showMoreLabel(1)).toBe('Show 1 more');
  });

  it('showMoreLabel is null when nothing remains', () => {
    expect(showMoreLabel(0)).toBeNull();
    expect(showMoreLabel(-2)).toBeNull();
    expect(showMoreLabel(Number.NaN)).toBeNull();
  });
});
