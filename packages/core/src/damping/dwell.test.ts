import { describe, expect, it } from 'vitest';
import { EMPTY_ENGINE_STATE } from '../engine/types.js';
import { applyDwell, requiredDwell } from './dwell.js';

describe('requiredDwell — 2 ticks default, 10 when calm (ENG-03)', () => {
  it('is 2 ticks by default', () => {
    expect(requiredDwell({ sensoryStill: false, essentialOnly: false })).toBe(2);
  });

  it('extends to 10 ticks when sensoryStill', () => {
    expect(requiredDwell({ sensoryStill: true, essentialOnly: false })).toBe(10);
  });

  it('extends to 10 ticks when essentialOnly', () => {
    expect(requiredDwell({ sensoryStill: false, essentialOnly: true })).toBe(10);
  });
});

describe('applyDwell — a tier change must hold N consecutive ticks (ENG-03)', () => {
  it('a change holding 1 tick does not commit; holding 2 consecutive ticks commits', () => {
    // currentTier = standard, proposedTier = primary, 2-tick dwell, not T0.
    const t1 = applyDwell(EMPTY_ENGINE_STATE, 'w1', 'primary', 'standard', false, 2);
    expect(t1.commit).toBe(false);
    expect(t1.state.dwellByWidget.get('w1')).toBe(1);

    // Second consecutive tick with the same proposed change → counter reaches 2 → commit.
    const t2 = applyDwell(t1.state, 'w1', 'primary', 'standard', false, 2);
    expect(t2.commit).toBe(true);
  });

  it('resets the dwell counter when the proposed tier equals the current tier (no change)', () => {
    const t1 = applyDwell(EMPTY_ENGINE_STATE, 'w1', 'primary', 'standard', false, 2);
    expect(t1.commit).toBe(false);
    // No proposed change this tick (proposed == current) → counter resets to 0, no commit.
    const t2 = applyDwell(t1.state, 'w1', 'standard', 'standard', false, 2);
    expect(t2.commit).toBe(false);
    expect(t2.state.dwellByWidget.get('w1') ?? 0).toBe(0);
  });

  it('with sensoryStill=true the dwell requirement becomes 10 ticks', () => {
    const dwellNeeded = requiredDwell({ sensoryStill: true, essentialOnly: false });
    expect(dwellNeeded).toBe(10);
    let state = EMPTY_ENGINE_STATE;
    for (let tick = 1; tick < 10; tick += 1) {
      const r = applyDwell(state, 'w1', 'primary', 'standard', false, dwellNeeded);
      expect(r.commit).toBe(false);
      state = r.state;
    }
    // 10th consecutive tick → commit.
    const r10 = applyDwell(state, 'w1', 'primary', 'standard', false, dwellNeeded);
    expect(r10.commit).toBe(true);
  });

  it('a T0-bearing widget promotes on tick 1 (dwell bypassed)', () => {
    const r = applyDwell(EMPTY_ENGINE_STATE, 'wT0', 'hero', 'standard', true, 2);
    expect(r.commit).toBe(true);
    // Dwell counter is reset to 0 after a T0 immediate commit.
    expect(r.state.dwellByWidget.get('wT0') ?? 0).toBe(0);
  });

  it('is immutable — the input state is never mutated', () => {
    const before = EMPTY_ENGINE_STATE;
    applyDwell(before, 'w1', 'primary', 'standard', false, 2);
    expect(before.dwellByWidget.size).toBe(0);
  });
});
