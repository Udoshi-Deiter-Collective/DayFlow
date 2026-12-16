import { describe, expect, it } from 'vitest';
import type { CrossDomainRecipe } from '../tuning/types.js';
import { evaluateRecipes, MAX_RECIPE_BOOST, type RecipeContext } from './recipes.js';

/**
 * A neutral context in which nothing fires; individual tests enable exactly the signal they need.
 * All maps are empty and the focus window is inactive — a recipe must assert its own trigger.
 */
const emptyContext = (overrides: Partial<RecipeContext> = {}): RecipeContext => ({
  now: 1_700_000_000_000,
  precipProbByWindow: new Map(),
  outdoorEventsInWindow: new Map(),
  sigmaByStream: new Map(),
  focusWindowActive: false,
  ...overrides,
});

/** Convenience builder keeping the recipe shape terse across tests. */
const recipe = (over: Partial<CrossDomainRecipe>): CrossDomainRecipe => ({
  id: 'r-default',
  name: 'Default recipe',
  enabled: true,
  condition: { kind: 'focus_window_active' },
  action: { kind: 'shelve_source_group', sourceIds: [] },
  requiresConfirmation: false,
  ...over,
});

describe('evaluateRecipes — weather_calendar_overlap', () => {
  const weatherRecipe = (over: Partial<CrossDomainRecipe> = {}): CrossDomainRecipe =>
    recipe({
      id: 'r-weather',
      name: 'Rain before your outdoor plan',
      condition: { kind: 'weather_calendar_overlap', precipProbMin: 0.5, windowHours: 6 },
      action: {
        kind: 'promote_synthesis_card',
        targetStreamKeys: ['weather.code', 'calendar.events'],
        priorityBoost: 0.12,
      },
      requiresConfirmation: true,
      ...over,
    });

  it('fires only when precip prob >= threshold AND an outdoor event falls in the window', () => {
    const ctx = emptyContext({
      precipProbByWindow: new Map([['6', 0.7]]),
      outdoorEventsInWindow: new Map([['6', 1]]),
    });
    const fired = evaluateRecipes([weatherRecipe()], ctx);
    expect(fired).toHaveLength(1);
    expect(fired[0]?.recipeId).toBe('r-weather');
    expect(fired[0]?.name).toBe('Rain before your outdoor plan');
    expect(fired[0]?.boost).toBeCloseTo(0.12, 10);
  });

  it('does not fire when precip is below the threshold even with an outdoor event', () => {
    const ctx = emptyContext({
      precipProbByWindow: new Map([['6', 0.3]]),
      outdoorEventsInWindow: new Map([['6', 1]]),
    });
    expect(evaluateRecipes([weatherRecipe()], ctx)).toHaveLength(0);
  });

  it('does not fire when there is no outdoor event in the window even if precip is high', () => {
    const ctx = emptyContext({
      precipProbByWindow: new Map([['6', 0.9]]),
      outdoorEventsInWindow: new Map([['6', 0]]),
    });
    expect(evaluateRecipes([weatherRecipe()], ctx)).toHaveLength(0);
  });
});

describe('evaluateRecipes — metric_anomaly_cross_link', () => {
  const anomalyRecipe = (over: Partial<CrossDomainRecipe> = {}): CrossDomainRecipe =>
    recipe({
      id: 'r-anomaly',
      name: 'Your spending spiked',
      condition: {
        kind: 'metric_anomaly_cross_link',
        streamKey: 'finance.spend',
        minSigma: 2.5,
        promoteTag: 'budget',
      },
      action: {
        kind: 'promote_synthesis_card',
        targetStreamKeys: ['finance.spend'],
        priorityBoost: 0.1,
      },
      requiresConfirmation: false,
      ...over,
    });

  it('fires when the stream sigma meets the minimum', () => {
    const ctx = emptyContext({ sigmaByStream: new Map([['finance.spend', 3.1]]) });
    const fired = evaluateRecipes([anomalyRecipe()], ctx);
    expect(fired).toHaveLength(1);
    expect(fired[0]?.recipeId).toBe('r-anomaly');
  });

  it('does not fire when the stream sigma is below the minimum', () => {
    const ctx = emptyContext({ sigmaByStream: new Map([['finance.spend', 1.2]]) });
    expect(evaluateRecipes([anomalyRecipe()], ctx)).toHaveLength(0);
  });

  it('does not fire when the stream is absent from the context', () => {
    const ctx = emptyContext();
    expect(evaluateRecipes([anomalyRecipe()], ctx)).toHaveLength(0);
  });
});

