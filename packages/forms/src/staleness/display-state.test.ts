import { describe, expect, it } from 'vitest';
import { computeDisplayState, PROVISIONAL_OBS_THRESHOLD } from './display-state.js';

const CADENCE = 60_000; // 1-minute cadence
const BASE = {
  observedAtMs: 1_000_000,
  cadenceMs: CADENCE,
  confidence: 1,
  inSegmentObs: 30,
  nowMs: 1_000_000,
} as const;

describe('computeDisplayState — confidence & staleness (FORM-05)', () => {
  it('is current when fresh', () => {
    const s = computeDisplayState(BASE);
    expect(s.staleness).toBe('current');
    expect(s.ageLabel).toBeNull();
    expect(s.forecast).toBe(false);
    expect(s.provisional).toBe(false);
    expect(s.error).toBe(false);
  });

  it('goes stale STRICTLY beyond 2× cadence and attaches an age label', () => {
    const s = computeDisplayState({ ...BASE, nowMs: BASE.observedAtMs + 2 * CADENCE + 1 });
    expect(s.staleness).toBe('stale');
    expect(s.ageLabel).not.toBeNull();
  });

  it('is NOT stale at exactly 2× cadence (boundary is strictly greater)', () => {
    const s = computeDisplayState({ ...BASE, nowMs: BASE.observedAtMs + 2 * CADENCE });
    expect(s.staleness).toBe('current');
    expect(s.ageLabel).toBeNull();
  });

  it('marks confidence < 1 as a forecast', () => {
    expect(computeDisplayState({ ...BASE, confidence: 0.73 }).forecast).toBe(true);
    expect(computeDisplayState({ ...BASE, confidence: 1 }).forecast).toBe(false);
  });

  it('marks fewer than 7 in-segment observations as provisional', () => {
    expect(computeDisplayState({ ...BASE, inSegmentObs: 6 }).provisional).toBe(true);
    expect(
      computeDisplayState({ ...BASE, inSegmentObs: PROVISIONAL_OBS_THRESHOLD }).provisional,
    ).toBe(false);
  });

  it('surfaces a source error and still keeps an age label (last-known value shown)', () => {
    const s = computeDisplayState({ ...BASE, sourceError: true });
    expect(s.error).toBe(true);
    expect(s.ageLabel).not.toBeNull();
  });

  it('never reads an ambient clock — nowMs drives every decision', () => {
    const atNow = computeDisplayState({ ...BASE, nowMs: BASE.observedAtMs });
    const stale = computeDisplayState({ ...BASE, nowMs: BASE.observedAtMs + 10 * CADENCE });
    expect(atNow.staleness).toBe('current');
    expect(stale.staleness).toBe('stale');
  });
});
