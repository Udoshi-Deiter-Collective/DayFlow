import type { ScoreDecomposition, ScoreTerm, SizeTier, WatchEvidence } from '@dayflow/core';
import type { SalienceDecomposition } from '@dayflow/ui';
import { describe, expect, it } from 'vitest';
import type { BoardRankCandidate } from '../state/boardEnginePort';
import type { EngineSnapshot } from './protocol';
import { NEW_WATCH_WHY, projectSnapshot, WHY_TERM_LABELS } from './salienceBoardEngine';

const TERMS: readonly ScoreTerm[] = ['D', 'H', 'A', 'V', 'F', 'N', 'Q'];

/** A decomposition whose single non-zero term is `lead`. */
const decomp = (
  id: string,
  score: number,
  tier: SizeTier,
  lead: ScoreTerm,
): SalienceDecomposition => {
  const decomposition: ScoreDecomposition[] = TERMS.map((term) => ({
    term,
    weight: 0.2,
    value: term === lead ? 1 : 0,
    contribution: term === lead ? (term === 'Q' ? -0.2 : 0.2) : 0,
  }));
  return { widgetId: id, score, decomposition, tier, firedRecipes: [] };
};

const EVIDENCE: WatchEvidence = { usualRatio: 2.4, hoursSinceNew: 1, historyDays: 12 };

const SNAPSHOT: EngineSnapshot = {
  version: 7,
  computedAt: 1_781_524_800_000,
  reason: 'tick',
  order: ['world', 'local', 'tech', 'culture'],
  heroId: 'world',
  tiers: { world: 'hero', local: 'primary', tech: 'standard', culture: 'compact' },
  shelvedIds: ['culture'],
  byBreakpoint: [
    {
      cols: 12,
      placements: [
        { widgetId: 'world', tier: 'hero', col: 0, row: 0, colSpan: 6, rowSpan: 4 },
        { widgetId: 'local', tier: 'primary', col: 6, row: 0, colSpan: 4, rowSpan: 2 },
        { widgetId: 'tech', tier: 'standard', col: 6, row: 2, colSpan: 3, rowSpan: 2 },
      ],
    },
  ],
  decompositions: {
    world: decomp('world', 0.81234, 'hero', 'D'),
    local: decomp('local', 0.5, 'primary', 'H'),
    tech: decomp('tech', 0.3, 'standard', 'F'),
    culture: decomp('culture', 0.1, 'compact', 'Q'),
  },
  evidence: { world: EVIDENCE },
  movedIds: ['local', 'tech'],
  pendingReflow: true,
  coldStartDay: 3,
};

const cand = (id: string, extra: Partial<BoardRankCandidate> = {}): BoardRankCandidate => ({
  id,
  name: id,
  ...extra,
});

