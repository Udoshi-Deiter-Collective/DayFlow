import { describe, expect, it } from 'vitest';
import { fuzzyScore, rankActions } from './fuzzy.js';
import { ALL_ACTIONS } from './registry.js';
import type { ActionDescriptor } from './types.js';

describe('fuzzyScore', () => {
  it('scores a case-insensitive subsequence', () => {
    expect(typeof fuzzyScore('pn', 'Pin widget')).toBe('number');
    expect(typeof fuzzyScore('PIN', 'pin widget')).toBe('number');
  });

  it('returns null when the query is not a subsequence', () => {
    expect(fuzzyScore('zz', 'Pin widget')).toBeNull();
    expect(fuzzyScore('nip', 'Pin')).toBeNull();
  });

  it('scores the empty query as a neutral match', () => {
    expect(fuzzyScore('', 'anything')).toBe(0);
  });

  it('ranks prefix and word-start matches above mid-word matches', () => {
    const prefix = fuzzyScore('tune', 'Tune board') ?? Number.NEGATIVE_INFINITY;
    const wordStart = fuzzyScore('tune', 'Open tune board') ?? Number.NEGATIVE_INFINITY;
    const midWord = fuzzyScore('tune', 'Fortunes') ?? Number.NEGATIVE_INFINITY;
    expect(prefix).toBeGreaterThan(midWord);
    expect(wordStart).toBeGreaterThan(midWord);
  });

  it('prefers consecutive characters over scattered ones', () => {
    const consecutive = fuzzyScore('pin', 'Pin it') ?? Number.NEGATIVE_INFINITY;
    const scattered = fuzzyScore('pin', 'Paint it now') ?? Number.NEGATIVE_INFINITY;
    expect(consecutive).toBeGreaterThan(scattered);
  });
});

describe('rankActions', () => {
  it('returns every action in registry order for an empty query', () => {
    // Explicit limit: the registry outgrew the default cap of 50 (05-18's tune actions).
    const ranked = rankActions('', ALL_ACTIONS, ALL_ACTIONS.length);
    expect(ranked.map((a) => a.id)).toEqual(ALL_ACTIONS.map((a) => a.id));
  });

  it('puts tune actions first for the query "tune"', () => {
    const ranked = rankActions('tune', ALL_ACTIONS);
    expect(ranked.length).toBeGreaterThan(0);
    expect(ranked[0]?.group).toBe('tune');
  });

  it('drops actions that do not match', () => {
    const ranked = rankActions('qqqq', ALL_ACTIONS);
    expect(ranked).toEqual([]);
  });

  it('honours the limit', () => {
    expect(rankActions('', ALL_ACTIONS, 3).length).toBe(3);
    expect(rankActions('o', ALL_ACTIONS, 5).length).toBeLessThanOrEqual(5);
  });

  it('matches keywords as well as labels', () => {
    const actions: readonly ActionDescriptor[] = [
      { id: 'a:one', label: 'Alpha', group: 'nav', needsTarget: false },
      { id: 'a:two', label: 'Beta', group: 'nav', needsTarget: false, keywords: ['hide'] },
    ];
    expect(rankActions('hide', actions).map((a) => a.id)).toEqual(['a:two']);
  });

  it('is stable on ties (registry order)', () => {
    const actions: readonly ActionDescriptor[] = [
      { id: 'a:one', label: 'Same', group: 'nav', needsTarget: false },
      { id: 'a:two', label: 'Same', group: 'nav', needsTarget: false },
      { id: 'a:three', label: 'Same', group: 'nav', needsTarget: false },
    ];
    expect(rankActions('same', actions).map((a) => a.id)).toEqual(['a:one', 'a:two', 'a:three']);
  });
});
