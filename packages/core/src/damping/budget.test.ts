import { describe, expect, it } from 'vitest';
import { EMPTY_ENGINE_STATE } from '../engine/types.js';
import {
  applyMoveBudget,
  HERO_CHANGE_WINDOW_MS,
  heroChangeAllowed,
  MOVE_BUDGET_PER_HOUR,
  MOVE_WINDOW_MS,
  STILL_MOVE_BUDGET_PER_HOUR,
} from './budget.js';

describe('budget constants (ENG-03)', () => {
  it('≤3 moves/hour, 15-min hero window, 1-hour move window', () => {
    expect(MOVE_BUDGET_PER_HOUR).toBe(3);
    expect(HERO_CHANGE_WINDOW_MS).toBe(900_000);
    expect(MOVE_WINDOW_MS).toBe(3_600_000);
  });
});

describe('applyMoveBudget — ≤3 position changes per hour (ENG-03)', () => {
  it('given a storm wanting 5 moves in one hour, exactly 3 commit and the rest DEFER', () => {
    let state = EMPTY_ENGINE_STATE;
    const base = 1_000_000;
    const decisions: boolean[] = [];
    // Five non-hero moves spread across one simulated hour (each 10 min apart).
    for (let i = 0; i < 5; i += 1) {
      const now = base + i * 600_000; // 0, 10, 20, 30, 40 min
      const r = applyMoveBudget(state, now, false, false);
      decisions.push(r.allowed);
      if (r.allowed) {
        state = r.state;
      }
      // DEFERRED moves do not push to the window — the caller keeps them pending.
    }
    expect(decisions.filter(Boolean)).toHaveLength(3);
    // The 4th and 5th are deferred (not dropped — the caller retries them next window).
    expect(decisions).toEqual([true, true, true, false, false]);
  });

  it('prunes moves older than the trailing 1-hour window so budget refreshes', () => {
    let state = EMPTY_ENGINE_STATE;
    // Three moves at t=0.
    for (let i = 0; i < 3; i += 1) {
      const r = applyMoveBudget(state, 0, false, false);
      expect(r.allowed).toBe(true);
      state = r.state;
    }
    // A 4th move at t=0 is denied (budget exhausted).
    expect(applyMoveBudget(state, 0, false, false).allowed).toBe(false);
    // But at t = 1h + 1ms the three old moves have aged out of the window → allowed again.
    const r = applyMoveBudget(state, MOVE_WINDOW_MS + 1, false, false);
    expect(r.allowed).toBe(true);
  });

  it('a 4th hero change inside 15 min is deferred', () => {
    // Use a realistic wall-clock epoch base (never literally 0, which is the "no hero change yet"
    // cold-start sentinel in EMPTY_ENGINE_STATE) so a real stamp cannot collide with the sentinel.
    const t0 = 1_700_000_000_000;
    let state = EMPTY_ENGINE_STATE;
    // First hero change commits and stamps lastHeroChangeAt (the 0 sentinel is far in the past).
    const r1 = applyMoveBudget(state, t0, true, false);
    expect(r1.allowed).toBe(true);
    state = r1.state;
    expect(state.lastHeroChangeAt).toBe(t0);
    // A second hero change 10 min later is inside the 15-min window → deferred.
    const r2 = applyMoveBudget(state, t0 + 600_000, true, false);
    expect(r2.allowed).toBe(false);
    // A hero change exactly 15 min later is allowed (>= HERO_CHANGE_WINDOW_MS).
    const r3 = applyMoveBudget(state, t0 + HERO_CHANGE_WINDOW_MS, true, false);
    expect(r3.allowed).toBe(true);
  });

  it('T0 promotions commit regardless of budget and do NOT consume it or reset the hero window', () => {
    let state = EMPTY_ENGINE_STATE;
    // Exhaust the budget with three non-T0 moves.
    for (let i = 0; i < 3; i += 1) {
      const r = applyMoveBudget(state, 0, false, false);
      state = r.state;
    }
    expect(state.moveTimestamps).toHaveLength(3);
    // A T0 move is allowed even though the budget is exhausted.
    const t0Move = applyMoveBudget(state, 0, false, true);
    expect(t0Move.allowed).toBe(true);
    // It did NOT push to the move window (still 3) — T0 is uncharged.
    expect(t0Move.state.moveTimestamps).toHaveLength(3);

    // A T0 hero change inside the 15-min window is also allowed and does NOT stamp lastHeroChangeAt.
    const t0Hero = applyMoveBudget(t0Move.state, 100, true, true);
    expect(t0Hero.allowed).toBe(true);
    expect(t0Hero.state.lastHeroChangeAt).toBe(EMPTY_ENGINE_STATE.lastHeroChangeAt);
  });

  it('is immutable — the input state is never mutated', () => {
    const before = EMPTY_ENGINE_STATE;
    applyMoveBudget(before, 0, false, false);
    expect(before.moveTimestamps).toHaveLength(0);
  });
});

describe('applyMoveBudget — budgetPerHour parameter (Keep-still, 05-01)', () => {
  const T = 1_700_000_000_000;

  it('Keep-still is 1 move per hour', () => {
    expect(STILL_MOVE_BUDGET_PER_HOUR).toBe(1);
  });

  it('a budget of 1/hour denies the second move inside one hour', () => {
    const r1 = applyMoveBudget(EMPTY_ENGINE_STATE, T, false, false, STILL_MOVE_BUDGET_PER_HOUR);
    expect(r1.allowed).toBe(true);
    const r2 = applyMoveBudget(r1.state, T + 60_000, false, false, STILL_MOVE_BUDGET_PER_HOUR);
    expect(r2.allowed).toBe(false);
    expect(r2.state).toBe(r1.state);
    // Once the first move ages out of the hour window the budget refreshes.
    const r3 = applyMoveBudget(r1.state, T + MOVE_WINDOW_MS + 1, false, false, 1);
    expect(r3.allowed).toBe(true);
  });

  it('the default parameter keeps the 3/hour behaviour', () => {
    let state = EMPTY_ENGINE_STATE;
    for (let i = 0; i < 3; i += 1) {
      const r = applyMoveBudget(state, T, false, false);
      expect(r.allowed).toBe(true);
      state = r.state;
    }
    expect(applyMoveBudget(state, T, false, false).allowed).toBe(false);
  });

  it('an explicit larger budget is honoured', () => {
    let state = EMPTY_ENGINE_STATE;
    for (let i = 0; i < 5; i += 1) {
      const r = applyMoveBudget(state, T, false, false, 5);
      expect(r.allowed).toBe(true);
      state = r.state;
    }
    expect(applyMoveBudget(state, T, false, false, 5).allowed).toBe(false);
  });
});

describe('heroChangeAllowed — board-level hero window (WR-01)', () => {
  const T = 1_700_000_000_000;

  it('is true iff now - lastHeroChangeAt >= HERO_CHANGE_WINDOW_MS', () => {
    const stamped = { ...EMPTY_ENGINE_STATE, lastHeroChangeAt: T };
    expect(heroChangeAllowed(stamped, T)).toBe(false);
    expect(heroChangeAllowed(stamped, T + HERO_CHANGE_WINDOW_MS - 1)).toBe(false);
    expect(heroChangeAllowed(stamped, T + HERO_CHANGE_WINDOW_MS)).toBe(true);
  });

  it('the cold-start sentinel (0) never blocks a realistic now', () => {
    expect(heroChangeAllowed(EMPTY_ENGINE_STATE, T)).toBe(true);
  });
});