describe('projectSnapshot', () => {
  it('orders items by the snapshot order with rank = index and one hero', () => {
    const out = projectSnapshot(SNAPSHOT, [
      cand('tech'),
      cand('culture'),
      cand('local'),
      cand('world'),
    ]);
    expect(out.source).toBe('salience-engine');
    expect(out.items.map((i) => i.id)).toEqual(['world', 'local', 'tech', 'culture']);
    expect(out.items.map((i) => i.rank)).toEqual([0, 1, 2, 3]);
    expect(out.items.filter((i) => i.isHero).map((i) => i.id)).toEqual(['world']);
    expect(out.heroId).toBe('world');
  });

  it('carries tiers, decomposition, evidence, score and the snapshot metadata', () => {
    const out = projectSnapshot(SNAPSHOT, [cand('world'), cand('local'), cand('tech')]);
    const world = out.items[0];
    expect(world?.tier).toBe('hero');
    expect(world?.decomposition).toBe(SNAPSHOT.decompositions['world']);
    expect(world?.firedRecipes).toEqual([]);
    expect(world?.evidence).toEqual(EVIDENCE);
    expect(world?.salienceScore).toBe(0.812);
    expect(out.items[1]?.tier).toBe('primary');
    expect(out.items[1]?.evidence).toBeUndefined();
    expect(out.computedAt).toBe(SNAPSHOT.computedAt);
    expect(out.version).toBe(7);
    expect(out.reason).toBe('tick');
    expect(out.pendingReflow).toBe(true);
    expect(out.coldStartDay).toBe(3);
    expect(out.movedIds).toEqual(['local', 'tech']);
    expect(out.order).toEqual(['world', 'local', 'tech']);
    expect(out.byBreakpoint).toEqual(SNAPSHOT.byBreakpoint);
  });

  it('builds the Why summary from the top decomposition term', () => {
    const out = projectSnapshot(SNAPSHOT, [cand('world'), cand('local'), cand('tech')]);
    expect(out.items[0]?.whySummary.startsWith(WHY_TERM_LABELS.D)).toBe(true);
    expect(out.items[1]?.whySummary).toBe(WHY_TERM_LABELS.H);
    expect(out.items[2]?.whySummary).toBe(WHY_TERM_LABELS.F);
  });

  it('keeps shelved ids as shelved items (BOARD-06: shelved, not hidden)', () => {
    const out = projectSnapshot(SNAPSHOT, [cand('world'), cand('culture')]);
    const culture = out.items.find((i) => i.id === 'culture');
    expect(culture?.tier).toBe('shelved');
    expect(culture?.shelved).toBe(true);
    expect(culture?.isHero).toBe(false);
    expect(out.shelvedIds).toEqual(['culture']);
  });

  it('appends candidates the snapshot has not seen, in candidate order, as compact', () => {
    const out = projectSnapshot(SNAPSHOT, [
      cand('new-b'),
      cand('world'),
      cand('new-a', { pinned: true }),
    ]);
    expect(out.items.map((i) => i.id)).toEqual(['world', 'new-b', 'new-a']);
    const fresh = out.items.slice(1);
    for (const item of fresh) {
      expect(item.tier).toBe('compact');
      expect(item.whySummary).toBe(NEW_WATCH_WHY);
      expect(item.isHero).toBe(false);
      expect(item.salienceScore).toBe(0);
    }
    expect(out.items.map((i) => i.rank)).toEqual([0, 1, 2]);
    expect(out.items[2]?.pinned).toBe(true);
    expect(out.order).toEqual(['world', 'new-b', 'new-a']);
  });

  it('drops snapshot ids that are no longer candidates, including from placements', () => {
    const out = projectSnapshot(SNAPSHOT, [cand('local'), cand('tech')]);
    expect(out.items.map((i) => i.id)).toEqual(['local', 'tech']);
    expect(out.heroId).toBeNull();
    expect(out.items.some((i) => i.isHero)).toBe(false);
    expect(out.movedIds).toEqual(['local', 'tech']);
    const placed = out.byBreakpoint?.[0]?.placements.map((p) => p.widgetId);
    expect(placed).toEqual(['local', 'tech']);
  });

  it('reflects the candidate pin and snooze state on engine items', () => {
    const out = projectSnapshot(SNAPSHOT, [
      cand('world', { pinned: true }),
      cand('local', { snoozedUntil: 99 }),
    ]);
    expect(out.items[0]?.pinned).toBe(true);
    expect(out.items[1]?.snoozedUntil).toBe(99);
    expect(out.items[0]?.snoozedUntil).toBeNull();
  });

  it('is pure: the same inputs give deep-equal output and the snapshot is not mutated', () => {
    const before = structuredClone(SNAPSHOT);
    const candidates = [cand('world'), cand('local'), cand('x')];
    expect(projectSnapshot(SNAPSHOT, candidates)).toEqual(projectSnapshot(SNAPSHOT, candidates));
    expect(SNAPSHOT).toEqual(before);
  });
});
