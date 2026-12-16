/**
 * Relative-age formatting (FORM-05 staleness age chip).
 *
 * A PURE PORT of the inspector's `formatAge` (web app, src/inspector/format.ts) — this package
 * cannot depend on the web app, so the pure function (zero DOM/React/clock deps; `nowMs` is an
 * argument) is copied verbatim here. Plan 02's inspector twin keeps its own copy; the output format
 * must stay identical across both.
 *
 * Past instants read "<n> ago"; future instants (a calendar event, a forecast whose observedAt is
 * ahead of now) read "in <n>". The unit is the coarsest keeping the number ≥ 1; "just now" is < 1s.
 */

const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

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
