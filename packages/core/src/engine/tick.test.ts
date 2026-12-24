import { describe, expect, it } from 'vitest';
import { BOARD_60_SEED, buildBoard60 } from '../__fixtures__/board-60.js';
import { buildChurnStorm, CHURN_STORM_SEED } from '../__fixtures__/churn-storm.js';
import { HERO_CHANGE_WINDOW_MS } from '../damping/budget.js';
import { solveLayout } from '../layout/solve.js';
import { scoreBoard } from '../salience/score.js';
import type { OverrideKind, SizeTier, WidgetScore, WidgetScoringInput } from '../salience/types.js';
import { V1_GLOBAL_WEIGHTS } from '../salience/types.js';
import { seededRng } from '../time/clock.js';
import { mergeHeldOrder, tick } from './tick.js';
import type { EngineState, TickInputs } from './types.js';
import { EMPTY_ENGINE_STATE } from './types.js';

const NOW = 1_700_000_000_000;

/** Build TickInputs over the scored 60-widget board at a fixed now/seed. */
const inputsFor = (overrides: Partial<TickInputs> = {}): TickInputs => ({
  scored: scoreBoard(buildBoard60(BOARD_60_SEED), V1_GLOBAL_WEIGHTS, NOW),
  focusLocked: false,
  now: NOW,
  rng: seededRng(0x1234),
  sensoryStill: false,
  essentialOnly: false,
  ...overrides,
});

describe('tick — composed pipeline (ENG-01)', () => {
  it('returns a layout with exactly one hero and the salience order as DOM order (C1/C2)', () => {
    const { layout, decompositions } = tick(EMPTY_ENGINE_STATE, inputsFor());
    expect(layout.heroId).toBe(layout.order[0]);
    expect(layout.order).toHaveLength(60);
    // decompositions are carried through verbatim for the Why overlay.
    expect(decompositions).toHaveLength(60);
    expect(decompositions[0]?.decomposition).toHaveLength(7);
    for (const bp of layout.byBreakpoint) {
      expect(bp.placements.filter((p) => p.tier === 'hero')).toHaveLength(1);
    }
  });

  it('is pure — does not mutate the input state', () => {
    const state = EMPTY_ENGINE_STATE;
    tick(state, inputsFor());
    expect(state).toBe(EMPTY_ENGINE_STATE);
    expect(state.tierByWidget.size).toBe(0);
    expect(state.pendingReflow).toBe(false);
  });

  it('threads the EngineState: committed tiers accumulate across ticks', () => {
    // The first tick seeds every widget's band tier (free); the second carries it forward.
    const inputs = inputsFor();
    const first = tick(EMPTY_ENGINE_STATE, inputs);
    expect(first.state.tierByWidget.size).toBe(60);
    const second = tick(first.state, inputs);
    expect([...second.state.tierByWidget.entries()]).toEqual([
      ...first.state.tierByWidget.entries(),
    ]);
  });

  it('uses inputs.now for the budget window, never an ambient clock', () => {
    // A tick at a very different `now` is still deterministic (no Date.now read).
    const a = tick(EMPTY_ENGINE_STATE, inputsFor({ now: 0 }));
    const b = tick(EMPTY_ENGINE_STATE, inputsFor({ now: 0 }));
    expect(JSON.stringify(a.layout)).toBe(JSON.stringify(b.layout));
  });
});

