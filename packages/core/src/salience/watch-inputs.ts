/**
 * Watch → WidgetScoringInput adapter (D-28 / 05-RESEARCH Pattern 1). Pure, zero-dep, immutable.
 *
 * A Watch becomes an engine widget through this one function: hourly `feed.story` bucket counts
 * (epoch hour = floor(observedAt / 3_600_000)) plus a small context turn into the seven already-
 * normalized salience components the scorer weights. Everything stays in core so a replay over the
 * same signal log is byte-identical (ENG-06); `now` is a parameter, never an ambient clock.
 *
 * Deviation compares the trailing W-hour story volume against the same W-hour window-of-day on each
 * of the previous H days, using core's robust median/MAD. The Time-Horizon Lens (TUNE-03) picks W and
 * H, so it is a real change of comparison, not a relabelled half-life slider. History days with no
 * observed hour inside the span are genuine zero-story windows; the span itself ends at the oldest
 * day-window that holds any data, so a new desk is not judged against days that predate it.
 *
 * The window sizes, the 28-day span, the MAD floor and A = 0.4 are [ASSUMED] tuning choices pending
 * the Phase 6 replay gate (QUAL-02); they are named constants so that gate can tune them.
 */

import { mad, median, robustZ } from '../baseline/mad.js';
import type { HorizonLens } from '../tuning/types.js';
import { clamp01, deviationFromZ } from './components.js';
import type { WidgetScoringInput } from './types.js';

export type WatchInputKind = 'desk' | 'weather-day' | 'sample';

export interface WatchInputContext {
  readonly widgetId: string;
  readonly kind: WatchInputKind;
  /** Epoch hour → story count, bucketed on observedAt (SIG-03 late-arrival correct). */
  readonly hourlyCounts: ReadonlyMap<number, number>;
  readonly lastNewIngestedAt: number | null;
  readonly hasDeepLink: boolean;
  readonly actionable: boolean;
  /** Precomputed Horizon in [0,1] (weather/holiday proximity); 0 for news desks. */
  readonly horizon: number;
  /** `updateAffinity` value in [0,1]; 0.5 is neutral. */
  readonly affinity: number;
  readonly pinned: boolean;
  readonly muted: boolean;
  readonly shelved: boolean;
  readonly snoozedUntil?: number;
  readonly templateRank?: number;
  /** A closed Source Faucet: the desk's volume is ignored entirely (R3 default). */
  readonly faucetClosed: boolean;
}

export interface WatchScoringParams {
  readonly now: number;
  readonly tickIntervalMs: number;
  readonly halfLifeHours: number;
  readonly horizonLens: HorizonLens;
}

/** The Time-Horizon Lens → comparison window (hours) and history span (days). [ASSUMED] */
export const HORIZON_WINDOWS: Readonly<
  Record<HorizonLens, { readonly windowHours: number; readonly historyDays: number }>
> = {
  intraday: { windowHours: 3, historyDays: 7 },
  baseline_30d: { windowHours: 3, historyDays: 28 },
  long_horizon: { windowHours: 24, historyDays: 90 },
};

/**
 * MAD floor of one story in σ units. `robustZ` returns 0 when MAD = 0, so without a floor a desk
 * whose history is perfectly flat (or all zero) could never register a spike. [ASSUMED]
 */
export const STORY_MAD_FLOOR = 1 / 1.4826;
/** ENGINE.md Stage 3: a deep link alone is worth Actionability 0.4. [ASSUMED for Watches] */
export const DEEP_LINK_ACTIONABILITY = 0.4;
/** ENG-02 provisional rule: fewer than 7 days of history never deviates. */
export const PROVISIONAL_MIN_DAYS = 7;

export interface WatchEvidence {
  /** Trailing volume over the usual volume, 1 decimal; null while provisional or not counted. */
  readonly usualRatio: number | null;
  readonly hoursSinceNew: number | null;
  /** Distinct history days with any data in the comparison window. */
  readonly historyDays: number;
}

const HOUR_MS = 3_600_000;
const HOURS_PER_DAY = 24;
/** Novelty decays to zero over this many ticks ("1 on new state, decaying over 3 ticks"). */
const NOVELTY_TICKS = 3;
/** Volatility saturates at this multiple of the typical day-over-day change. */
const VOLATILITY_SCALE = 3;

interface WindowStats {
  readonly x: number;
  readonly xPrev: number;
  readonly history: readonly number[];
  readonly nDays: number;
  readonly med: number;
  readonly z: number;
  readonly provisional: boolean;
}

