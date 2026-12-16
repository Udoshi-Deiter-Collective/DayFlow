import { describe, expect, it } from 'vitest';
import { BOARD_60_SEED, buildBoard60 } from '../__fixtures__/board-60.js';
import { scoreBoard } from '../salience/score.js';
import { V1_GLOBAL_WEIGHTS } from '../salience/types.js';
import { seededRng } from '../time/clock.js';
// The golden fixture is loaded via a native JSON import — NOT node:fs — so this test keeps
// packages/core free of node builtins (the `core-no-node-builtins` boundary gate). Byte-identity is
// proven by re-serializing the parsed golden through the SAME canonical formatter the fixture was
// generated with (`JSON.stringify(_, null, 2) + '\n'`), so an altered layout fails both the
// structural `toEqual` and the canonical-bytes comparison.
import goldenLayout from './__golden__/layout-60.json' with { type: 'json' };
import { tick } from './tick.js';
import type { TickInputs } from './types.js';
import { EMPTY_ENGINE_STATE } from './types.js';

/**
 * ENG-06 (WH-014): an identical signal history + profile must produce a byte-identical layout — in
 * Node CI and, by construction (no Date.now / Math.random, fixed f64 sum order, total-order sorts
 * with id tiebreak), in the Phase-5 browser worker. These tests assert the byte-identity on a
 * double-replay AND against a committed golden fixture that any future engine change must consciously
 * update.
 */

const NOW = 1_700_000_000_000;

/** The canonical replay input: the scored 60-widget board at the fixed seed + fixed now. */
const canonicalInputs = (): TickInputs => ({
  scored: scoreBoard(buildBoard60(BOARD_60_SEED), V1_GLOBAL_WEIGHTS, NOW),
  focusLocked: false,
  now: NOW,
  rng: seededRng(BOARD_60_SEED),
  sensoryStill: false,
  essentialOnly: false,
});

describe('ENG-06 — byte-identical replay (WH-014)', () => {
  it('a double-run from the same start state is deep-equal (layout + state + decompositions)', () => {
    const a = tick(EMPTY_ENGINE_STATE, canonicalInputs());
    const b = tick(EMPTY_ENGINE_STATE, canonicalInputs());
    expect(b).toEqual(a);
    expect(JSON.stringify(b.layout)).toBe(JSON.stringify(a.layout));
  });

  it('replaying a tick sequence twice produces a byte-identical layout at every step', () => {
    const inputs = canonicalInputs();
    const runSequence = (): string[] => {
      const layouts: string[] = [];
      let state = EMPTY_ENGINE_STATE;
      for (let i = 0; i < 12; i += 1) {
        const r = tick(state, inputs);
        state = r.state;
        layouts.push(JSON.stringify(r.layout));
      }
      return layouts;
    };
    expect(runSequence()).toEqual(runSequence());
  });

  it('feeding state′ back with the same inputs stays byte-identical (fixed point reached)', () => {
    const inputs = canonicalInputs();
    let state = EMPTY_ENGINE_STATE;
    // Run long enough for all tier changes to settle.
    for (let i = 0; i < 20; i += 1) {
      state = tick(state, inputs).state;
    }
    const settledA = tick(state, inputs);
    const settledB = tick(settledA.state, inputs);
    // Once settled, consecutive layouts are byte-identical.
    expect(JSON.stringify(settledB.layout)).toBe(JSON.stringify(settledA.layout));
  });
});

describe('ENG-06 — golden-layout fixture (cross-platform contract, T-04-21)', () => {
  it('JSON.stringify(tick(...).layout) equals the committed __golden__/layout-60.json', () => {
    const { layout } = tick(EMPTY_ENGINE_STATE, canonicalInputs());
    // Structural equality against the parsed fixture, AND canonical byte-identity: both the live
    // layout and the committed golden must serialize to the SAME pretty-printed string (the exact
    // form the fixture file holds). Any future engine change that alters the layout fails here and
    // must consciously regenerate the golden.
    expect(layout).toEqual(goldenLayout);
    expect(JSON.stringify(layout, null, 2)).toBe(JSON.stringify(goldenLayout, null, 2));
  });
});
