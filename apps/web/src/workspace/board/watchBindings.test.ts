import { NEWS_DESKS } from '@dayflow/connectors';
import { describe, expect, it } from 'vitest';
import {
  bindingFor,
  DEFAULT_WATCH_ORDER,
  isHubSignalId,
  isSampleWatch,
  WATCH_BINDINGS,
  WEATHER_DAY_NAME,
} from './watchBindings';

describe('watch bindings (D-28 / D-32 / D-33)', () => {
  it('presents the Weather Watch as "Weather & day" with rank 1 and no desk', () => {
    expect(WEATHER_DAY_NAME).toBe('Weather & day');
    expect(bindingFor('weather')).toEqual({
      kind: 'weather-day',
      templateRank: 1,
      desk: null,
      displayName: 'Weather & day',
    });
  });

  it('binds desk-backed Watches to their desk and catalog rank', () => {
    expect(bindingFor('local')).toEqual({ kind: 'desk', desk: 'local', templateRank: 0 });
    expect(bindingFor('world')).toEqual({ kind: 'desk', desk: 'world', templateRank: 2 });
    expect(bindingFor('tech')).toEqual({ kind: 'desk', desk: 'tech', templateRank: 6 });
  });

  it('binds Space & science to the NASA-marker space desk at rank 11', () => {
    expect(bindingFor('4')).toEqual({ kind: 'desk', desk: 'space', templateRank: 11 });
  });

  it('binds all topic default Watches to live desks with their catalog rank', () => {
    const expected: Record<string, string> = {
      '0': 'music',
      '1': 'ethereum',
      '2': 'markets',
      '3': 'creators',
      '4': 'space',
      solana: 'solana',
    };
    for (const [id, desk] of Object.entries(expected)) {
      const binding = bindingFor(id);
      expect(binding.kind).toBe('desk');
      expect(binding.desk).toBe(desk);
      expect(binding.templateRank).toBe(DEFAULT_WATCH_ORDER.indexOf(id as never));
    }
  });

  it('binds an unknown custom Watch to a sample with no template rank (R3)', () => {
    const binding = bindingFor('custom-xyz');
    expect(binding).toEqual({ kind: 'sample', desk: null });
    expect(binding.templateRank).toBeUndefined();
    expect('templateRank' in binding).toBe(false);
  });

  it('gives the default set unique ranks 0..12 in catalog order', () => {
    expect(DEFAULT_WATCH_ORDER).toHaveLength(13);
    const ranks = DEFAULT_WATCH_ORDER.map((id) => bindingFor(id).templateRank);
    expect(ranks).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(new Set(ranks).size).toBe(13);
    expect(Object.keys(WATCH_BINDINGS).sort()).toEqual([...DEFAULT_WATCH_ORDER].sort());
  });

  it('only names news desks that the news-desk connector emits (plus the NASA space desk)', () => {
    const desks = DEFAULT_WATCH_ORDER.map((id) => bindingFor(id).desk).filter(
      (d): d is string => d !== null,
    );
    const known = new Set<string>([...NEWS_DESKS, 'space']);
    for (const desk of desks) expect(known.has(desk)).toBe(true);
    for (const desk of NEWS_DESKS) expect(desks).toContain(desk);
  });

  it('adds no new default Watch for the day signals (D-32)', () => {
    expect(DEFAULT_WATCH_ORDER).not.toContain('day');
    const weatherDay = DEFAULT_WATCH_ORDER.filter((id) => bindingFor(id).kind === 'weather-day');
    expect(weatherDay).toEqual(['weather']);
  });

  it('binds promoted Hub signals as live, desk-less, unranked and never "Sample" (Phase 5.2)', () => {
    for (const id of ['hub-meeting-up-next', 'hub-assignment-due', 'hub-pr-reviews']) {
      expect(isHubSignalId(id)).toBe(true);
      expect(bindingFor(id)).toEqual({ kind: 'sample', desk: null, origin: 'hub' });
      expect(isSampleWatch(id)).toBe(false);
    }
    expect(isHubSignalId('custom-hub')).toBe(false);
  });

  it('labels only custom Watches as samples, and all 13 default Watches as live', () => {
    expect(isSampleWatch('custom-1')).toBe(true);
    expect(DEFAULT_WATCH_ORDER.some(isSampleWatch)).toBe(false);
  });
});
