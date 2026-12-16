/**
 * The token-name vocabulary the builders draw from (DESIGN_SYSTEM.md §Color, §Token implementation).
 *
 * Every color on a FormTree is a `--wh-*` token NAME string — never a raw hex (the renderer resolves
 * it to a CSS custom-property reference). These constants are the single place the builders name a
 * token, so the §Color rules are honored structurally:
 *   - text (values/labels/legends/axis) uses INK tokens only — never a data-color (rule 2),
 *   - the sequential ramp is one hue light→dark (rule "Sequential"),
 *   - categorical slots are `--wh-cat-1..8`, assigned to the entity in fixed order (rule "Categorical"),
 *   - status tokens are reserved and always ship with an icon + label (rule "Status").
 *
 * The names are plain bare token-name strings, never wrapped in a CSS custom-property reference, so
 * the palette validator's token-reference scan — which only inspects CSS custom-property references
 * — never sees them, and the raw-color scan (hex/rgb/hsl/oklch in non-test .ts) finds nothing here.
 */

import type { TokenColor } from '../tree/node.js';

/** Ink tokens — the ONLY tokens text nodes may wear (DESIGN_SYSTEM §Color rule 2). */
export const INK = {
  primary: '--wh-ink-primary',
  secondary: '--wh-ink-secondary',
  muted: '--wh-ink-muted',
} as const satisfies Record<string, TokenColor>;

/** Chrome tokens — gridlines/baselines/axes (recessive, one step off surface). */
export const CHROME = {
  baseline: '--wh-chrome-baseline',
  gridline: '--wh-chrome-gridline',
} as const satisfies Record<string, TokenColor>;

/** Surface tokens — the plate a widget sits on; also the 2 px separation gap/ring color. */
export const SURFACE = {
  chart: '--wh-surface-chart',
  page: '--wh-surface-page',
} as const satisfies Record<string, TokenColor>;

/** The accent token (categorical slot 1's theme-driven override; the one emphasis hue). */
export const ACCENT: TokenColor = '--wh-accent';

/**
 * The sequential blue ramp, 100 (lightest) → 700 (darkest). One hue, light→dark (rule "Sequential").
 * The arc meter's FILL steps along this ramp by severity and its unfilled TRACK is a LIGHTER step of
 * the SAME ramp — never a gray/chrome/ink token (the product's named invariant).
 */
export const SEQ_BLUE = [
  '--wh-seq-blue-100',
  '--wh-seq-blue-200',
  '--wh-seq-blue-300',
  '--wh-seq-blue-400',
  '--wh-seq-blue-500',
  '--wh-seq-blue-600',
  '--wh-seq-blue-700',
] as const satisfies readonly TokenColor[];

/** The eight categorical slots, in fixed colorblind-safe order (DESIGN_SYSTEM §Categorical slots). */
export const CAT = [
  '--wh-cat-1',
  '--wh-cat-2',
  '--wh-cat-3',
  '--wh-cat-4',
  '--wh-cat-5',
  '--wh-cat-6',
  '--wh-cat-7',
  '--wh-cat-8',
] as const satisfies readonly TokenColor[];

/** Reserved status tokens — never reused as "series N"; always shipped with an icon + text label. */
export const STATUS = {
  good: '--wh-status-good',
  warning: '--wh-status-warning',
  serious: '--wh-status-serious',
  critical: '--wh-status-critical',
} as const satisfies Record<string, TokenColor>;

/** A status severity key (the four reserved states). */
export type StatusTone = keyof typeof STATUS;

/** The glyph that MUST accompany a status color so state never rides on hue alone (§Color rule). */
export const STATUS_ICON = {
  good: '●',
  warning: '▲',
  serious: '◆',
  critical: '✕',
} as const satisfies Record<StatusTone, string>;

/**
 * Pick a sequential-ramp step for a 0..1 fraction (severity → darker step). Clamped to the ramp.
 * Used by the arc meter and the heat grid: magnitude → one hue, light→dark.
 */
export const seqStep = (fraction: number): TokenColor => {
  const clamped = Math.max(0, Math.min(1, fraction));
  const lastIndex = SEQ_BLUE.length - 1;
  const index = Math.min(lastIndex, Math.round(clamped * lastIndex));
  // index is clamped into [0, lastIndex]; the step is always defined.
  return SEQ_BLUE[index] as TokenColor;
};

/**
 * The unfilled-track step for a given FILL step index: a LIGHTER step of the SAME ramp.
 * Never a gray/chrome/ink token — this is the arc meter's named invariant (CONTEXT.md §Specific
 * Ideas). The track is pinned two steps lighter than the fill, floored at the lightest ramp step.
 */
export const seqTrackFor = (fillToken: TokenColor): TokenColor => {
  const fillIndex = SEQ_BLUE.indexOf(fillToken as (typeof SEQ_BLUE)[number]);
  const trackIndex = fillIndex < 0 ? 0 : Math.max(0, fillIndex - 2);
  return SEQ_BLUE[trackIndex] as TokenColor;
};

/**
 * The arc-meter FILL step for a 0..1 fraction, floored at ramp index 1 (WR-04). `seqStep` returns
 * index 0 or 1 at low fractions; `seqTrackFor` floors the track at `fillIndex - 2` → 0, so a fill of
 * index 0 or 1 would collide with the track (track === fill). Flooring the arc-meter fill at index 1
 * guarantees `seqTrackFor` always has a strictly-lighter step below it (track = max(0, fill-2) < fill
 * for fill ≥ 1). Only the arc meter uses this; the heat grid and bullet bands keep raw `seqStep`.
 */
export const seqFillForArc = (fraction: number): TokenColor => {
  const base = seqStep(fraction);
  const idx = SEQ_BLUE.indexOf(base as (typeof SEQ_BLUE)[number]);
  const floored = Math.max(1, idx < 0 ? 1 : idx);
  return SEQ_BLUE[floored] as TokenColor;
};
