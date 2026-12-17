/**
 * Affinity learning (TUNE-02, plan §6.1 #1 / ENGINE.md "EWMA of dwell, taps, expansions, explicit
 * verdicts; 21-day half-life"). The F (Affinity) component the salience scorer reads in [0,1] is
 * learned from the user's own interaction stream by a 21-day-half-life exponential moving average:
 *
 *   - POSITIVE signals (plan §6.1 #1): viewport dwell > 1.2 s, widget expansion, deep-link follow,
 *     save (S key), hero 👍.
 *   - NEGATIVE signals: rapid dismiss (X), repeated snooze, hero 👎.
 *   - A dwell of ≤ 1.2 s is NEUTRAL (a glance, neither a signal of interest nor of rejection).
 *
 * Decay is a pure function of inter-event Δt: with a 21-day half-life, λ = ln(2)/(21 days) and a
 * stored affinity value decays by `exp(−λ·Δt)` toward 0 before each new signal nudges it, so a single
 * positive signal left untouched for exactly one half-life has its value halved (the EWMA "forgets"
 * at a 21-day rate). The output is clamped into [0,1] because that is the domain the scorer's F term
 * expects (salience/types.ts `WidgetScoringInput.components.F`). A widget with no learned history
 * reads as the neutral midpoint 0.5 (it neither helps nor hurts); positive signals push the value
 * toward the 1 ceiling, negative signals pull it toward the 0 floor.
 *
 * Determinism (ENG-06 / DF-014): `asOfMs` is an argument, every event carries its own `atMs`, there
 * is NO ambient clock and NO entropy. The fold is over events in the order supplied; the same ordered
 * sequence always yields a deep-equal map. Zero runtime deps (ADR-0001).
 */

/** The plan-normative half-life for the Affinity EWMA. */
export const AFFINITY_HALF_LIFE_DAYS = 21;

const DAY_MS = 86_400_000;

/** λ = ln(2) / half-life, expressed per millisecond, so `exp(−λ·Δt_ms)` is the decay factor. */
const LAMBDA_PER_MS = Math.LN2 / (AFFINITY_HALF_LIFE_DAYS * DAY_MS);

/** The affinity a widget with no learned history reads as — neither lifts nor lowers F. */
const NEUTRAL = 0.5;

/** The dwell threshold (ms) strictly above which a dwell counts as a positive signal (1.2 s). */
const DWELL_POSITIVE_MS = 1200;

/** Per-event learning rate — how far one signal pulls affinity toward its target (0 or 1). */
const STEP = 0.2;

export type InteractionKind =
  'dwell' | 'expand' | 'deeplink' | 'save' | 'hero_up' | 'dismiss' | 'snooze' | 'hero_down';

export interface InteractionEvent {
  readonly widgetId: string;
  readonly kind: InteractionKind;
  readonly atMs: number;
  /** Required for a `dwell` event — the viewport dwell in ms; a dwell > 1200 ms is positive. */
  readonly dwellMs?: number;
}

const POSITIVE_KINDS: ReadonlySet<InteractionKind> = new Set<InteractionKind>([
  'expand',
  'deeplink',
  'save',
  'hero_up',
]);

const NEGATIVE_KINDS: ReadonlySet<InteractionKind> = new Set<InteractionKind>([
  'dismiss',
  'snooze',
  'hero_down',
]);

/**
 * True when the event is a POSITIVE affinity signal. A `dwell` is positive only when its `dwellMs`
 * is strictly greater than 1200 ms (plan §6.1 #1); a shorter dwell is neutral, not positive. The
 * four explicit-positive kinds are always positive; the negatives are never positive.
 */
export const isPositive = (e: InteractionEvent): boolean => {
  if (e.kind === 'dwell') {
    return e.dwellMs !== undefined && e.dwellMs > DWELL_POSITIVE_MS;
  }
  return POSITIVE_KINDS.has(e.kind);
};

/** True when the event is a NEGATIVE affinity signal (rapid dismiss, repeated snooze, hero 👎). */
const isNegative = (e: InteractionEvent): boolean => NEGATIVE_KINDS.has(e.kind);

/** Clamp into the scorer's [0,1] F domain. */
const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);

/** Decay a stored affinity value toward 0 by one half-life-governed factor over `dtMs`. */
const decayToZero = (current: number, dtMs: number): number =>
  current * Math.exp(-LAMBDA_PER_MS * Math.max(0, dtMs));

/**
 * Fold the interaction events into an updated affinity map. For each widget:
 *
 *   1. START from its prior value (or the neutral 0.5 if none), tracked with the timestamp it was
 *      last touched so decay is measured from the correct point.
 *   2. DECAY toward 0 by `exp(−λ·Δt)` since the last touch before applying the new signal — a stored
 *      affinity left untouched for exactly one half-life (21 days) is halved.
 *   3. NUDGE toward the 1 ceiling (positive) or the 0 floor (negative) by `STEP`; a neutral event
 *      (short dwell) leaves the value where decay put it.
 *   4. After all events, DECAY every touched widget forward to `asOfMs` so the returned map reflects
 *      the state as of the caller's clock.
 *
 * A widget present only in `prior` (no event this round) is carried forward unchanged — this call
 * has no decay anchor for it, so inventing a Δt would be arbitrary; the caller supplies the anchor on
 * the next event. Pure: a function only of (prior, events, asOfMs). `asOfMs` is an argument.
 */
export const updateAffinity = (
  prior: ReadonlyMap<string, number>,
  events: readonly InteractionEvent[],
  asOfMs: number,
): ReadonlyMap<string, number> => {
  // Working value + the ms at which that value is "current", per widget.
  const value = new Map<string, number>(prior);
  const lastTouchMs = new Map<string, number>();

  for (const e of events) {
    const current = value.get(e.widgetId) ?? NEUTRAL;
    const last = lastTouchMs.get(e.widgetId) ?? e.atMs;
    const decayed = decayToZero(current, e.atMs - last);

    let next = decayed;
    if (isPositive(e)) {
      next = decayed + (1 - decayed) * STEP;
    } else if (isNegative(e)) {
      next = decayed * (1 - STEP);
    }
    // A neutral event (e.g. a short dwell) applies decay only; `next` stays `decayed`.

    value.set(e.widgetId, clamp01(next));
    lastTouchMs.set(e.widgetId, e.atMs);
  }

  // Relax every touched widget forward to the caller's as-of time.
  const result = new Map<string, number>();
  for (const [widgetId, current] of value) {
    const last = lastTouchMs.get(widgetId);
    if (last === undefined) {
      result.set(widgetId, clamp01(current));
      continue;
    }
    result.set(widgetId, clamp01(decayToZero(current, asOfMs - last)));
  }
  return result;
};
