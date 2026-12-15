/**
 * Cycle-segment key derivation (zero-dep, pure, UTC).
 *
 * A baseline is computed per (metric, cycle segment) — "2.4× your usual Tuesday" is a day-of-week
 * segment; a sensor reading compares against the same hour-of-day. ENGINE.md calls this "the
 * matching cycle segment" without enumerating the set, so we expose the three strategies D-02's
 * metric set needs: hour-of-day, day-of-week, and the composite. Keys are derived from an absolute
 * epoch-ms in UTC via `new Date(ms)` getters — those are pure arithmetic over the argument, not an
 * ambient clock read, and `Date` is in the ES2022 lib so no DOM is required.
 */

export type SegmentStrategy = 'hour' | 'dow' | 'hour-dow';

/**
 * Derive the cycle-segment key for an observation.
 *
 * @param observedAtEpochMs absolute epoch milliseconds of when the fact was true (`observedAt`)
 * @param strategy          which segmentation the metric declares
 * @returns a stable key: `h{0..23}`, `d{0..6}` (0 = Sunday), or `d{n}-h{n}`
 */
export const segmentKey = (observedAtEpochMs: number, strategy: SegmentStrategy): string => {
  const d = new Date(observedAtEpochMs);
  const hour = d.getUTCHours(); // 0..23
  const dow = d.getUTCDay(); // 0..6, 0 = Sunday
  switch (strategy) {
    case 'hour':
      return `h${hour}`;
    case 'dow':
      return `d${dow}`;
    case 'hour-dow':
      return `d${dow}-h${hour}`;
    default:
      // Exhaustiveness guard — a new strategy must extend the switch, not fall through silently.
      return assertNever(strategy);
  }
};

const assertNever = (x: never): never => {
  throw new Error(`Unhandled SegmentStrategy: ${String(x)}`);
};