describe('tick — focus-lock gate (ENG-04 integration)', () => {
  it('with focusLocked=true, returns the PRIOR layout and sets pendingReflow', () => {
    const inputs = inputsFor();
    // Prime some committed tiers over two unlocked ticks.
    const primed = tick(tick(EMPTY_ENGINE_STATE, inputs).state, inputs).state;
    const priorLayout = tick(primed, inputs).layout;

    const locked = tick(primed, { ...inputs, focusLocked: true });
    expect(locked.state.pendingReflow).toBe(true);
    // The layout returned under lock is rebuilt from the PRIOR committed tiers (no new commit).
    expect(JSON.stringify(locked.layout)).toBe(JSON.stringify(priorLayout));
  });

  it('does not commit tier changes while focus-locked (state tiers unchanged)', () => {
    const inputs = inputsFor();
    const primed = tick(tick(EMPTY_ENGINE_STATE, inputs).state, inputs).state;
    const locked = tick(primed, { ...inputs, focusLocked: true });
    // The committed tier map is the prior one — focus-lock discarded this tick's changes.
    expect([...locked.state.tierByWidget.entries()]).toEqual([...primed.tierByWidget.entries()]);
  });

  it('a reorder owed under lock lands on the next unlocked tick', () => {
    const first = [ws('H', 0.95, 'hero'), ws('A', 0.5, 'standard'), ws('B', 0.4, 'standard')];
    const later = [ws('H', 0.95, 'hero'), ws('B', 0.55, 'standard'), ws('A', 0.5, 'standard')];
    const placed = tick(EMPTY_ENGINE_STATE, smallInputs(first));
    const locked = tick(placed.state, smallInputs(later, { focusLocked: true }));
    expect(locked.layout.order).toEqual(['H', 'A', 'B']);
    expect(locked.state.pendingReflow).toBe(true);
    const unlocked = tick(locked.state, smallInputs(later));
    expect(unlocked.layout.order).toEqual(['H', 'B', 'A']);
  });

  it('CR-02: a changed scored board under lock returns the byte-identical PRIOR layout, not B’s', () => {
    const inputs = inputsFor();
    // Prime two unlocked ticks so tiers commit AND state.lastLayout is populated.
    const primed = tick(tick(EMPTY_ENGINE_STATE, inputs).state, inputs).state;
    const priorLayout = tick(primed, inputs).layout;
    // Build input B with a DIFFERENT scored board (reversed salience order) and lock focus.
    const reversed = [...inputsFor().scored].reverse();
    const locked = tick(primed, inputsFor({ scored: reversed, focusLocked: true }));
    // The locked layout is the FROZEN prior layout — the board did not reorder under the pointer.
    expect(JSON.stringify(locked.layout)).toBe(JSON.stringify(priorLayout));
  });

  it('CR-02: the unlocked path records state.lastLayout deep-equal to the returned layout', () => {
    const result = tick(EMPTY_ENGINE_STATE, inputsFor());
    expect(result.state.lastLayout).not.toBeNull();
    expect(result.state.lastLayout).toEqual(result.layout);
  });

  it('a cold lock places the board exactly as an unlocked first tick does', () => {
    const inputs = inputsFor();
    const locked = tick(EMPTY_ENGINE_STATE, { ...inputs, focusLocked: true });
    const unlocked = tick(EMPTY_ENGINE_STATE, inputs);
    expect(locked.layout).toEqual(unlocked.layout);
    expect(locked.state.lastLayout).toEqual(locked.layout);
    expect(locked.state.tierByWidget).toEqual(unlocked.state.tierByWidget);
    expect(locked.state.moveTimestamps).toEqual([]);
    expect(locked.state.pendingReflow).toBe(true);
  });

  it('a board locked since its first tick holds still until the lock is released', () => {
    const first = [
      ws('H', 0.95, 'hero'),
      ws('A', 0.6, 'standard'),
      ws('B', 0.4, 'standard'),
      ws('S', 0.01, 'shelved'),
    ];
    const later = [
      ws('B', 0.9, 'hero'),
      ws('S', 0.7, 'standard'),
      ws('A', 0.5, 'standard'),
      ws('H', 0.1, 'compact'),
    ];
    const cold = tick(EMPTY_ENGINE_STATE, smallInputs(first, { focusLocked: true }));
    let held = cold;
    for (let i = 0; i < 5; i += 1) {
      held = tick(held.state, smallInputs(later, { focusLocked: true }));
      expect(held.layout).toEqual(cold.layout);
    }
    expect(tick(held.state, smallInputs(later)).layout.heroId).toBe('B');
  });
});

