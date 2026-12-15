/**
 * Pure formatting helpers for the inspector (D-03). No React, no DOM, no clock — every input is an
 * argument so these are trivially unit-testable and deterministic. The streams table (StreamsTable)
 * and the source manager render through these; the Playwright spec (Task 3) exercises them in situ.
 *
 * `formatAge` renders a relative age from two epoch-ms instants (past → "2m ago", future → "in 4h").
 * `formatValue` renders a plain-text line per SignalValue kind — the inspector never charts a value
 * (ADR-0006/0009), it shows the number/string the form grammar will later encode. `formatConfidence`
 * renders the 0..1 confidence as a percentage so an estimate/forecast (< 1) reads as such (PRD §6.3).
 */

import type { SignalValue } from '@widgethub/core';

const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/**
 * A relative age from `nowMs` to `epochMs`. Past instants read "<n> ago"; future instants (e.g. a
 * calendar event or a forecast whose `observedAt` is ahead of now) read "in <n>". The unit is the
 * coarsest that keeps the number ≥ 1: seconds → minutes → hours → days. "just now" covers < 1s.
 */
export const formatAge = (epochMs: number, nowMs: number): string => {
  const deltaMs = nowMs - epochMs;
  const future = deltaMs < 0;
  const absMs = Math.abs(deltaMs);

  if (absMs < SECOND_MS) return 'just now';

  const render = (value: number, unit: string): string => {
    const plural = value === 1 ? unit : `${unit}s`;
    return future ? `in ${value} ${plural}` : `${value} ${plural} ago`;
  };

  if (absMs < MINUTE_MS) return render(Math.floor(absMs / SECOND_MS), 'second');
  if (absMs < HOUR_MS) return render(Math.floor(absMs / MINUTE_MS), 'minute');
  if (absMs < DAY_MS) return render(Math.floor(absMs / HOUR_MS), 'hour');
  return render(Math.floor(absMs / DAY_MS), 'day');
};

/** Truncate long text so one stream row stays a single line. */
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
