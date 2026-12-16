/**
 * Deterministic 60-widget board fixture, shared by the damping (04-04), calibrator (04-05), and
 * replay/benchmark (04-06) tests. ALL entropy flows through `seededRng(seed)`; there is NO
 * `Math.random` and NO `Date.now` here (the GritQL no-ambient-clock plugin and the plan's acceptance
 * greps enforce this). Given a fixed seed the output is byte-stable, which is the foundation the
 * downstream golden/replay determinism proofs stand on (ENG-06).
 *
 * The board carries a realistic override mix so damping/layout tests exercise every branch:
 *   - 2 pinned widgets (w00, w30) — one with an explicit pinnedTier
 *   - 3 muted widgets (w05, w25, w45)
 *   - 1 snoozed widget (w10) whose `snoozedUntil` is anchored to the canonical TEST_EPOCH (the same
 *     `now` every engine test injects), NOT the seed — so the snooze is ACTIVE during tests and the
 *     ENG-07 snooze-to-zero override actually fires (an epoch anchored to `seed` lands in 1970 and is
 *     permanently expired, which would silently mask the override).
 *   - 2 anomalies (w15, w35) with deviationSigma above OVERRIDES.ANOMALY_SIGMA (2.5)
 *   - 1 alert-tier widget (w20) at alertTier 'T1'
 */

import type { SizeTier, WidgetScoringInput } from '../salience/types.js';
import { seededRng } from '../time/clock.js';

/** Exactly how many widgets the board holds. The golden/benchmark tests assert on this count. */
export const BOARD_60_SIZE = 60;

/** The fixed default seed so the benchmark and golden tests agree on one canonical board. */
export const BOARD_60_SEED = 0x5a1e;

/**
 * The canonical injected epoch-ms every engine test (replay, tick, bench) uses as `now`. The snooze
 * is anchored to this so `now < snoozedUntil` holds and the ENG-07 snooze override is ACTIVE — the
 * snooze MUST be anchored to the test's `now`, never to the board seed (a seed-anchored epoch lands
 * near 1970 and is permanently expired).
 */
const TEST_EPOCH = 1_700_000_000_000;

/** Widget ids that carry each override, kept as sets so the builder is a pure lookup. */
const PINNED_IDS = new Set(['w00', 'w30']);
const PINNED_TIER_IDS: ReadonlyMap<string, SizeTier> = new Map([['w00', 'hero']]);
const MUTED_IDS = new Set(['w05', 'w25', 'w45']);
const SNOOZED_IDS = new Set(['w10']);
const ANOMALY_IDS = new Set(['w15', 'w35']);
const ALERT_IDS: ReadonlyMap<string, 'T0' | 'T1' | 'T2' | 'T3'> = new Map([['w20', 'T1']]);

/** Zero-padded id `w00`..`w59` so string sort order equals numeric order. */
const widgetId = (i: number): string => `w${i.toString().padStart(2, '0')}`;

/**
 * Build a deterministic 60-widget board from `seed`. Each widget's seven components are drawn from
 * the Rng in a FIXED order (D,H,A,V,F,N,Q) so the draw sequence — and therefore the whole board — is
 * reproducible. `deviationSigma` is drawn too (and forced above the anomaly threshold for the two
 * anomaly widgets). Optional fields (`snoozedUntil`, `pinnedTier`, `alertTier`) are attached by
 * conditional spread so they stay present-or-absent under exactOptionalPropertyTypes.
 */
export const buildBoard60 = (seed: number): readonly WidgetScoringInput[] => {
  const rng = seededRng(seed);
  const board: WidgetScoringInput[] = Array.from({ length: BOARD_60_SIZE }, (_unused, i) => {
    const id = widgetId(i);
    // Fixed draw order — do not reorder; the byte-stability of the fixture depends on it.
    const components = {
      D: rng.next(),
      H: rng.next(),
      A: rng.next(),
      V: rng.next(),
      F: rng.next(),
      N: rng.next(),
      Q: rng.next(),
    } as const;
    // One more draw per widget for the base sigma, so the draw count per widget is constant (8).
    const sigmaDraw = rng.next();
    const isAnomaly = ANOMALY_IDS.has(id);
    // Anomalies sit above ANOMALY_SIGMA (2.5); the rest stay in a calm [0, 2.5) band.
    const deviationSigma = isAnomaly ? 3 + sigmaDraw : sigmaDraw * 2.5;

    const snoozedUntil = SNOOZED_IDS.has(id) ? TEST_EPOCH + 3_600_000 : undefined;
    const pinnedTier = PINNED_TIER_IDS.get(id);
    const alertTier = ALERT_IDS.get(id);

    return {
      widgetId: id,
      components,
      pinned: PINNED_IDS.has(id),
      muted: MUTED_IDS.has(id),
      deviationSigma,
      ...(snoozedUntil !== undefined ? { snoozedUntil } : {}),
      ...(pinnedTier !== undefined ? { pinnedTier } : {}),
      ...(alertTier !== undefined ? { alertTier } : {}),
    };
  });
  return board;
};
