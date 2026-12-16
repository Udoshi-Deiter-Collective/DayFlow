/**
 * The closed set of renderable forms (FORM-03 / ADR-0009).
 *
 * Exactly the nine forms from DESIGN_SYSTEM.md §"The nine forms" plus the hero figure. Pie, donut,
 * and dual-axis are NOT members — their absence from this union IS the enforcement: a widget cannot
 * name a form that does not exist, so the banned chart types are structurally unreachable rather
 * than merely discouraged. Do not add a placeholder for them; they simply do not exist here.
 */
export const FORM_IDS = [
  'stat-tile',
  'bullet',
  'arc-meter',
  'sparkline',
  'baseline-band',
  'horizon-strip',
  'flow',
  'heat-grid',
  'status-list',
  'hero',
] as const;

export type FormId = (typeof FORM_IDS)[number];
