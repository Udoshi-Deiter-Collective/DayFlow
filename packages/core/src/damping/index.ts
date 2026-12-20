// damping/ — ENGINE.md Stage-4 damping: the five mechanisms that turn jittery raw salience into a
// stable, non-nauseating board. All stateful counters live in the immutable EngineState threaded
// through pure functions (ENG-06 determinism, RESEARCH Pitfall 2). Composed call order for 04-06's
// `tick`: hysteresis → dwell → budget → focus-lock gate. Named exports only.

export {
  applyMoveBudget,
  HERO_CHANGE_WINDOW_MS,
  heroChangeAllowed,
  MOVE_BUDGET_PER_HOUR,
  MOVE_WINDOW_MS,
  STILL_MOVE_BUDGET_PER_HOUR,
} from './budget.js';
export { applyDwell, requiredDwell } from './dwell.js';
export type { FocusLockFlags } from './focus-lock.js';
export { FOREGROUND_LOCK_MS, isFocusLocked, SCROLL_LOCK_MS } from './focus-lock.js';
export { HYSTERESIS_DELTA, resolveTierWithHysteresis } from './hysteresis.js';
export { pushMove, withDwell, withHeroChange, withTier } from './state.js';