describe('tick — calm mode lengthens dwell (ENG-03)', () => {
  it('sensoryStill requires 10 ticks of dwell before a change commits', () => {
    // The seed commit is free and immediate (05-FIX); dwell governs every LATER tier change.
    const seed = [ws('H', 0.95, 'hero'), ws('A', 0.4, 'standard')];
    const promoted = [ws('H', 0.95, 'hero'), ws('A', 0.7, 'primary')];
    let state = tick(EMPTY_ENGINE_STATE, smallInputs(seed, { sensoryStill: true })).state;
    expect(state.tierByWidget.get('A')).toBe('standard');
    // 9 ticks of holding the same proposed change should NOT commit yet (needs 10).
    for (let i = 0; i < 9; i += 1) {
      state = tick(state, smallInputs(promoted, { sensoryStill: true })).state;
    }
    expect(state.tierByWidget.get('A')).toBe('standard');
    // The 10th tick commits.
    state = tick(state, smallInputs(promoted, { sensoryStill: true })).state;
    expect(state.tierByWidget.get('A')).toBe('primary');
  });
});

describe('tick — T0 safety bypass', () => {
  it('a T0 widget commits its tier immediately, bypassing dwell', () => {
    const board: readonly WidgetScoringInput[] = buildBoard60(BOARD_60_SEED);
    const scored = scoreBoard(board, V1_GLOBAL_WEIGHTS, NOW);
    const topId = scored[0]?.widgetId ?? '';
    const inputs = inputsFor({ scored });
    // Mark the top widget T0 — it should commit on the first tick, no dwell wait.
    const result = tick(EMPTY_ENGINE_STATE, inputs, new Set([topId]));
    expect(result.state.tierByWidget.has(topId)).toBe(true);
  });
});

// ---------------------------------------------------------------------------------------------
// 05-01: board-level hero clamp (WR-01), order damping, Keep-still budget, intent bypass, IN-04.
// Small hand-built boards so every expectation is traceable to a single rule.
// ---------------------------------------------------------------------------------------------

/** A scored widget with an empty decomposition (tick never reads it). */
const ws = (widgetId: string, score: number, tier: SizeTier, overrideApplied?: OverrideKind) => {
  const w: WidgetScore = {
    widgetId,
    score,
    decomposition: [],
    tier,
    ...(overrideApplied !== undefined ? { overrideApplied } : {}),
  };
  return w;
};

/** A settled state whose committed tiers and last rendered layout reflect `board` (in order). */
const settledState = (
  board: readonly WidgetScore[],
  extra: Partial<EngineState> = {},
): EngineState => ({
  ...EMPTY_ENGINE_STATE,
  tierByWidget: new Map(board.map((w) => [w.widgetId, w.tier])),
  lastLayout: solveLayout(board),
  ...extra,
});

const smallInputs = (
  scored: readonly WidgetScore[],
  extra: Partial<TickInputs> = {},
): TickInputs => ({
  scored,
  focusLocked: false,
  now: NOW,
  rng: seededRng(1),
  sensoryStill: false,
  essentialOnly: false,
  ...extra,
});

/** Three live moves inside the trailing hour: the default 3/hr budget is spent. */
const SPENT = [NOW - 3_000, NOW - 2_000, NOW - 1_000] as const;

describe('mergeHeldOrder', () => {
  it('holds every non-movable widget in its prior relative order', () => {
    expect(mergeHeldOrder(['B', 'A', 'C'], ['A', 'B', 'C'], new Set())).toEqual(['A', 'B', 'C']);
  });

  it('places movable widgets at their proposed index and fills the rest from the prior order', () => {
    expect(mergeHeldOrder(['A', 'C', 'B', 'X'], ['X', 'A', 'B', 'C'], new Set(['X']))).toEqual([
      'A',
      'B',
      'C',
      'X',
    ]);
  });

  it('treats a widget absent from the prior order as movable and drops removed widgets', () => {
    expect(mergeHeldOrder(['N', 'A', 'B'], ['A', 'Z', 'B'], new Set())).toEqual(['N', 'A', 'B']);
  });
});

