import { describe, expect, it } from 'vitest';
import { isPastDue } from './glancePatterns';

describe('isPastDue', () => {
  const evening = new Date(2026, 11, 25, 22, 0).getTime();

  it('leaves a task without a time alone until its day is over', () => {
    expect(isPastDue('2026-12-25', evening)).toBe(false);
    expect(isPastDue('2026-12-25', new Date(2026, 11, 26, 0, 1).getTime())).toBe(true);
  });

  it('goes by the time when there is one', () => {
    expect(isPastDue('2026-12-25 21:00', evening)).toBe(true);
    expect(isPastDue('2026-12-25 23:00', evening)).toBe(false);
  });

  it('calls nothing overdue that is no date', () => {
    expect(isPastDue(undefined, evening)).toBe(false);
    expect(isPastDue('soon', evening)).toBe(false);
  });
});
