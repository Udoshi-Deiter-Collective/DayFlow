import type { ScoreTerm, SizeTier } from '@dayflow/core';
import type { SalienceDecomposition } from '@dayflow/ui';
import { describe, expect, it, vi } from 'vitest';
import type { EngineSnapshot } from '../engine/protocol';
import { biggestMove, clip, movePhrase, othersClause, reflowReason } from '../engine/reorder';
import { CHIP_TEXT, CHIP_TTL_MS, createReflowTracker, narrationFor } from './reflowNarration';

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

  it('names the term that changed since the previous snapshot, not one every Watch shares', () => {
    const up = { id: 'world', from: 3, to: 0 };
    const down = { id: 'world', from: 0, to: 3 };
    const at = (terms: Partial<Record<ScoreTerm, number>>): EngineSnapshot => ({
      ...NEXT,
      decompositions: { world: decomp('world', terms) },
    });
    // F is the same neutral 0.06 before and after; N rose, so N is the reason.
    expect(movePhrase(up, at({ F: 0.06, N: 0.05 }), at({ F: 0.06 }))).toBe(
      'moved up because something new arrived',
    );
    expect(movePhrase(up, at({ Q: -0.01 }), at({ Q: -0.2 }))).toBe(
      "moved up because it's active again",
    );
    expect(movePhrase(up, at({ F: 0.06 }), at({ F: 0.06 }))).toBe(
      'moved up as other Watches settled',
    );
    expect(movePhrase(down, at({ F: 0.06 }), at({ F: 0.06, N: 0.03 }))).toBe(
      'moved down because what was new has settled',
    );
    expect(movePhrase(down, at({ V: 0.0 }), at({ V: 0.1, H: 0.1 }))).toBe(
      'moved down because what was coming up has passed',
    );
    expect(movePhrase(down, at({ F: 0.06 }), at({ F: 0.06 }))).toBe(
      'moved down because other Watches need you more right now',
    );
    expect(movePhrase(up, at({ D: 0.3 }), at({ D: 0.1 }))).toBe(
      "moved up because it's busier than usual",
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

describe('createReflowTracker', () => {
  const setupTracker = (seen: boolean, calmPresent = true) => {
    let current: EngineSnapshot | null = PREV;
    const listeners = new Set<() => void>();
    const timers = new Map<number, () => void>();
    let nextTimer = 1;
    let flag = seen;
    const calm = {
      firstReflowSeen: () => flag,
      markFirstReflowSeen: vi.fn(() => {
        flag = true;
      }),
    };
    const source = {
      subscribe: (fn: () => void) => {
        listeners.add(fn);
        return () => listeners.delete(fn);
      },
      getSnapshot: () => current,
      restoreLayout: vi.fn(),
    };
    const tracker = createReflowTracker({
      source,
      calm: calmPresent ? calm : null,
      setTimer: (fn, ms) => {
        expect(ms).toBe(CHIP_TTL_MS);
        const id = nextTimer++;
        timers.set(id, fn);
        return id;
      },
      clearTimer: (h) => {
        timers.delete(h as number);
      },
    });
    tracker.setNames(names);
    const push = (snap: EngineSnapshot | null): void => {
      current = snap;
      for (const fn of [...listeners]) fn();
    };
    const fireTimers = (): void => {
      for (const [id, fn] of [...timers]) {
        timers.delete(id);
        fn();
      }
    };
    return { tracker, push, fireTimers, timers, calm, source, listeners };
  };

  it('shows the first narration until dismissed, then marks it seen', () => {
    const t = setupTracker(false);
    let changes = 0;
    t.tracker.subscribe(() => {
      changes += 1;
    });
    t.push(NEXT);
    expect(t.tracker.getModel()?.kind).toBe('first');
    // A quiet tick does not clear it: the user has not read it yet.
    t.push({ ...NEXT, version: 3, movedIds: [] });
    expect(t.tracker.getModel()?.kind).toBe('first');
    t.tracker.dismiss();
    expect(t.calm.markFirstReflowSeen).toHaveBeenCalledTimes(1);
    expect(t.tracker.getModel()).toBeNull();
    expect(changes).toBe(2);
    expect(t.tracker.undo()).toBe(false);
  });

  it('later reorders show the chip; undo restores the previous layout once', () => {
    const t = setupTracker(true);
    t.push(NEXT);
    expect(t.tracker.getModel()).toMatchObject({ kind: 'chip', text: CHIP_TEXT });
    expect(t.tracker.undo()).toBe(true);
    expect(t.source.restoreLayout).toHaveBeenCalledWith(PREV.order, PREV.tiers);
    expect(t.tracker.getModel()).toBeNull();
    expect(t.tracker.undo()).toBe(false);
    expect(t.timers.size).toBe(0);
  });

  it('the chip stays through quiet ticks for 30 s, and leaves on a board switch', () => {
    const t = setupTracker(true);
    t.push(NEXT);
    // A quiet tick right after the reorder keeps the chip (and its undo).
    t.push({ ...NEXT, version: 3, movedIds: [] });
    expect(t.tracker.getModel()?.kind).toBe('chip');
    t.fireTimers();
    expect(t.tracker.getModel()).toBeNull();

    t.push({ ...PREV, version: 4 });
    t.push({ ...NEXT, version: 5 });
    expect(t.tracker.getModel()?.kind).toBe('chip');
    // Another board (other Watches): the chip's layout no longer applies.
    t.push(snap({ version: 6, order: ['local', 'tech'] }));
    expect(t.tracker.getModel()).toBeNull();
    // Same snapshot again, or none: nothing to do.
    t.push(snap({ version: 6, order: ['local', 'tech'] }));
    t.push(null);
    expect(t.tracker.getModel()).toBeNull();
  });

  it('without a calm state it never narrates first-time, and dismiss closes a chip', () => {
    const t = setupTracker(false, false);
    t.push(NEXT);
    expect(t.tracker.getModel()?.kind).toBe('chip');
    t.tracker.dismiss();
    expect(t.tracker.getModel()).toBeNull();
    t.tracker.dispose();
    expect(t.listeners.size).toBe(0);
  });
});
