import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { BOARD_60_SEED, buildBoard60 } from '../__fixtures__/board-60.js';
import { scoreBoard } from '../salience/score.js';
import { V1_GLOBAL_WEIGHTS } from '../salience/types.js';
import { seededRng } from '../time/clock.js';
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

const GOLDEN_PATH = join(dirname(fileURLToPath(import.meta.url)), '__golden__', 'layout-60.json');

const NOW = 1_700_000_000_000;

/** The canonical replay input: the scored 60-widget board at the fixed seed + fixed now. */
const canonicalInputs = (): TickInputs => ({
  scored: scoreBoard(buildBoard60(BOARD_60_SEED), V1_GLOBAL_WEIGHTS),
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
    const golden = readFileSync(GOLDEN_PATH, 'utf8');
    // The golden is the canonical pretty-printed layout; compare parsed structures AND re-serialize
    // to prove the layout is byte-identical to the committed fixture.
    expect(layout).toEqual(JSON.parse(golden));
    expect(`${JSON.stringify(layout, null, 2)}\n`).toBe(golden);
  });
});
