/**
 * Plain-text rendering of a SignalValue and a confidence (FORM-06 / D-08).
 *
 * A PURE PORT of the web inspector's `formatValue` / `formatConfidence`
 * (the inspector format module under the web app src/inspector tree). The forms package cannot
 * depend on the web client, so the two
 * DOM/React-free functions are copied verbatim here — they are the losslessness backbone for the
 * table twin: every SignalValue kind (scalar/money/duration/enum/bool/interval/geo/text/ref) has a
 * text representation, so no value a form encodes is reachable only through a chart (ACCESSIBILITY).
 *
 * The output format must stay identical across both copies (the inspector keeps its own).
 */

import type { SignalValue } from '@widgethub/core';

/** Truncate long text so one twin row / one stream row stays a single line. */
const TEXT_MAX = 80;
const truncate = (s: string): string => (s.length > TEXT_MAX ? `${s.slice(0, TEXT_MAX - 1)}…` : s);

/**
 * Render a SignalValue as plain text, per kind:
 *   - scalar   → the number, with the unit appended when present
 *   - money    → integer MINOR units divided by 100 as a currency amount (never float arithmetic
 *                on the stored value — the division is for DISPLAY only, PRD §6.3)
 *   - duration → the millisecond count with a `ms` suffix
 *   - enum     → the chosen value `v`
 *   - bool     → "yes" / "no"
 *   - interval → "<start> – <end>"
 *   - geo      → "lat, lon" to 4 dp
 *   - text     → the (truncated) content, with an ellipsis if the source already truncated it
 *   - ref      → the title (the human label of the reference)
 */
export const formatValue = (value: SignalValue, unit?: string | null): string => {
  switch (value.kind) {
    case 'scalar':
      return unit !== undefined && unit !== null ? `${value.n} ${unit}` : String(value.n);
    case 'money': {
      // Integer minor units → major.minor for display. Keep the sign; pad the minor part to 2.
      const negative = value.minor < 0;
      const absMinor = Math.abs(value.minor);
      const major = Math.floor(absMinor / 100);
      const minor = absMinor % 100;
      const amount = `${major}.${String(minor).padStart(2, '0')}`;
      return `${negative ? '-' : ''}${amount} ${value.currency}`;
    }
    case 'duration':
      return `${value.ms} ms`;
    case 'enum':
      return value.v;
    case 'bool':
      return value.v ? 'yes' : 'no';
    case 'interval':
      return `${value.startsAt} – ${value.endsAt}`;
    case 'geo':
      return `${value.lat.toFixed(4)}, ${value.lon.toFixed(4)}`;
    case 'text':
      return value.truncated ? `${truncate(value.v)}…` : truncate(value.v);
    case 'ref':
      return value.title;
  }
};

/** Render a 0..1 confidence as a whole-percent string. Clamped to [0, 100]. */
export const formatConfidence = (confidence: number): string => {
  const clamped = Math.max(0, Math.min(1, confidence));
  return `${Math.round(clamped * 100)}%`;
};
