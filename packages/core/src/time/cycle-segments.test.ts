import { describe, expect, it } from 'vitest';
import { segmentKey } from './cycle-segments.js';

// 2026-06-21T04:43:00Z is a Sunday (getUTCDay 0) at hour 4.
const SUNDAY_0443_UTC = Date.UTC(2026, 5, 21, 4, 43, 0);
// 2026-06-23T13:05:00Z is a Tuesday (getUTCDay 2) at hour 13.
const TUESDAY_1305_UTC = Date.UTC(2026, 5, 23, 13, 5, 0);

describe('segmentKey', () => {
  it("'hour' returns the UTC hour-of-day 0..23", () => {
    expect(segmentKey(SUNDAY_0443_UTC, 'hour')).toBe('h4');
    expect(segmentKey(TUESDAY_1305_UTC, 'hour')).toBe('h13');
  });

  it("'dow' returns the UTC day-of-week 0..6 (0 = Sunday)", () => {
    expect(segmentKey(SUNDAY_0443_UTC, 'dow')).toBe('d0');
    expect(segmentKey(TUESDAY_1305_UTC, 'dow')).toBe('d2');
  });

  it("'hour-dow' returns the composite d{n}-h{n}", () => {
    expect(segmentKey(SUNDAY_0443_UTC, 'hour-dow')).toBe('d0-h4');
    expect(segmentKey(TUESDAY_1305_UTC, 'hour-dow')).toBe('d2-h13');
  });

  it('is pure and stable — identical input yields identical output', () => {
    expect(segmentKey(TUESDAY_1305_UTC, 'hour-dow')).toBe(segmentKey(TUESDAY_1305_UTC, 'hour-dow'));
  });

  it('computes in UTC, independent of the local zone', () => {
    // Epoch ms is absolute; the key must not depend on the machine's TZ.
    const key = segmentKey(SUNDAY_0443_UTC, 'hour');
    expect(key).toBe('h4');
  });
});
