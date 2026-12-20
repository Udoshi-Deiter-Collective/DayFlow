import type { FiredRecipe, ScoreTerm, SizeTier } from '@dayflow/core';
import { SALIENCE_TERM_ORDER, V1_GLOBAL_WEIGHTS } from '@dayflow/core';
import { describe, expect, it } from 'vitest';
import {
  describePlacement,
  type PlacementInput,
  type SalienceDecomposition,
  TERM_LABELS,
} from './describePlacement.js';

type Components = Readonly<Record<ScoreTerm, number>>;

const ZERO: Components = { D: 0, H: 0, A: 0, V: 0, F: 0, N: 0, Q: 0 };

const WEIGHT: Readonly<Record<ScoreTerm, number>> = {
  D: V1_GLOBAL_WEIGHTS.wD,
  H: V1_GLOBAL_WEIGHTS.wH,
  A: V1_GLOBAL_WEIGHTS.wA,
  V: V1_GLOBAL_WEIGHTS.wV,
  F: V1_GLOBAL_WEIGHTS.wF,
  N: V1_GLOBAL_WEIGHTS.wN,
  Q: V1_GLOBAL_WEIGHTS.wQ,
};

/** Build a decomposition the way core does: signed contributions, Q negative. */
const decomp = (
  partial: Partial<Components>,
  extra: {
    readonly tier?: SizeTier;
    readonly firedRecipes?: readonly FiredRecipe[];
    readonly overrideApplied?: 'snooze' | 'mute' | 'pin';
  } = {},
): SalienceDecomposition => {
  const c: Components = { ...ZERO, ...partial };
  const decomposition = SALIENCE_TERM_ORDER.map((term) => {
    const weight = WEIGHT[term];
    const value = c[term];
    return { term, weight, value, contribution: term === 'Q' ? -weight * value : weight * value };
  });
  const score = decomposition.reduce((sum, d) => sum + d.contribution, 0);
  return {
    widgetId: 'w1',
    score,
    decomposition,
    tier: extra.tier ?? 'primary',
    firedRecipes: extra.firedRecipes ?? [],
    ...(extra.overrideApplied !== undefined ? { overrideApplied: extra.overrideApplied } : {}),
  };
};

const formatTime = (ms: number): string => {
  const minutes = Math.floor(ms / 60_000) % (24 * 60);
  const hh = String(Math.floor(minutes / 60)).padStart(2, '0');
  const mm = String(minutes % 60).padStart(2, '0');
  return `${hh}:${mm}`;
};

const base = (over: Partial<PlacementInput> & Pick<PlacementInput, 'decomposition'>) =>
  ({
    kind: 'desk',
    usualRatio: 2,
    hoursSinceNew: null,
    holdState: 'none',
    formatTime,
    ...over,
  }) as PlacementInput;

const recipe = (name: string): FiredRecipe => ({
  recipeId: `r-${name}`,
  name,
  action: {
    kind: 'promote_synthesis_card',
    targetStreamKeys: ['calendar.events'],
    priorityBoost: 0,
  },
  boost: 0,
  requiresConfirmation: false,
});

const hasUndefinedField = (o: object): boolean => Object.values(o).some((v) => v === undefined);

describe('TERM_LABELS', () => {
  it('labels all seven terms in plain language', () => {
    expect(TERM_LABELS).toEqual({
      D: 'Surprise',
      H: 'Coming up',
      A: 'Actionable',
      V: 'Moving fast',
      F: 'You often open this',
      N: 'New',
      Q: 'Quiet for a while',
    });
  });
});

describe('describePlacement — overrides', () => {
  it('pinned override → "Pinned by you" with no terms', () => {
    const out = describePlacement(
      base({ decomposition: decomp({ D: 0.9, A: 0.5 }, { overrideApplied: 'pin' }) }),
    );
    expect(out.headline).toBe('Pinned by you');
    expect(out.terms).toEqual([]);
  });

  it('snooze override formats snoozedUntil with the injected formatTime', () => {
    const out = describePlacement(
      base({
        decomposition: decomp({ D: 0.9 }, { overrideApplied: 'snooze', tier: 'shelved' }),
        snoozedUntil: 14 * 3_600_000,
      }),
    );
    expect(out.headline).toBe('Snoozed until 14:00');
    expect(out.tier).toBe('shelved');
  });

  it('mute override → "Muted by you"', () => {
    const out = describePlacement(
      base({ decomposition: decomp({ D: 0.9 }, { overrideApplied: 'mute' }) }),
    );
    expect(out.headline).toBe('Muted by you');
  });
});

