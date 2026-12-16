// WR-11: the nager.date holidays endpoint embeds a year. It must be derived from the CALLER's
// clock instant (seed time) and re-resolved at poll time — never read once from an ambient
// module-scope Date, which would bake the install year into the persisted URL forever.

import { describe, expect, it } from 'vitest';
import { defaultSourceSpecs, resolveSourceEndpoint } from './default-sources.js';
import type { SourceRow } from './scheduler.js';

const makeSource = (over: Partial<SourceRow> = {}): SourceRow => ({
  id: 'src-1',
  connector: 'holidays',
  endpoint: 'https://date.nager.at/api/v3/PublicHolidays/2026/GB',
  cadenceSeconds: 86_400,
  conditionalRequests: true,
  status: 'active',
  etag: null,
  lastModified: null,
  lastPolledAtMs: null,
  userSupplied: false,
  config: { country: 'GB' },
  ...over,
});

describe('defaultSourceSpecs (WR-11 clock-derived specs)', () => {
  it('derives the holidays year from the given instant, not ambient time', () => {
    const in2026 = defaultSourceSpecs(Date.UTC(2026, 11, 31, 23, 59));
    expect(in2026.find((s) => s.connector === 'holidays')?.endpoint).toContain('/2026/GB');

    const in2027 = defaultSourceSpecs(Date.UTC(2027, 0, 1, 0, 1));
    expect(in2027.find((s) => s.connector === 'holidays')?.endpoint).toContain('/2027/GB');
  });

  it('persists the durable country parameter (the year is always clock-derived)', () => {
    const holidays = defaultSourceSpecs(Date.UTC(2026, 11, 15)).find(
      (s) => s.connector === 'holidays',
    );
    expect(holidays?.config?.['country']).toBe('GB');
  });
});

describe('resolveSourceEndpoint (WR-11 poll-time year rollover)', () => {
  it('rolls the persisted holidays endpoint over at the year boundary', () => {
    const source = makeSource();
    expect(resolveSourceEndpoint(source, Date.UTC(2026, 11, 31, 23, 59))).toBe(
      'https://date.nager.at/api/v3/PublicHolidays/2026/GB',
    );
    // One poll later it is January: the SAME persisted row now fetches the new year's holidays.
    expect(resolveSourceEndpoint(source, Date.UTC(2027, 0, 1, 0, 1))).toBe(
      'https://date.nager.at/api/v3/PublicHolidays/2027/GB',
    );
  });

  it('falls back to the persisted endpoint when the country config is missing', () => {
    const source = makeSource({ config: {} });
    expect(resolveSourceEndpoint(source, Date.UTC(2027, 5, 1))).toBe(
      'https://date.nager.at/api/v3/PublicHolidays/2026/GB',
    );
  });

  it('leaves every other connector untouched', () => {
    const rss = makeSource({ connector: 'rss', endpoint: 'https://www.nasa.gov/feed/' });
    expect(resolveSourceEndpoint(rss, Date.UTC(2027, 5, 1))).toBe('https://www.nasa.gov/feed/');
  });
});
