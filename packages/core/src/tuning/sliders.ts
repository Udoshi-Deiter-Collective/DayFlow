/**
 * The three plain-language L1 sliders (D-06, plan §5.1) compiled to bounded salience offsets. L1
 * users never see raw weight names (`wD`/`wH`/`wQ`); each slider maps transparently and
 * deterministically onto the engine so a placement can always be explained (P4 — explainable before
 * clever). Every output is hard-bounded so the compiled offsets land inside the resolver's ±0.08 band.
 *
 * Pure, zero-dep (ADR-0001); no ambient clock or entropy (ENG-06).
 */

import { clampOffset } from './resolve.js';
import type { SalienceWeightOffsets } from './types.js';

/**
 * Surprises ↔ Deadlines (`s ∈ [-1, +1]`): negative favours anomalies/deviations, positive favours
 * upcoming deadlines. `ΔwD = -0.06·s`, `ΔwH = +0.06·s`, each clamped to the ±0.08 band.
 */
export const compileSurprisesDeadlines = (s: number): Pick<SalienceWeightOffsets, 'wD' | 'wH'> => ({
  wD: clampOffset(-0.06 * s),
  wH: clampOffset(0.06 * s),
});

/**
 * Breaking ↔ Evergreen (`h ∈ [24, 168]`, default 72): `h` replaces the Quietude decay denominator,
 * and `ΔwN = +0.04·(72-h)/48` is clamped to ±0.04 (breaking content nudges Novelty up, evergreen
 * down). Returns the chosen half-life alongside the Novelty offset.
 */
export const compileBreakingEvergreen = (h: number): { halfLifeHours: number; wN: number } => ({
  halfLifeHours: h,
  wN: Math.max(-0.04, Math.min(0.04, (0.04 * (72 - h)) / 48)),
});

/**
 * Quiet ↔ Complete (`q ∈ [-1, +1]`): more-positive `q` recedes widgets faster to the calm shelf.
 * `ΔwQ = -0.06·q` clamped to ±0.08; the display floor `0.16 - 0.04·q` is clamped to [0.12, 0.22].
 */
export const compileQuietComplete = (q: number): { wQ: number; displayFloor: number } => ({
  wQ: clampOffset(-0.06 * q),
  displayFloor: Math.max(0.12, Math.min(0.22, 0.16 - 0.04 * q)),
});