describe('tick — board-level hero clamp (WR-01)', () => {
  // Two widgets carry committed tier 'hero' (the state the old per-widget detector misread).
  const prior = [ws('A', 0.9, 'hero'), ws('B', 0.88, 'hero'), ws('C', 0.4, 'standard')];
  const reordered = [ws('B', 0.92, 'hero'), ws('A', 0.9, 'hero'), ws('C', 0.4, 'standard')];

  it('clamps a pure salience reorder of the hero inside the 15-min window, uncharged', () => {
    const state = settledState(prior, { lastHeroChangeAt: NOW - 60_000 });
    const r = tick(state, smallInputs(reordered));
    expect(r.layout.heroId).toBe('A');
    expect(r.layout.order).toEqual(['A', 'B', 'C']);
    expect(r.state.pendingReflow).toBe(true);
    expect(r.state.lastHeroChangeAt).toBe(NOW - 60_000);
    // The clamped order equals the prior order, so no move was charged for nothing.
    expect(r.state.moveTimestamps).toHaveLength(0);
  });

  it('lets the hero change outside the window and charges it (lastHeroChangeAt = now)', () => {
    const state = settledState(prior, { lastHeroChangeAt: NOW - HERO_CHANGE_WINDOW_MS });
    const r = tick(state, smallInputs(reordered));
    expect(r.layout.heroId).toBe('B');
    expect(r.state.lastHeroChangeAt).toBe(NOW);
    expect(r.state.moveTimestamps).toEqual([NOW]);
    expect(r.state.pendingReflow).toBe(false);
  });

  it('a hero change driven by a T0 widget bypasses the clamp and is uncharged', () => {
    const state = settledState(prior, { lastHeroChangeAt: NOW - 60_000 });
    const r = tick(state, smallInputs(reordered), new Set(['B']));
    expect(r.layout.heroId).toBe('B');
    expect(r.state.lastHeroChangeAt).toBe(NOW - 60_000);
    expect(r.state.moveTimestamps).toHaveLength(0);
  });

  it('a hero change caused by an intent on the prior hero is uncharged', () => {
    const state = settledState(prior, { lastHeroChangeAt: NOW - 60_000 });
    const snoozedA = [
      ws('B', 0.88, 'hero'),
      ws('C', 0.4, 'standard'),
      ws('A', 0, 'shelved', 'snooze'),
    ];
    const r = tick(state, smallInputs(snoozedA, { intentIds: new Set(['A']) }));
    expect(r.layout.heroId).toBe('B');
    expect(r.state.tierByWidget.get('A')).toBe('shelved');
    expect(r.state.lastHeroChangeAt).toBe(NOW - 60_000);
    expect(r.state.moveTimestamps).toHaveLength(0);
  });

  it('a hero clamp still holds when the budget is spent and a held order is used', () => {
    const before = [ws('A', 0.9, 'hero'), ws('B', 0.5, 'standard'), ws('C', 0.45, 'standard')];
    const after = [ws('C', 0.95, 'standard'), ws('A', 0.9, 'hero'), ws('B', 0.5, 'standard')];
    const state = settledState(before, {
      lastHeroChangeAt: NOW - 60_000,
      moveTimestamps: [...SPENT],
    });
    const r = tick(state, smallInputs(after));
    expect(r.layout.heroId).toBe('A');
    expect(r.state.pendingReflow).toBe(true);
  });
});

