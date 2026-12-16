import { describe, expect, it } from 'vitest';
import { buildChurnStorm, CHURN_STORM_SEED } from '../__fixtures__/churn-storm.js';
import type { EngineState } from '../engine/types.js';
import { EMPTY_ENGINE_STATE } from '../engine/types.js';
import { TIER_SPECS } from '../layout/types.js';
import { scoreBoard } from '../salience/score.js';
import type { SizeTier } from '../salience/types.js';
import { V1_GLOBAL_WEIGHTS } from '../salience/types.js';
import { applyMoveBudget } from './budget.js';
import { applyDwell, requiredDwell } from './dwell.js';
import { isFocusLocked } from './focus-lock.js';
import { resolveTierWithHysteresis } from './hysteresis.js';
import { withHeroChange, withTier } from './state.js';

/**
 * A minimal composed damping chain — the exact order 04-06's `tick` orchestrator will wire:
 *   hysteresis → dwell → budget → focus-lock gate.
 * It threads a single immutable EngineState through the whole churn-storm and records the committed
 * tier changes. This proves there is NO hidden module state: replaying twice from
 * EMPTY_ENGINE_STATE yields a deep-equal final state and an identical commit log.
 */
interface Commit {
  readonly tick: number;
  readonly widgetId: string;
  readonly tier: SizeTier;
}

const runDampingChain = (
  ticks: number,
): { readonly state: EngineState; readonly commits: readonly Commit[] } => {
  const storm = buildChurnStorm(CHURN_STORM_SEED, ticks);
  let state = EMPTY_ENGINE_STATE;
  const commits: Commit[] = [];
  const dwellNeeded = requiredDwell({ sensoryStill: false, essentialOnly: false });
  const focusLocked = isFocusLocked({
    pointerWithin: false,
    focusWithin: false,
    scrollAgeMs: 10_000,
    foregroundAgeMs: 10_000,
    widgetExpanded: false,
    inputFocused: false,
  });

  for (let t = 0; t < storm.length; t += 1) {
    const snapshot = storm[t];
    if (snapshot === undefined) {
      continue;
    }
    // 60 s ticks on a realistic wall-clock base (never literally 0, the cold-start hero sentinel).
    const now = 1_700_000_000_000 + t * 60_000;
    const scored = scoreBoard(snapshot, V1_GLOBAL_WEIGHTS, now);
    for (const w of scored) {
      const current = state.tierByWidget.get(w.widgetId);
      // 1. hysteresis — resolve the sticky tier.
      const proposed = resolveTierWithHysteresis(w.score, current, TIER_SPECS);
      if (proposed === current) {
        // No change: still run dwell so its counter resets (no hidden carry).
        const d = applyDwell(state, w.widgetId, proposed, current, false, dwellNeeded);
        state = d.state;
        continue;
      }
      // 2. dwell — must hold N consecutive ticks (never a T0 in this fixture).
      const d = applyDwell(state, w.widgetId, proposed, current, false, dwellNeeded);
      state = d.state;
      if (!d.commit) {
        continue;
      }
      // 3. budget — ≤3/hr, ≤1 hero/15min.
      const isHeroChange = proposed === 'hero' || current === 'hero';
      const b = applyMoveBudget(state, now, isHeroChange, false);
      state = b.state;
      if (!b.allowed) {
        continue; // DEFER — pending reflow handled by the orchestrator, not dropped.
      }
      // 4. focus-lock gate — no commit while attention is on the board.
      if (focusLocked) {
        state = { ...state, pendingReflow: true };
        continue;
      }
      // Commit the tier change.
      state = withTier(state, w.widgetId, proposed);
      if (isHeroChange) {
        state = withHeroChange(state, now);
      }
      commits.push({ tick: t, widgetId: w.widgetId, tier: proposed });
    }
  }
  return { state, commits };
};

describe('damping determinism — ENG-06 precondition (no hidden state)', () => {
  it('replaying the churn storm through the composed chain twice is byte-identical', () => {
    const a = runDampingChain(50);
    const b = runDampingChain(50);
    expect(a.state).toEqual(b.state);
    expect(a.commits).toEqual(b.commits);
  });

  it('the move budget never lets more than 3 commits land in any trailing hour', () => {
    const { commits } = runDampingChain(50);
    // For every commit, count commits in the trailing 1-hour window (60-min ticks → 60 ticks/hr).
    for (const c of commits) {
      const windowStart = c.tick - 59; // inclusive 60-tick (1 hr) window
      const inWindow = commits.filter((x) => x.tick >= windowStart && x.tick <= c.tick);
      expect(inWindow.length).toBeLessThanOrEqual(3);
    }
  });

  it('starts from EMPTY_ENGINE_STATE and never mutates it', () => {
    runDampingChain(50);
    expect(EMPTY_ENGINE_STATE.tierByWidget.size).toBe(0);
    expect(EMPTY_ENGINE_STATE.moveTimestamps).toHaveLength(0);
    expect(EMPTY_ENGINE_STATE.lastHeroChangeAt).toBe(0);
  });
});