describe('evaluateRecipes — focus_window_active', () => {
  const focusRecipe = (over: Partial<CrossDomainRecipe> = {}): CrossDomainRecipe =>
    recipe({
      id: 'r-focus',
      name: 'Calm the board while you focus',
      condition: { kind: 'focus_window_active' },
      action: {
        kind: 'apply_tuning_overlay',
        overlay: { interruptPreset: 'emergencies_only' },
      },
      requiresConfirmation: true,
      ...over,
    });

  it('fires when the focus window is active', () => {
    const fired = evaluateRecipes([focusRecipe()], emptyContext({ focusWindowActive: true }));
    expect(fired).toHaveLength(1);
    expect(fired[0]?.recipeId).toBe('r-focus');
  });

  it('does not fire when the focus window is inactive', () => {
    expect(
      evaluateRecipes([focusRecipe()], emptyContext({ focusWindowActive: false })),
    ).toHaveLength(0);
  });
});

describe('evaluateRecipes — bound (D-09): every boost is clamped to <= 0.15', () => {
  it('clamps a promote_synthesis_card boost declared at 0.5 down to MAX_RECIPE_BOOST', () => {
    const greedy = recipe({
      id: 'r-greedy',
      name: 'Greedy recipe',
      condition: { kind: 'focus_window_active' },
      action: {
        kind: 'promote_synthesis_card',
        targetStreamKeys: ['x'],
        priorityBoost: 0.5,
      },
    });
    const fired = evaluateRecipes([greedy], emptyContext({ focusWindowActive: true }));
    expect(fired[0]?.boost).toBe(MAX_RECIPE_BOOST);
    expect(fired[0]?.boost).toBe(0.15);
  });

  it('passes a boost already inside the band through unchanged', () => {
    const modest = recipe({
      id: 'r-modest',
      condition: { kind: 'focus_window_active' },
      action: { kind: 'promote_synthesis_card', targetStreamKeys: ['x'], priorityBoost: 0.09 },
    });
    const fired = evaluateRecipes([modest], emptyContext({ focusWindowActive: true }));
    expect(fired[0]?.boost).toBeCloseTo(0.09, 10);
  });

  it('reports a zero boost for non-promotion actions (no priorityBoost to apply)', () => {
    const overlay = recipe({
      id: 'r-overlay',
      condition: { kind: 'focus_window_active' },
      action: { kind: 'apply_tuning_overlay', overlay: { density: 'compact' } },
    });
    const fired = evaluateRecipes([overlay], emptyContext({ focusWindowActive: true }));
    expect(fired[0]?.boost).toBe(0);
  });

  it('floors a NEGATIVE declared boost to 0 (clampBoost lower bound)', () => {
    const negative = recipe({
      id: 'r-negative',
      condition: { kind: 'focus_window_active' },
      action: { kind: 'promote_synthesis_card', targetStreamKeys: ['x'], priorityBoost: -0.5 },
    });
    const fired = evaluateRecipes([negative], emptyContext({ focusWindowActive: true }));
    expect(fired[0]?.boost).toBe(0);
  });
});