describe('tick — within-tier order damping (move budget)', () => {
  const before = [ws('H', 0.95, 'hero'), ws('A', 0.5, 'standard'), ws('B', 0.45, 'standard')];
  const after = [ws('H', 0.95, 'hero'), ws('B', 0.52, 'standard'), ws('A', 0.5, 'standard')];

  it('with budget available a within-tier swap commits and is charged one move', () => {
    const r = tick(settledState(before), smallInputs(after));
    expect(r.layout.order).toEqual(['H', 'B', 'A']);
    expect(r.state.moveTimestamps).toEqual([NOW]);
    expect(r.state.pendingReflow).toBe(false);
  });

  it('with the budget spent the swap is held (A before B) and a reflow is owed', () => {
    const r = tick(settledState(before, { moveTimestamps: [...SPENT] }), smallInputs(after));
    expect(r.layout.order).toEqual(['H', 'A', 'B']);
    expect(r.state.moveTimestamps).toEqual([...SPENT]);
    expect(r.state.pendingReflow).toBe(true);
  });

  it('an unchanged order is never charged', () => {
    const r = tick(settledState(before), smallInputs(before));
    expect(r.layout.order).toEqual(['H', 'A', 'B']);
    expect(r.state.moveTimestamps).toHaveLength(0);
    expect(r.state.pendingReflow).toBe(false);
  });
});

describe('tick — Keep-still move budget', () => {
  const before = [ws('H', 0.95, 'hero'), ws('A', 0.5, 'standard'), ws('B', 0.45, 'standard')];
  const after = [ws('H', 0.95, 'hero'), ws('B', 0.52, 'standard'), ws('A', 0.5, 'standard')];
  const oneMove = { moveTimestamps: [NOW - 1_000] };

  it('sensoryStill with no explicit budget caps moves at 1 per hour', () => {
    const r = tick(settledState(before, oneMove), smallInputs(after, { sensoryStill: true }));
    expect(r.layout.order).toEqual(['H', 'A', 'B']);
    expect(r.state.pendingReflow).toBe(true);
  });

  it('an explicit moveBudgetPerHour overrides the Keep-still default', () => {
    const r = tick(
      settledState(before, oneMove),
      smallInputs(after, { sensoryStill: true, moveBudgetPerHour: 2 }),
    );
    expect(r.layout.order).toEqual(['H', 'B', 'A']);
    expect(r.state.moveTimestamps).toHaveLength(2);
  });

  it('without Keep-still the default 3/hour budget applies', () => {
    const r = tick(settledState(before, oneMove), smallInputs(after));
    expect(r.layout.order).toEqual(['H', 'B', 'A']);
  });
});