/** Sum and presence of the W hours ending at `endHour` (inclusive), walked in fixed order. */
const windowSum = (
  counts: ReadonlyMap<number, number>,
  endHour: number,
  windowHours: number,
): { readonly sum: number; readonly present: boolean } => {
  let sum = 0;
  let present = false;
  for (let i = 0; i < windowHours; i += 1) {
    const c = counts.get(endHour - i);
    if (c !== undefined) {
      sum += c;
      present = true;
    }
  }
  return { sum, present };
};

/**
 * The shared volume statistics. Loops are bounded by historyDays ≤ 90 × windowHours ≤ 24 map
 * lookups per Watch (T-05-06-02), independent of how many hours the caller's map holds.
 */
const windowStats = (ctx: WatchInputContext, params: WatchScoringParams): WindowStats => {
  const { windowHours, historyDays } = HORIZON_WINDOWS[params.horizonLens];
  const nowHour = Math.floor(params.now / HOUR_MS);
  const x = windowSum(ctx.hourlyCounts, nowHour, windowHours).sum;
  const xPrev = windowSum(ctx.hourlyCounts, nowHour - windowHours, windowHours).sum;

  const byDay: number[] = [];
  let nDays = 0;
  let span = 0;
  for (let d = 1; d <= historyDays; d += 1) {
    const w = windowSum(ctx.hourlyCounts, nowHour - d * HOURS_PER_DAY, windowHours);
    byDay.push(w.sum);
    if (w.present) {
      nDays += 1;
      span = d;
    }
  }
  const history = byDay.slice(0, span);
  const med = median(history);
  const m = Math.max(mad(history, med), STORY_MAD_FLOOR);
  return {
    x,
    xPrev,
    history,
    nDays,
    med,
    z: robustZ(x, med, m),
    provisional: nDays < PROVISIONAL_MIN_DAYS,
  };
};

/** Volatility: the window-over-window jump against the typical day-over-day change. */
const volatility = (stats: WindowStats): number => {
  const deltas: number[] = [];
  for (let i = 0; i + 1 < stats.history.length; i += 1) {
    deltas.push(Math.abs((stats.history[i] as number) - (stats.history[i + 1] as number)));
  }
  const scale = Math.max(1, VOLATILITY_SCALE * median(deltas));
  return clamp01(Math.abs(stats.x - stats.xPrev) / scale);
};

const hoursSince = (lastNewIngestedAt: number, now: number): number =>
  Math.max(0, (now - lastNewIngestedAt) / HOUR_MS);

/** Whether the Watch's story volume participates at all (samples and closed faucets do not). */
const countsVolume = (ctx: WatchInputContext): boolean =>
  ctx.kind !== 'sample' && !ctx.faucetClosed;

const roundTo1 = (v: number): number => Math.round(v * 10) / 10;

/** Turn one Watch's context into the scorer's per-widget input (D-28). Pure and deterministic. */
export const watchScoringInput = (
  ctx: WatchInputContext,
  params: WatchScoringParams,
): WidgetScoringInput => {
  const stats = windowStats(ctx, params);
  const volume = countsVolume(ctx);
  const deviates = volume && !stats.provisional;
  const last = ctx.lastNewIngestedAt;

  const novelty =
    last === null || ctx.faucetClosed
      ? 0
      : clamp01(1 - (params.now - last) / (NOVELTY_TICKS * params.tickIntervalMs));
  const quietude = last === null ? 1 : clamp01(hoursSince(last, params.now) / params.halfLifeHours);
  const actionable =
    (ctx.kind === 'desk' && ctx.hasDeepLink) || (ctx.kind === 'weather-day' && ctx.actionable);

  return {
    widgetId: ctx.widgetId,
    components: {
      D: deviates ? deviationFromZ(stats.z) : 0,
      H: clamp01(ctx.horizon),
      A: actionable ? DEEP_LINK_ACTIONABILITY : 0,
      V: volume ? volatility(stats) : 0,
      F: clamp01(ctx.affinity),
      N: novelty,
      Q: quietude,
    },
    pinned: ctx.pinned,
    muted: ctx.muted || ctx.shelved,
    deviationSigma: deviates ? stats.z : 0,
    ...(ctx.snoozedUntil !== undefined ? { snoozedUntil: ctx.snoozedUntil } : {}),
    ...(ctx.templateRank !== undefined ? { templateRank: ctx.templateRank } : {}),
  };
};

/** The plain-language evidence the Why overlay and card captions quote ("3.2× the usual"). */
export const watchEvidence = (
  ctx: WatchInputContext,
  params: WatchScoringParams,
): WatchEvidence => {
  const stats = windowStats(ctx, params);
  const last = ctx.lastNewIngestedAt;
  return {
    usualRatio:
      countsVolume(ctx) && !stats.provisional ? roundTo1(stats.x / Math.max(stats.med, 1)) : null,
    hoursSinceNew: last === null ? null : roundTo1(hoursSince(last, params.now)),
    historyDays: stats.nDays,
  };
};