describe('evaluateRecipes — weather_calendar_overlap missing-window defaults', () => {
  const weatherRecipe = (over: Partial<CrossDomainRecipe> = {}): CrossDomainRecipe => ({
    id: 'r-weather',
    name: 'Rain before your outdoor plan',
    enabled: true,
    condition: { kind: 'weather_calendar_overlap', precipProbMin: 0.5, windowHours: 6 },
    action: { kind: 'shelve_source_group', sourceIds: [] },
    requiresConfirmation: false,
    ...over,
  });

  it('does not fire when the precip window key is absent (precip defaults to 0 — the ?? 0 branch)', () => {
    // outdoorEvents present, precip map EMPTY → precip resolves via `?? 0` and fails the >= threshold.
    const ctx = emptyContext({ outdoorEventsInWindow: new Map([['6', 1]]) });
    expect(evaluateRecipes([weatherRecipe()], ctx)).toHaveLength(0);
  });

  it('does not fire when the outdoor-events window key is absent (events default to 0 — the ?? 0 branch)', () => {
    // precip present and over threshold, outdoorEvents map EMPTY → events resolve via `?? 0`, no event.
    const ctx = emptyContext({ precipProbByWindow: new Map([['6', 0.9]]) });
    expect(evaluateRecipes([weatherRecipe()], ctx)).toHaveLength(0);
  });
});

describe('evaluateRecipes — confirmation gate', () => {
  it('returns an external/calendar action as a confirmation-pending suggestion, never auto-applied', () => {
    const external = recipe({
      id: 'r-external',
      name: 'Open the calendar event',
      condition: { kind: 'focus_window_active' },
      action: {
        kind: 'promote_synthesis_card',
        targetStreamKeys: ['calendar.events'],
        priorityBoost: 0.1,
      },
      requiresConfirmation: true,
    });
    const fired = evaluateRecipes([external], emptyContext({ focusWindowActive: true }));
    expect(fired).toHaveLength(1);
    expect(fired[0]?.requiresConfirmation).toBe(true);
    // The evaluator is a pure projection — the returned object describes the pending action but
    // carries no side effect; applying it is the caller's confirmed decision.
    expect(fired[0]?.action).toEqual(external.action);
  });

  it('carries requiresConfirmation: false through for internal-only actions', () => {
    const internal = recipe({
      id: 'r-internal',
      condition: { kind: 'focus_window_active' },
      action: { kind: 'shelve_source_group', sourceIds: ['noisy'] },
      requiresConfirmation: false,
    });
    const fired = evaluateRecipes([internal], emptyContext({ focusWindowActive: true }));
    expect(fired[0]?.requiresConfirmation).toBe(false);
  });
});

describe('evaluateRecipes — determinism + naming + ordering', () => {
  it('yields deep-equal output for the same recipes + context evaluated twice', () => {
    const recipes: readonly CrossDomainRecipe[] = [
      recipe({ id: 'r-z', condition: { kind: 'focus_window_active' } }),
      recipe({ id: 'r-a', condition: { kind: 'focus_window_active' } }),
    ];
    const ctx = emptyContext({ focusWindowActive: true });
    expect(evaluateRecipes(recipes, ctx)).toEqual(evaluateRecipes(recipes, ctx));
  });

  it('returns fired recipes in a deterministic order (by recipeId ascending)', () => {
    const recipes: readonly CrossDomainRecipe[] = [
      recipe({ id: 'r-z', condition: { kind: 'focus_window_active' } }),
      recipe({ id: 'r-a', condition: { kind: 'focus_window_active' } }),
      recipe({ id: 'r-m', condition: { kind: 'focus_window_active' } }),
    ];
    const fired = evaluateRecipes(recipes, emptyContext({ focusWindowActive: true }));
    expect(fired.map((f) => f.recipeId)).toEqual(['r-a', 'r-m', 'r-z']);
  });

  it('carries a plain-language name on every fired recipe for the Why overlay', () => {
    const named = recipe({
      id: 'r-named',
      name: 'A sentence a human can read',
      condition: { kind: 'focus_window_active' },
    });
    const fired = evaluateRecipes([named], emptyContext({ focusWindowActive: true }));
    expect(fired[0]?.name).toBe('A sentence a human can read');
  });
});

describe('evaluateRecipes — disabled recipes', () => {
  it('never fires a disabled recipe even when its condition is met', () => {
    const disabled = recipe({
      id: 'r-disabled',
      enabled: false,
      condition: { kind: 'focus_window_active' },
    });
    expect(evaluateRecipes([disabled], emptyContext({ focusWindowActive: true }))).toHaveLength(0);
  });
});
