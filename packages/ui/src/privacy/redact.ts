/**
 * Structural redaction for the Privacy Curtain (TUNE-04, research Pattern 6).
 *
 * Contract: GEOMETRY SURVIVES, EVERY GLYPH IS MASKED.
 *
 *   - Every human-readable string in a form input (label, unit, comparator label/period, status-row
 *     label/value/action, horizon-event label, flow-class name) becomes `MASK`.
 *   - Numbers are KEPT, including those the builders print as text (value, actual, max, min,
 *     comparator value/envelope/band, class amount), because the same numbers drive bar lengths,
 *     arc sweeps, band positions and event spans. A masked card therefore keeps its exact shape.
 *   - The output carries `masked: true`; `FormView` (plan 05-25) must replace the content of every
 *     `<text>` node with `MASK` when it sees that flag, so no number is ever painted as a glyph.
 *   - Closed-enum discriminants (`form`, comparator `kind`, row `status`, band `tone`) are structure,
 *     not content, and are kept.
 *
 * Twins: caption, column headers and the state note are structure and are kept; every cell is masked
 * (its `numeric` alignment flag is kept so the masked table keeps its layout).
 *
 * Pure: inputs are never mutated (frozen inputs are fine), and redaction is idempotent.
 */

import type { AnyFormInput, ComparatorSpec } from '@dayflow/forms';
import type { GalleryTwinCell, GalleryTwinModel } from '../forms/formRegistry.js';

export const MASK = '••••';

export const redactText = (s: string): string => (s.length === 0 ? s : MASK);

export type RedactedFormInput = AnyFormInput & { readonly masked: true };

const redactComparator = (c: ComparatorSpec): ComparatorSpec => {
  switch (c.kind) {
    case 'target':
      return { ...c, label: redactText(c.label) };
    case 'baseline':
      return { ...c, label: redactText(c.label) };
    case 'priorPeriod':
      return { ...c, period: redactText(c.period) };
    case 'normative':
      return { ...c, label: redactText(c.label) };
    default: {
      const unreachable: never = c;
      return unreachable;
    }
  }
};

/** Label, unit and comparator are shared by every quantitative form. */
const redactQuantitative = <
  T extends {
    readonly label: string;
    readonly unit?: string | null;
    readonly comparator: ComparatorSpec;
  },
>(
  input: T,
): T => ({
  ...input,
  label: redactText(input.label),
  comparator: redactComparator(input.comparator),
  ...(typeof input.unit === 'string' ? { unit: redactText(input.unit) } : {}),
});

export const redactAnyFormInput = (input: AnyFormInput): RedactedFormInput => {
  switch (input.form) {
    case 'stat-tile':
    case 'hero':
    case 'bullet':
    case 'arc-meter':
    case 'sparkline':
    case 'baseline-band':
    case 'heat-grid':
      return { ...redactQuantitative(input), masked: true };
    case 'flow':
      return {
        ...redactQuantitative(input),
        classes: input.classes.map((c) => ({ ...c, name: redactText(c.name) })),
        masked: true,
      };
    case 'status-list':
      return {
        ...input,
        rows: input.rows.map((r) => ({
          ...r,
          label: redactText(r.label),
          ...(r.value !== undefined ? { value: redactText(r.value) } : {}),
          ...(r.action !== undefined ? { action: redactText(r.action) } : {}),
        })),
        masked: true,
      };
    case 'horizon-strip':
      return {
        ...input,
        events: input.events.map((e) => ({ ...e, label: redactText(e.label) })),
        masked: true,
      };
    default: {
      const unreachable: never = input;
      return unreachable;
    }
  }
};

const redactCell = (cell: GalleryTwinCell): GalleryTwinCell => ({
  ...cell,
  text: redactText(cell.text),
});

export const redactTwinModel = (m: GalleryTwinModel): GalleryTwinModel => ({
  ...m,
  rows: m.rows.map((row) => row.map(redactCell)),
});
