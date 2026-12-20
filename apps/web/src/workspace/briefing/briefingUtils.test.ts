import { describe, expect, it } from 'vitest';
import { alphaStubBoardEngine } from '../state/boardEnginePort';
import type { RankedWatchEntry } from '../state/boardStore';
import { buildDailyBriefMarkdown, defaultUnitsForCountry } from './briefingUtils';

describe('briefingUtils (Wave 6 — Daily Brief & Locale units)', () => {
  it('selects imperial vs metric units from country code identically to Alpha', () => {
    expect(defaultUnitsForCountry('US')).toBe('imperial');
    expect(defaultUnitsForCountry('GB')).toBe('metric');
    expect(defaultUnitsForCountry('IN')).toBe('metric');
    expect(defaultUnitsForCountry('JP')).toBe('metric');
  });

  it('generates Markdown daily brief honoring Privacy Curtain on fintech items', () => {
    const snapshot = alphaStubBoardEngine.rank([
      { id: 'local', name: 'Around town', updateCount: 2, urgent: true },
      { id: 'fintech', name: 'Fintech & money', updateCount: 1, urgent: false },
    ]);
    const item0 = snapshot.items[0];
    const item1 = snapshot.items[1];
    if (!item0 || !item1) throw new Error('Expected 2 ranked items');
    const entries: RankedWatchEntry[] = [
      {
        watch: {
          id: 'local',
          name: 'Around town',
          kind: 'Around town',
          source: 'Local',
          mode: 'Alert me',
        },
        rankItem: item0,
        stories: [],
        leadStory: {
          id: 's1',
          parentId: 'local',
          watchName: 'Around town',
          kind: 'Around town',
          source: 'Gothamist',
          mode: 'Alert me',
          headline: 'Subway service update',
          dek: 'Normal weekday service.',
          age: '10m ago',
          timestamp: Date.now(),
        },
        filteredCount: 0,
      },
      {
        watch: {
          id: 'fintech',
          name: 'Fintech & money',
          kind: 'Fintech',
          source: 'Markets',
          mode: 'Daily brief',
        },
        rankItem: item1,
        stories: [],
        leadStory: {
          id: 's2',
          parentId: 'fintech',
          watchName: 'Fintech & money',
          kind: 'Fintech',
          source: 'Coinbase',
          mode: 'Daily brief',
          headline: 'ETH $3,248.60',
          dek: '+2.14%',
          age: '5m ago',
          timestamp: Date.now(),
        },
        filteredCount: 0,
      },
    ];
    const md = buildDailyBriefMarkdown({
      localeName: 'New York City',
      weatherLine: '44°F · Clear',
      entries,
      bookmarks: [],
      privacyOn: true,
    });
    expect(md).toContain('Subway service update');
    expect(md).toContain('masked by Privacy Curtain');
    expect(md).not.toContain('ETH $3,248.60');
  });
});