describe('tick — user-intent bypass (pin / snooze / shelve / mute)', () => {
  const before = [
    ws('H', 0.95, 'hero'),
    ws('A', 0.5, 'standard'),
    ws('X', 0.45, 'standard'),
    ws('B', 0.4, 'standard'),
    ws('C', 0.36, 'standard'),
  ];
  // X is now snoozed; C's score also rose past A (a reorder the lock must NOT apply).
  const afterLocked = [
    ws('H', 0.95, 'hero'),
    ws('C', 0.55, 'standard'),
    ws('A', 0.5, 'standard'),
    ws('B', 0.4, 'standard'),
    ws('X', 0, 'shelved', 'snooze'),
  ];

  it('under focus lock re-places only X; every other widget keeps its prior relative order', () => {
    const state = settledState(before);
    const r = tick(
      state,
      smallInputs(afterLocked, { focusLocked: true, intentIds: new Set(['X']) }),
    );
    expect(r.layout.order).toEqual(['H', 'A', 'B', 'C', 'X']);
    const others = r.layout.order.filter((id) => id !== 'X');
    const priorOthers = (state.lastLayout?.order ?? []).filter((id) => id !== 'X');
    expect(others).toEqual(priorOthers);
    expect(r.state.tierByWidget.get('X')).toBe('shelved');
    for (const id of ['H', 'A', 'B', 'C']) {
      expect(r.state.tierByWidget.get(id)).toBe(state.tierByWidget.get(id));
    }
    expect(r.state.moveTimestamps).toEqual(state.moveTimestamps);
    expect(r.state.dwellByWidget).toBe(state.dwellByWidget);
    expect(r.state.pendingReflow).toBe(true);
    expect(r.state.lastLayout).toEqual(r.layout);
  });

  it('under focus lock with no intents the prior layout is still frozen', () => {
    const state = settledState(before);
    const r = tick(state, smallInputs(afterLocked, { focusLocked: true, intentIds: new Set() }));
    expect(r.layout).toBe(state.lastLayout);
  });

  it('unlocked, X commits its new tier on the same tick (no dwell), uncharged', () => {
    const after = [
      ws('H', 0.95, 'hero'),
      ws('A', 0.5, 'standard'),
      ws('B', 0.4, 'standard'),
      ws('C', 0.36, 'standard'),
      ws('X', 0, 'shelved', 'snooze'),
    ];
    const state = settledState(before, { moveTimestamps: [...SPENT] });
    const r = tick(state, smallInputs(after, { intentIds: new Set(['X']) }));
    expect(r.state.tierByWidget.get('X')).toBe('shelved');
    expect(r.state.dwellByWidget.get('X')).toBe(0);
    expect(r.layout.order).toEqual(['H', 'A', 'B', 'C', 'X']);
    expect(r.state.moveTimestamps).toEqual([...SPENT]);
    expect(r.state.pendingReflow).toBe(false);

    // Without the intent the same change must dwell first and cannot spend the spent budget.
    const plain = tick(state, smallInputs(after));
    expect(plain.state.tierByWidget.get('X')).toBe('standard');
    expect(plain.layout.order).toEqual(['H', 'A', 'X', 'B', 'C']);
    expect(plain.state.pendingReflow).toBe(true);
  });
});

describe('tick — IN-04 budget-denied dwell commit retries next tick', () => {
  it('leaves the dwell counter at dwellNeeded - 1 instead of re-dwelling', () => {
    const before = [ws('H', 0.95, 'hero'), ws('A', 0.4, 'standard')];
    const after = [ws('H', 0.95, 'hero'), ws('A', 0.7, 'primary')];
    const state = settledState(before, {
      moveTimestamps: [...SPENT],
      dwellByWidget: new Map([['A', 1]]),
    });
    const r = tick(state, smallInputs(after));
    expect(r.state.tierByWidget.get('A')).toBe('standard');
    expect(r.state.dwellByWidget.get('A')).toBe(1);
    expect(r.state.pendingReflow).toBe(true);

    // Once the budget window frees up, the very next tick commits (no fresh 2-tick dwell).
    const later = tick(r.state, smallInputs(after, { now: NOW + 3_600_000 }));
    expect(later.state.tierByWidget.get('A')).toBe('primary');
  });
});

describe('tick — determinism with the new inputs (ENG-06)', () => {
  it('double replay of the churn storm with intents, Keep-still and lock is byte-identical', () => {
    const run = (): string[] => {
      const storm = buildChurnStorm(CHURN_STORM_SEED, 30);
      let state = EMPTY_ENGINE_STATE;
      const out: string[] = [];
      storm.forEach((board, t) => {
        const now = NOW + t * 60_000;
        const scored = scoreBoard(board, V1_GLOBAL_WEIGHTS, now);
        const intentId = scored[t % scored.length]?.widgetId ?? '';
        const r = tick(state, {
          scored,
          focusLocked: t % 5 === 4,
          now,
          rng: seededRng(t),
          sensoryStill: t % 7 === 0,
          essentialOnly: false,
          ...(t % 3 === 0 ? { intentIds: new Set([intentId]) } : {}),
          ...(t % 4 === 0 ? { moveBudgetPerHour: 2 } : {}),
        });
        state = r.state;
        out.push(JSON.stringify(r.layout));
      });
      return out;
    };
    expect(run()).toEqual(run());
  });
});

