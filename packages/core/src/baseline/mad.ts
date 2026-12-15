/**
 * Robust-statistics primitives for the Deviation term (ENGINE.md §Components, PRD §7.2).
 *
 * `z = (x − median) / (1.4826 · MAD)` against the baseline for the matching cycle segment. Robust
 * because personal data is heavy-tailed — a single outlier must not move the reference. All four
 * functions are pure, zero-dep, and immutable (they copy before sorting), which is what lets a
 * drop-and-rebuild of the derived tables be byte-identical (SIG-01).
 */

/** The MAD→σ consistency constant for a normal distribution. */
const MAD_SCALE = 1.4826;

/** Median of a set. Immutable (copies before sorting); returns 0 for an empty set. */
export const median = (xs: readonly number[]): number => {
  if (xs.length === 0) {
    return 0;
  }
  const s = [...xs].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? (s[mid] as number) : ((s[mid - 1] as number) + (s[mid] as number)) / 2;
};

/** Median absolute deviation from a given median. */
export const mad = (xs: readonly number[], med: number): number =>
  median(xs.map((x) => Math.abs(x - med)));

/**
 * Robust z-score. Returns 0 when `madv === 0` (a constant segment has no spread, so nothing is
 * anomalous) — the guard that prevents a divide-by-zero from producing Infinity/NaN.
 */
export const robustZ = (x: number, med: number, madv: number): number =>
  madv === 0 ? 0 : (x - med) / (MAD_SCALE * madv);

/**
 * Linear-interpolation quantile (the "type 7" definition, matching NumPy/R default). `p` in [0, 1];
 * p=0 → min, p=1 → max, p=0.5 → median. Immutable; returns 0 for an empty set.
 */
export const quantile = (xs: readonly number[], p: number): number => {
  if (xs.length === 0) {
    return 0;
  }
  const s = [...xs].sort((a, b) => a - b);
  if (s.length === 1) {
    return s[0] as number;
  }
  const pos = (s.length - 1) * p;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  const frac = pos - lo;
  return (s[lo] as number) * (1 - frac) + (s[hi] as number) * frac;
};
