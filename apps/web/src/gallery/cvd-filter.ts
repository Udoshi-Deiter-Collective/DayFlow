/**
 * cvd-filter.ts (D-11) — capture-time color-vision-deficiency simulation for the visual matrix.
 *
 * This module builds the 20-value `feColorMatrix` strings the Plan-04 visual spec injects into an
 * SVG filter at SCREENSHOT TIME ONLY. The filter is attached to the gallery root, a screenshot is
 * taken, then the filter is removed. Nothing here ships in the product bundle — it is imported only
 * by the e2e spec (apps/web/e2e/gallery-visual.spec.ts), never by any app/ runtime module. Zero
 * product-runtime cost is a hard requirement (D-11); a CVD transform in the running app would be a
 * defect.
 *
 * DERIVATION (RESEARCH A5 — do NOT hand-type a dichromat matrix): the repo already has one source
 * of color truth for CVD, the culori `filterDeficiency{Prot,Deuter,Trit}` wrappers used by the
 * palette validator (packages/tokens/src/validator/color.ts). culori implements the Brettel/Viénot
 * dichromat simulation. Rather than copy numbers out of a paper, we RECOVER the exact 3x3 transform
 * culori applies by running its filter over the three sRGB basis vectors — pure R (1,0,0), pure G
 * (0,1,0), pure B (0,0,1) — and reading the outputs. Each output column is one column of the
 * transform. This guarantees the capture filter is byte-for-byte the same model the numeric gate
 * uses; a unit test cross-checks a sampled color against culori's own output.
 *
 * COLOR SPACE (load-bearing): culori's dichromat filter is a linear map in GAMMA-ENCODED sRGB (it
 * operates directly on the 0..1 sRGB channel values, NOT on linear-light values — verified: the map
 * is additive in sRGB space and non-additive in linear-light space). An SVG filter primitive's
 * default `color-interpolation-filters` is `linearRGB`, which would linearize before applying the
 * matrix and diverge from culori. The injecting spec therefore MUST set
 * `color-interpolation-filters="sRGB"` on the filter so the feColorMatrix is applied in the same
 * gamma space culori used — otherwise the capture would not match the numeric gate.
 *
 * The map is offset-free (culori maps black to black), so the feColorMatrix translation column is
 * zero and the alpha row is the identity (0 0 0 1 0) — alpha is never touched by a CVD simulation.
 */

import type { Color } from 'culori';
import { filterDeficiencyDeuter, filterDeficiencyProt, filterDeficiencyTrit } from 'culori';

/** The three dichromacies the capture matrix simulates (identity/normal vision needs no filter). */
export const CVD_TYPES = ['protanopia', 'deuteranopia', 'tritanopia'] as const;

/** One of the three simulated color-vision deficiencies. */
export type CvdType = (typeof CVD_TYPES)[number];

/**
 * culori's filters are typed `<C extends Color>(c: C) => C`. Severity 1 is full dichromacy — the
 * conservative worst case, matching the palette validator's `filterDeficiency*(1)` calls.
 */
const CVD_FILTERS: Readonly<Record<CvdType, <C extends Color>(color: C) => C>> = {
  protanopia: filterDeficiencyProt(1),
  deuteranopia: filterDeficiencyDeuter(1),
  tritanopia: filterDeficiencyTrit(1),
};

/** The three sRGB basis colors. Each becomes one COLUMN of the recovered transform. */
const BASIS: readonly { readonly r: number; readonly g: number; readonly b: number }[] = [
  { r: 1, g: 0, b: 0 },
  { r: 0, g: 1, b: 0 },
  { r: 0, g: 0, b: 1 },
] as const;

/**
 * Recover the 3x3 sRGB transform culori applies for a dichromacy by sampling the basis vectors.
 * Returns rows `[[rr,rg,rb],[gr,gg,gb],[br,bg,bb]]` such that `out = M . in` in gamma sRGB.
 */
function recoverMatrix(type: CvdType): readonly (readonly [number, number, number])[] {
  const filter = CVD_FILTERS[type];
  // columns[j] = filter applied to basis vector j, read as [r,g,b].
  const columns = BASIS.map((basis) => {
    const simulated = filter({ mode: 'rgb', ...basis });
    return [simulated.r ?? 0, simulated.g ?? 0, simulated.b ?? 0] as const;
  });
  // Row i of the transform is the i-th component taken across the three columns.
  return [
    [columns[0]?.[0] ?? 0, columns[1]?.[0] ?? 0, columns[2]?.[0] ?? 0],
    [columns[0]?.[1] ?? 0, columns[1]?.[1] ?? 0, columns[2]?.[1] ?? 0],
    [columns[0]?.[2] ?? 0, columns[1]?.[2] ?? 0, columns[2]?.[2] ?? 0],
  ];
}

/**
 * The 20-value `feColorMatrix` `values` string for a dichromat simulation, derived from culori.
 *
 * Layout is the SVG `matrix` type: 4 rows of 5 (R, G, B, A, offset) applied as
 *   R' = m0 r + m1 g + m2 b + m3 a + m4
 *   ... (G', B') ...
 *   A' = a (identity — a CVD simulation never alters opacity).
 * Offsets are zero (the recovered map is offset-free, culori maps black to black).
 *
 * The caller MUST inject this on a filter carrying `color-interpolation-filters="sRGB"` so the
 * matrix is applied in the gamma space culori used (see the module header).
 */
export function cvdFilterMatrix(type: CvdType): string {
  const m = recoverMatrix(type);
  const row = (i: number): string => {
    const r = m[i] ?? ([0, 0, 0] as const);
    return `${r[0]} ${r[1]} ${r[2]} 0 0`;
  };
  return `${row(0)} ${row(1)} ${row(2)} 0 0 0 1 0`;
}
