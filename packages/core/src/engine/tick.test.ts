import { describe, expect, it } from 'vitest';
import { BOARD_60_SEED, buildBoard60 } from '../__fixtures__/board-60.js';
import { scoreBoard } from '../salience/score.js';
import type { WidgetScoringInput } from '../salience/types.js';
import { V1_GLOBAL_WEIGHTS } from '../salience/types.js';
import { seededRng } from '../time/clock.js';
import { tick } from './tick.js';
import type { TickInputs } from './types.js';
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
    // Dwell is 2 ticks by default; a tier change commits only after it holds twice.
    const inputs = inputsFor();
    const first = tick(EMPTY_ENGINE_STATE, inputs);
    const second = tick(first.state, inputs);
    // After two identical ticks, at least the hero's tier is committed.
    expect(second.state.tierByWidget.size).toBeGreaterThan(0);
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

  it('a change deferred under lock commits on the next unlocked tick', () => {
    const inputs = inputsFor();
    // Lock on a fresh state: nothing commits, pendingReflow set.
    const locked = tick(EMPTY_ENGINE_STATE, { ...inputs, focusLocked: true });
    expect(locked.state.tierByWidget.size).toBe(0);
    expect(locked.state.pendingReflow).toBe(true);
    // Unlock: now the pipeline runs and begins committing (dwell permitting).
    const unlocked = tick(locked.state, inputs);
    // After the first unlocked tick the dwell counters advance; a second commits.
    const settled = tick(unlocked.state, inputs);
    expect(settled.state.tierByWidget.size).toBeGreaterThan(0);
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

  it('CR-02: a cold lock (lastLayout null) falls back to a committed-tier solve without throwing', () => {
    const inputs = inputsFor();
    // EMPTY_ENGINE_STATE has lastLayout: null — the fallback branch must solve from committed tiers.
    const locked = tick(EMPTY_ENGINE_STATE, { ...inputs, focusLocked: true });
    expect(locked.layout.order).toHaveLength(60);
    expect(locked.layout.byBreakpoint[0]?.placements.filter((p) => p.tier === 'hero')).toHaveLength(
      1,
    );
    // Cold lock commits nothing and marks a reflow owed (existing behavior preserved).
    expect(locked.state.tierByWidget.size).toBe(0);
    expect(locked.state.pendingReflow).toBe(true);
  });
});

describe('tick — calm mode lengthens dwell (ENG-03)', () => {
  it('sensoryStill requires 10 ticks of dwell before a change commits', () => {
    const inputs = inputsFor({ sensoryStill: true });
    let state = EMPTY_ENGINE_STATE;
    // 9 ticks of holding the same proposed change should NOT commit yet (needs 10).
    for (let i = 0; i < 9; i += 1) {
      state = tick(state, inputs).state;
    }
    expect(state.tierByWidget.size).toBe(0);
    // The 10th tick commits.
    state = tick(state, inputs).state;
    expect(state.tierByWidget.size).toBeGreaterThan(0);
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