// ---------------------------------------------------------------------------------------------
// 05-FIX: a widget's FIRST tier commit (no committed tier → the tier it is already drawn at) is
// free — no dwell, no budget charge — exactly like T0 and user intents. The budget meters VISIBLE
// movement; seeding a fresh board moves nothing, so it must not starve a real spike.
// ---------------------------------------------------------------------------------------------

describe('tick — first tier commit is free (05-FIX)', () => {
  const MINUTE = 60_000;
  /** A fresh 13-widget board spanning hero / primary / standard / compact bands. */
  const fresh: readonly WidgetScore[] = [
    ws('H', 0.9, 'hero'),
    ws('P1', 0.7, 'primary'),
    ws('P2', 0.66, 'primary'),
    ws('P3', 0.62, 'primary'),
    ws('S1', 0.5, 'standard'),
    ws('S2', 0.47, 'standard'),
    ws('S3', 0.44, 'standard'),
    ws('S4', 0.41, 'standard'),
    ws('S5', 0.38, 'standard'),
    ws('C1', 0.3, 'compact'),
    ws('C2', 0.26, 'compact'),
    ws('C3', 0.22, 'compact'),
    ws('C4', 0.18, 'compact'),
  ];
  /** S5 spikes above S1 but stays inside the standard band: a pure within-tier reorder. */
  const reorderSpike: readonly WidgetScore[] = [
    ...fresh.slice(0, 4),
    ws('S5', 0.52, 'standard'),
    ...fresh.slice(4, 8),
    ...fresh.slice(9),
  ];
  /**
   * P1 spikes from primary into hero (clears 0.82 + δ) while staying below H, so the salience order
   * is unchanged: a pure tier promotion, isolated from the (separately budgeted) order damping.
   */
  const tierSpike: readonly WidgetScore[] = [
    fresh[0] as WidgetScore,
    ws('P1', 0.89, 'hero'),
    ...fresh.slice(2),
  ];

  /** Tick `scored` `n` times from `state`, one minute apart starting at `start`. */
  const run = (
    state: EngineState,
    scored: readonly WidgetScore[],
    n: number,
    start: number,
    extra: Partial<TickInputs> = {},
  ) => {
    let s = state;
    let last = tick(s, smallInputs(scored, { now: start, ...extra }));
    s = last.state;
    for (let i = 1; i < n; i += 1) {
      last = tick(s, smallInputs(scored, { now: start + i * MINUTE, ...extra }));
      s = last.state;
    }
    return last;
  };

  for (const [label, extra] of [
    ['standard (3 moves/h)', {}],
    ['Keep-still (1 move/h)', { sensoryStill: true }],
  ] as const) {
    describe(label, () => {
      it('the first tick commits every tier at its band, uncharged, with nothing owed', () => {
        const r = tick(EMPTY_ENGINE_STATE, smallInputs(fresh, extra));
        expect([...r.state.tierByWidget.entries()]).toEqual(fresh.map((w) => [w.widgetId, w.tier]));
        expect(r.state.moveTimestamps).toEqual([]);
        expect(r.state.pendingReflow).toBe(false);
        expect(r.layout.order).toEqual(fresh.map((w) => w.widgetId));
      });

      it('a within-tier spike right after the seed tick moves, charged exactly one move', () => {
        // Seed, then hold steady past the longest dwell (10 ticks) so a dwell-gated seed would
        // have committed — and drained the budget — before the spike arrives.
        const settled = run(EMPTY_ENGINE_STATE, fresh, 11, NOW, extra);
        expect(settled.state.moveTimestamps).toEqual([]);
        const spikeAt = NOW + 11 * MINUTE;
        const r = tick(settled.state, smallInputs(reorderSpike, { now: spikeAt, ...extra }));
        expect(r.layout.order.indexOf('S5')).toBeLessThan(r.layout.order.indexOf('S1'));
        expect(r.state.moveTimestamps).toEqual([spikeAt]);
        expect(r.state.pendingReflow).toBe(false);
      });

      it('a tier-crossing spike commits after its dwell, within budget', () => {
        const seeded = tick(EMPTY_ENGINE_STATE, smallInputs(fresh, { now: NOW, ...extra }));
        const dwell = 'sensoryStill' in extra ? 10 : 2;
        // One tick short of the dwell: still compact, a reflow owed, nothing charged.
        if (dwell > 1) {
          const early = run(seeded.state, tierSpike, dwell - 1, NOW + MINUTE, extra);
          expect(early.state.tierByWidget.get('P1')).toBe('primary');
          expect(early.state.pendingReflow).toBe(true);
          expect(early.state.moveTimestamps).toEqual([]);
        }
        const r = run(seeded.state, tierSpike, dwell, NOW + MINUTE, extra);
        expect(r.state.tierByWidget.get('P1')).toBe('hero');
        expect(r.state.moveTimestamps).toHaveLength(1);
        expect(r.state.pendingReflow).toBe(false);
      });
    });
  }

  it('a widget added to a settled, budget-spent board commits free; the rest stay in order', () => {
    const before = [ws('H', 0.95, 'hero'), ws('A', 0.5, 'standard'), ws('B', 0.45, 'standard')];
    const added = [
      ws('H', 0.95, 'hero'),
      ws('N', 0.7, 'primary'),
      ws('A', 0.5, 'standard'),
      ws('B', 0.45, 'standard'),
    ];
    const state = settledState(before, { moveTimestamps: [...SPENT] });
    const r = tick(state, smallInputs(added));
    expect(r.state.tierByWidget.get('N')).toBe('primary');
    // Appearing is not moving: N takes its proposed slot, A and B keep their relative order.
    expect(r.layout.order).toEqual(['H', 'N', 'A', 'B']);
    expect(r.state.moveTimestamps).toEqual([...SPENT]);
    expect(r.state.pendingReflow).toBe(false);
  });

  it('a first commit does not buy a free reorder for a widget already on the rendered board', () => {
    // N was rendered (prior layout) without a committed tier; now it out-scores A. Seeding its tier
    // is free, but jumping ahead of A is a real move and the budget is spent, so it is held.
    const rendered = [ws('H', 0.95, 'hero'), ws('A', 0.5, 'standard'), ws('N', 0.45, 'standard')];
    const state: EngineState = {
      ...EMPTY_ENGINE_STATE,
      tierByWidget: new Map([
        ['H', 'hero'],
        ['A', 'standard'],
      ]),
      lastLayout: solveLayout(rendered),
      moveTimestamps: [...SPENT],
    };
    const r = tick(
      state,
      smallInputs([ws('H', 0.95, 'hero'), ws('N', 0.52, 'standard'), ws('A', 0.5, 'standard')]),
    );
    expect(r.state.tierByWidget.get('N')).toBe('standard');
    expect(r.layout.order).toEqual(['H', 'A', 'N']);
    expect(r.state.moveTimestamps).toEqual([...SPENT]);
    expect(r.state.pendingReflow).toBe(true);
  });

  it('under focus lock with intents, a newly rendered widget is seeded at the tier it is drawn at', () => {
    const before = [ws('H', 0.95, 'hero'), ws('X', 0.5, 'standard')];
    const state = settledState(before);
    const lockedBoard = [
      ws('H', 0.95, 'hero'),
      ws('N', 0.3, 'compact'),
      ws('X', 0, 'shelved', 'snooze'),
    ];
    const locked = tick(
      state,
      smallInputs(lockedBoard, { focusLocked: true, intentIds: new Set(['X']) }),
    );
    expect(locked.state.tierByWidget.get('N')).toBe('compact');
    // Unlocked, N's score rose into the standard band (not past hysteresis): it stays compact
    // rather than silently re-tiering on a "first" commit.
    const unlocked = tick(
      locked.state,
      smallInputs([ws('H', 0.95, 'hero'), ws('N', 0.37, 'standard'), ws('X', 0, 'shelved')]),
    );
    expect(unlocked.state.tierByWidget.get('N')).toBe('compact');
  });
});
