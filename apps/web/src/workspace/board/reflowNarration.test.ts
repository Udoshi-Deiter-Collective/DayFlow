import type { ScoreTerm, SizeTier } from '@dayflow/core';
import type { SalienceDecomposition } from '@dayflow/ui';
import { describe, expect, it } from 'vitest';
import type { EngineSnapshot } from '../engine/protocol';
import { biggestMove, clip, movePhrase, othersClause, reflowReason } from '../engine/reorder';
import { CHIP_TEXT, narrationFor } from './reflowNarration';

const NAMES: Readonly<Record<string, string>> = {
  world: 'World news',
  local: 'Local',
  tech: 'Technology',
  arts: 'Culture',
};
const names = (id: string): string => NAMES[id] ?? id;

const decomp = (id: string, terms: Partial<Record<ScoreTerm, number>>): SalienceDecomposition => ({
  widgetId: id,
  score: 0.5,
  tier: 'standard',
  decomposition: (Object.entries(terms) as [ScoreTerm, number][]).map(([term, contribution]) => ({
    term,
    weight: 1,
    value: contribution,
    contribution,
  })),
  firedRecipes: [],
});

const tiersOf = (order: readonly string[]): Record<string, SizeTier> =>
  Object.fromEntries(order.map((id, i) => [id, i === 0 ? 'hero' : 'standard']));

const snap = (over: Partial<EngineSnapshot> & { order: readonly string[] }): EngineSnapshot => ({
  version: 1,
  computedAt: 0,
  reason: 'tick',
  heroId: over.order[0] ?? null,
  tiers: tiersOf(over.order),
  shelvedIds: [],
  byBreakpoint: [],
  decompositions: {},
  evidence: {},
  movedIds: [],
  pendingReflow: false,
  coldStartDay: 9,
  ...over,
});

const PREV = snap({ version: 1, order: ['local', 'tech', 'arts', 'world'] });
const NEXT = snap({
  version: 2,
  order: ['world', 'local', 'tech', 'arts'],
  movedIds: ['world'],
  decompositions: { world: decomp('world', { D: 0.4, N: 0.05 }) },
  evidence: { world: { usualRatio: 2.4, hoursSinceNew: 1, historyDays: 14 } },
});

describe('narrationFor', () => {
  it('narrates the first engine reorder in place, naming the mover and its reason', () => {
    expect(narrationFor(PREV, NEXT, { firstReflowSeen: false }, names)).toEqual({
      kind: 'first',
      text: "Your board reordered itself: World news moved up because it's busier than usual.",
      targetId: 'world',
    });
  });

  it('later reorders become a quiet chip whose undo is the previous layout', () => {
    expect(narrationFor(PREV, NEXT, { firstReflowSeen: true }, names)).toEqual({
      kind: 'chip',
      text: CHIP_TEXT,
      undo: { order: PREV.order, tiers: PREV.tiers },
    });
  });

  it.each([
    ['no moves', { movedIds: [] }],
    ['cold start', { reason: 'cold-start' as const }],
    ['focus lock', { reason: 'focus-lock' as const }],
    ['a user intent', { reason: 'intent' as const }],
    ['a tuning change', { reason: 'profile' as const }],
    ['no hero (after a scenario switch)', { heroId: null }],
    ['an older version', { version: 1 }],
  ])('stays silent for %s', (_label, over) => {
    expect(narrationFor(PREV, { ...NEXT, ...over }, { firstReflowSeen: false }, names)).toBeNull();
  });

  it('stays silent with no previous snapshot or a different set of Watches', () => {
    expect(narrationFor(null, NEXT, { firstReflowSeen: false }, names)).toBeNull();
    const otherBoard = snap({ version: 1, order: ['local', 'tech', 'world'] });
    expect(narrationFor(otherBoard, NEXT, { firstReflowSeen: false }, names)).toBeNull();
    const swapped = snap({ version: 1, order: ['local', 'tech', 'arts', 'sport'] });
    expect(narrationFor(swapped, NEXT, { firstReflowSeen: true }, names)).toBeNull();
  });

  it('stays silent when the moved ids did not actually change place', () => {
    const still = { ...NEXT, order: PREV.order, heroId: 'local', movedIds: ['world'] };
    expect(narrationFor(PREV, still, { firstReflowSeen: false }, names)).toBeNull();
  });

  it('names the biggest mover and counts the others', () => {
    const next = { ...NEXT, movedIds: ['world', 'local', 'tech', 'arts'] };
    expect(narrationFor(PREV, next, { firstReflowSeen: false }, names)).toEqual({
      kind: 'first',
      text:
        "Your board reordered itself: World news moved up because it's busier than usual, " +
        'and 3 others shifted to make room.',
      targetId: 'world',
    });
    const two = { ...NEXT, movedIds: ['world', 'local'] };
    const model = narrationFor(PREV, two, { firstReflowSeen: false }, names);
    expect(model?.kind === 'first' && model.text).toContain('and 1 other shifted');
  });
});

describe('reorder copy', () => {
  it('breaks distance ties toward the Watch that ended higher', () => {
    expect(biggestMove(['a', 'b'], ['b', 'a'], ['a', 'b'])).toEqual({ id: 'b', from: 1, to: 0 });
    expect(biggestMove(['a', 'b'], ['b', 'a'], ['b', 'a'])).toEqual({ id: 'b', from: 1, to: 0 });
    expect(biggestMove(['a'], ['a'], ['a', 'ghost'])).toBeNull();
  });

  it('phrases each lifting term, deviation by direction, and downward moves', () => {
    const up = { id: 'world', from: 3, to: 0 };
    const withTerm = (term: ScoreTerm, ratio: number | null = null): string =>
      movePhrase(up, {
        ...NEXT,
        decompositions: { world: decomp('world', { [term]: 0.3 }) },
        evidence: { world: { usualRatio: ratio, hoursSinceNew: null, historyDays: 3 } },
      });
    expect(withTerm('D', 0.4)).toBe("moved up because it's quieter than usual");
    expect(withTerm('D', null)).toBe("moved up because it's different from usual");
    expect(withTerm('H')).toBe('moved up because something is coming up');
    expect(withTerm('A')).toBe('moved up because you can act on it');
    expect(withTerm('V')).toBe("moved up because it's moving fast");
    expect(withTerm('F')).toBe('moved up because you often open it');
    expect(withTerm('N')).toBe('moved up because something new arrived');
    expect(movePhrase(up, { ...NEXT, decompositions: {} })).toBe('moved up');

    const down = { id: 'world', from: 0, to: 3 };
    expect(
      movePhrase(down, { ...NEXT, decompositions: { world: decomp('world', { Q: -0.2 }) } }),
    ).toBe('moved down because it has been quiet for a while');
    expect(movePhrase(down, { ...NEXT, decompositions: {} })).toBe(
      'moved down because other Watches need you more right now',
    );
  });

  it('writes a bounded ledger reason without display names', () => {
    expect(reflowReason({ id: 'world', from: 3, to: 0 }, NEXT)).toBe(
      "Moved up 3 places because it's busier than usual",
    );
    expect(reflowReason({ id: 'world', from: 0, to: 1 }, { ...NEXT, movedIds: ['a', 'b'] })).toBe(
      'Moved down 1 place because other Watches need you more right now, and 1 other shifted to make room',
    );
    expect(othersClause(0)).toBe('');
    expect(clip('x'.repeat(200))).toHaveLength(140);
  });
});
