import { describe, expect, it } from 'vitest';
import {
  alphaStubBoardEngine,
  type BoardRankCandidate,
  isLivePort,
  type LiveBoardEnginePort,
} from './boardEnginePort';

describe('alphaStubBoardEngine (BoardEnginePort)', () => {
  it('ranks pinned and urgent candidates ahead of passive items and assigns hero + Why text', () => {
    const candidates: BoardRankCandidate[] = [
      { id: 'weather', name: 'Weather', updateCount: 2, latestAt: 1000 },
      { id: 'world', name: 'World news', updateCount: 15, latestAt: 2000 },
      { id: 'local', name: 'Around town', updateCount: 4, urgent: true, latestAt: 1500 },
      { id: 'pinned-1', name: 'Markets', updateCount: 1, pinned: true, latestAt: 500 },
    ];

    const snap = alphaStubBoardEngine.rank(candidates, { now: 5000 });

    expect(snap.source).toBe('alpha-stub');
    expect(snap.heroId).toBe('pinned-1');
    expect(snap.items.map((i) => i.id)).toEqual(['pinned-1', 'local', 'world', 'weather']);
    expect(snap.items[0]?.tier).toBe('hero');
    expect(snap.items[0]?.isHero).toBe(true);
    expect(snap.items[0]?.whySummary).toBe('Pinned by you');
    expect(snap.items[1]?.whySummary).toContain('urgent');
  });

  it('filters paused, shelved, and actively snoozed candidates', () => {
    const candidates: BoardRankCandidate[] = [
      { id: 'paused', name: 'Paused', paused: true },
      { id: 'shelved', name: 'Shelved', shelved: true },
      { id: 'snoozed', name: 'Snoozed', snoozedUntil: 10_000 },
      { id: 'expired-snooze', name: 'Ready', snoozedUntil: 4_000, updateCount: 3 },
    ];

    const snap = alphaStubBoardEngine.rank(candidates, { now: 5_000 });
    expect(snap.items.map((i) => i.id)).toEqual(['expired-snooze']);
    expect(snap.heroId).toBe('expired-snooze');
  });
});

describe('isLivePort', () => {
  it('is false for the stub and true for a port with the live surface', () => {
    expect(isLivePort(alphaStubBoardEngine)).toBe(false);
    const live = {
      ...alphaStubBoardEngine,
      subscribe: () => () => {},
    } as unknown as LiveBoardEnginePort;
    expect(isLivePort(live)).toBe(true);
  });
});
