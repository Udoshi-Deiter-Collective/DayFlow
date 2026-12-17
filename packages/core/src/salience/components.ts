/**
 * Salience component normalizers (ENGINE.md Stage 3 — Components table). Pure, zero-dep, immutable.
 *
 * The scorer multiplies each already-[0,1]-normalized component by its profile weight. Most of the
 * seven terms (Horizon, Actionability, Volatility, Affinity, Novelty, Quietude) are normalized by
 * their own upstream derivation; the two helpers here are the ones the scorer itself needs: a shared
 * `clamp01` used to bound the final score (and any component that could overshoot), and the Deviation
 * mapping from a robust-z magnitude to a [0,1] value.
 *
 * Determinism (DF-014 / ENG-06): both functions are pure — no ambient clock, no entropy, no mutation.
 */

/**
 * Clamp a number into the closed interval [0, 1]. The `Number.isNaN` guard is deliberate: a NaN that
 * slipped through an upstream derivation must collapse to 0 rather than poison the running sum
 * (ENGINE.md: a constant/undefined segment is never anomalous, so it contributes nothing).
 */
export const clamp01 = (x: number): number => (Number.isNaN(x) || x < 0 ? 0 : Math.min(x, 1));

/**
 * Deviation component `D = min(1, |z| / 3.5)` (ENGINE.md Stage 3). `z` is the robust-z magnitude from
 * `baseline/mad.ts#robustZ`, which already returns 0 when MAD === 0, so a constant segment maps to
 * D = 0 here with no divide-by-zero. The 3.5 saturation point is the normative cutoff: a ≥ 3.5σ
 * excursion is maximally deviant for ranking purposes.
 */
export const DEVIATION_SATURATION_SIGMA = 3.5;

/** Map a signed robust-z score to the Deviation component in [0,1]: `min(1, |z| / 3.5)`. */
export const deviationFromZ = (sigma: number): number =>
  clamp01(Math.abs(sigma) / DEVIATION_SATURATION_SIGMA);
