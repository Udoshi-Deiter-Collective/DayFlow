import { describe, expect, it } from 'vitest';
import { formatBytes, formatCompact, formatDuration, formatUptime } from './AdminCharts';

describe('AdminCharts formatting helpers', () => {
  it('formats compact counts cleanly', () => {
    expect(formatCompact(0)).toBe('0');
    expect(formatCompact(940)).toBe('940');
    expect(formatCompact(12_500)).toBe('12.5k');
    expect(formatCompact(2_450_000)).toBe('2.5M');
  });

  it('formats byte sizes cleanly', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(2048)).toBe('2.0 KB');
    expect(formatBytes(5 * 1024 * 1024)).toBe('5.0 MB');
  });

  it('formats durations and uptimes cleanly', () => {
    expect(formatDuration(14.6)).toBe('15 ms');
    expect(formatDuration(1420)).toBe('1.42 s');
    expect(formatUptime(95)).toBe('1m 35s');
    expect(formatUptime(90_060)).toBe('1d 1h 1m');
  });
});
