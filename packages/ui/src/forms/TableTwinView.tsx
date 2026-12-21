/**
 * TableTwinView (FORM-06 / D-08) — the lossless table twin of a form.
 *
 * Renders a {@link GalleryTwinModel} (the peer's `tableTwin(input, display)` output, projected into
 * the gallery's twin contract) as a SEMANTIC HTML `<table>`: a `<caption>`, `<th scope>` column
 * headers, data rows, and the staleness/confidence/provisional state note in words. This is the
 * a11y backbone — every value the SVG encodes is present here as text, so no value is reachable only
 * through a chart, colour, or tooltip (ACCESSIBILITY.md). `tabular-nums` lives on the numeric cells
 * (the ONE place vertical alignment matters) via the `gallery-twin` class in forms.css.
 *
 * Privacy Curtain (TUNE-04, 05-25): `masked` renders `redactTwinModel(model)`, so every cell is
 * `MASK` in the DOM (not hidden by CSS), and names the table "Hidden by Privacy Curtain". The caption
 * is structure and is kept; callers that bind user content to it redact the input first.
 */

import type { JSX } from 'react';
import { redactTwinModel } from '../privacy/redact.js';
import { CURTAIN_LABEL } from './FormView.js';
import type { GalleryTwinModel } from './formRegistry.js';

export interface TableTwinViewProps {
  readonly model: GalleryTwinModel;
  readonly masked?: boolean;
}

export function TableTwinView({ model: source, masked = false }: TableTwinViewProps): JSX.Element {
  const model = masked ? redactTwinModel(source) : source;
  return (
    <table
      className="gallery-twin"
      aria-label={masked ? CURTAIN_LABEL : undefined}
      data-masked={masked ? 'true' : undefined}
    >
      <caption>{model.caption}</caption>
      <thead>
        <tr>
          {model.columns.map((col) => (
            <th key={col} scope="col">
              {col}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {model.rows.map((row, rowIndex) => (
          // Twin rows are fixed, deterministic fixtures; the row index is a stable key here.
          // biome-ignore lint/suspicious/noArrayIndexKey: deterministic fixed-order fixture rows
          <tr key={rowIndex}>
            {row.map((cell, cellIndex) =>
              cellIndex === 0 ? (
                // biome-ignore lint/suspicious/noArrayIndexKey: deterministic fixed-order fixture cells
                <th key={cellIndex} scope="row">
                  {cell.text}
                </th>
              ) : (
                <td
                  // biome-ignore lint/suspicious/noArrayIndexKey: deterministic fixed-order fixture cells
                  key={cellIndex}
                  className={cell.numeric === true ? 'gallery-twin__num' : undefined}
                >
                  {cell.text}
                </td>
              ),
            )}
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr>
          <td className="gallery-twin__note" colSpan={Math.max(1, model.columns.length)}>
            {model.stateNote}
          </td>
        </tr>
      </tfoot>
    </table>
  );
}