describe('describePlacement — terms', () => {
  it('desk deviation with ratio → busier-than-usual headline, top terms in contribution order', () => {
    const out = describePlacement(
      base({
        decomposition: decomp({ D: 0.8, A: 0.4, H: 0.01, V: 0.05, F: 0.05, N: 0.1, Q: 0.05 }),
        usualRatio: 3.1,
      }),
    );
    expect(out.headline).toBe('Busier than usual: 3.1× your usual volume');
    expect(out.terms).toEqual(['Surprise', 'Actionable']);
    expect(out.sentence.startsWith(out.headline)).toBe(true);
  });

  it('caps terms at three and drops contributions under 0.02', () => {
    const out = describePlacement(
      base({ decomposition: decomp({ D: 0.9, H: 0.8, A: 0.7, V: 0.6, F: 0.01 }) }),
    );
    expect(out.terms).toHaveLength(3);
    expect(out.terms).toEqual(['Surprise', 'Coming up', 'Actionable']);
  });

  it('ranks Q by magnitude even though it lowers the score', () => {
    const out = describePlacement(base({ decomposition: decomp({ Q: 1, A: 0.2 }) }));
    expect(out.terms[0]).toBe('Quiet for a while');
    expect(out.headline).toBe('Quiet for a while');
  });

  it.each([
    [{ H: 0.9 }, 'Something is coming up'],
    [{ A: 0.9 }, 'You can act on this'],
    [{ N: 0.9 }, 'Something new arrived'],
    [{ F: 0.9 }, 'You often open this'],
    [{ V: 0.9 }, 'Moving fast'],
  ] as const)('top-term headline for %o', (components, headline) => {
    const out = describePlacement(base({ decomposition: decomp(components) }));
    expect(out.headline).toBe(headline);
  });

  it('nothing above threshold → steady', () => {
    const out = describePlacement(base({ decomposition: decomp({}) }));
    expect(out.headline).toBe('Steady: nothing unusual');
    expect(out.terms).toEqual([]);
  });

  it('provisional history adds the still-learning clause', () => {
    const out = describePlacement(base({ decomposition: decomp({ D: 0.6 }), usualRatio: null }));
    expect(out.sentence).toContain('Still learning your usual (under 7 days of history)');
  });

  it('sample Watches say Sample and never claim a deviation', () => {
    const out = describePlacement(
      base({ decomposition: decomp({ D: 0.9, A: 0.4 }), kind: 'sample', usualRatio: null }),
    );
    expect(out.headline.startsWith('Sample')).toBe(true);
    expect(out.headline).not.toContain('usual');
    expect(out.sentence).not.toContain('usual');
    expect(out.terms).not.toContain('Surprise');
  });

  it('a below-usual desk ratio reads as quieter, not busier', () => {
    const out = describePlacement(base({ decomposition: decomp({ D: 0.8 }), usualRatio: 0.4 }));
    expect(out.headline).toBe('Quieter than usual: 0.4× your usual volume');
  });

  it('weather-day and ratio-less deviations do not invent a volume figure', () => {
    const weather = describePlacement(
      base({ decomposition: decomp({ D: 0.8 }), kind: 'weather-day', usualRatio: 1.8 }),
    );
    expect(weather.headline).toBe('Different from your usual');
    const nonFinite = describePlacement(
      base({ decomposition: decomp({ D: 0.8 }), usualRatio: Number.POSITIVE_INFINITY }),
    );
    expect(nonFinite.headline).toBe('Different from your usual');
  });

  it('novelty headline uses hoursSinceNew when known', () => {
    const recent = describePlacement(
      base({ decomposition: decomp({ N: 0.9 }), hoursSinceNew: 0.3 }),
    );
    expect(recent.headline).toBe('Something new arrived in the last hour');
    const older = describePlacement(
      base({ decomposition: decomp({ N: 0.9 }), hoursSinceNew: 2.4 }),
    );
    expect(older.headline).toBe('Something new arrived 2h ago');
    const bad = describePlacement(base({ decomposition: decomp({ N: 0.9 }), hoursSinceNew: -1 }));
    expect(bad.headline).toBe('Something new arrived');
  });

  it('a snooze without a known end time still explains itself', () => {
    const out = describePlacement(
      base({ decomposition: decomp({ D: 0.9 }, { overrideApplied: 'snooze' }) }),
    );
    expect(out.headline).toBe('Snoozed by you');
  });
});

describe('describePlacement — notes', () => {
  it('recipes appear as rule-matched text with no score effect', () => {
    const out = describePlacement(
      base({ decomposition: decomp({ D: 0.5 }, { firedRecipes: [recipe('Weekday commute')] }) }),
    );
    expect(out.ruleNote).toBe('Rule matched: Weekday commute (no effect on order)');
  });

  it.each([
    ['held', 'Held in place: changes wait for your board to settle'],
    ['still', 'Keep my layout still is on'],
    ['focus-lock', "Held while you're using the board"],
  ] as const)('holdState %s → holdNote', (holdState, note) => {
    const out = describePlacement(base({ decomposition: decomp({ D: 0.5 }), holdState }));
    expect(out.holdNote).toBe(note);
  });

  it('passes the tuning note through and never emits undefined fields', () => {
    const withNote = describePlacement(
      base({ decomposition: decomp({ D: 0.5 }), tuningNote: 'Calm preset is on' }),
    );
    expect(withNote.tuningNote).toBe('Calm preset is on');
    const bare = describePlacement(base({ decomposition: decomp({ D: 0.5 }) }));
    expect('ruleNote' in bare).toBe(false);
    expect('holdNote' in bare).toBe(false);
    expect('tuningNote' in bare).toBe(false);
    expect(hasUndefinedField(bare)).toBe(false);
    expect(hasUndefinedField(withNote)).toBe(false);
  });

  it('is deterministic', () => {
    const input = base({
      decomposition: decomp({ D: 0.8, A: 0.4 }, { firedRecipes: [recipe('X')] }),
      usualRatio: 3.1,
      holdState: 'held',
    });
    expect(describePlacement(input)).toEqual(describePlacement(input));
  });
});
