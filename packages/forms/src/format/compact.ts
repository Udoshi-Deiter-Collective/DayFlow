/**
 * Auto-compact number formatting for stat-tile and hero values (DESIGN_SYSTEM.md §"The nine forms":
 * "auto-compact `1,284` / `12.9K` / `$4.2M`").
 *
 * Deterministic and locale-pinned (en-US grouping + decimal). No ambient locale read. Rules derived
 * from the spec examples:
 *   - |n| < 10,000           → full value with thousands grouping  (1,284 → "1,284"; 999 → "999")
 *   - 10,000 ≤ |n| < 1e6     → thousands, one decimal, trimmed       (12,900 → "12.9K")
 *   - 1e6 ≤ |n| < 1e9        → millions, one decimal, trimmed        (4,200,000 → "4.2M")
 *   - 1e9 ≤ |n|              → billions, one decimal, trimmed        (3,000,000,000 → "3B")
 * A `currency` option prefixes the ISO-4217 symbol (USD → "$"); the sign leads the whole token
 * (-1,284 → "-1,284"; -$4.2M → "-$4.2M").
 */

export interface CompactOptions {
  readonly currency?: string;
}

const COMPACT_THRESHOLD = 10_000;
const THOUSAND = 1_000;
const MILLION = 1_000_000;
const BILLION = 1_000_000_000;

// Minimal ISO-4217 → symbol map; unknown currencies fall back to the code + a space prefix.
const CURRENCY_SYMBOLS: Record<string, string> = {
  USD: '$',
  EUR: '€',
  GBP: '£',
  JPY: '¥',
};

const groupThousands = (value: number): string => {
  // Deterministic en-US grouping without Intl: split integer and fraction FIRST so the decimal point
  // is never grouped as a digit position (WR-01: 12.27 → '12.27', never '12,.27'), then insert a
  // comma every three digits from the right of the integer part only. `value` may be a float because
  // the live arc-meter path (daylight hours) feeds 2-decimal values below the compact threshold.
  const [int, frac] = String(value).split('.');
  const digits = int ?? '0';
  const parts: string[] = [];
  for (let i = digits.length; i > 0; i -= 3) {
    parts.unshift(digits.slice(Math.max(0, i - 3), i));
  }
  const grouped = parts.join(',');
  return frac !== undefined ? `${grouped}.${frac}` : grouped;
};

// One decimal place, trailing ".0" trimmed: 12.9 → "12.9", 3.0 → "3", 4.2 → "4.2".
const oneDecimalTrimmed = (value: number): string => {
  const fixed = (Math.floor(value * 10) / 10).toFixed(1);
  return fixed.endsWith('.0') ? fixed.slice(0, -2) : fixed;
};

const compactMagnitude = (abs: number): string => {
  if (abs < COMPACT_THRESHOLD) return groupThousands(abs);
  if (abs < MILLION) return `${oneDecimalTrimmed(abs / THOUSAND)}K`;
  if (abs < BILLION) return `${oneDecimalTrimmed(abs / MILLION)}M`;
  return `${oneDecimalTrimmed(abs / BILLION)}B`;
};

export const compact = (n: number, opts?: CompactOptions): string => {
  const negative = n < 0;
  const abs = Math.abs(n);
  const symbol = opts?.currency ? (CURRENCY_SYMBOLS[opts.currency] ?? `${opts.currency} `) : '';
  return `${negative ? '-' : ''}${symbol}${compactMagnitude(abs)}`;
};
