// Locale sync (Pitfall 12): when the user changes city, the device-direct Open-Meteo, solar/lunar
// and holidays defaults follow it. Driven through the REAL registry over a migrated store (via a
// DbClient slice that applies the worker's source-sql guard), seeded with the real day-0 defaults.

import { fixedClock, seededRng } from '@dayflow/core';
import type { Db } from '@dayflow/store';
import { beforeEach, describe, expect, it } from 'vitest';
import { resolveSourceEndpoint, seedDefaultSources } from './default-sources.js';
import { syncLocaleSources } from './locale-sync.js';
import { dbClientOver, openMigratedTestDb } from './node-db.test-support.js';
import { createRegistry, type Registry } from './registry.js';
import type { SourceRow } from './scheduler.js';

const NOW = Date.UTC(2026, 11, 20, 12, 0, 0);
const NYC = { latitude: 40.71, longitude: -74.01, country: 'US', name: 'New York' } as const;

let db: Db;
let registry: Registry;
let execCount: number;

beforeEach(async () => {
  db = await openMigratedTestDb();
  const client = dbClientOver(db);
  execCount = 0;
  registry = createRegistry({
    db: {
      sourceQuery: client.sourceQuery,
      sourceExec: async (sql, params) => {
        execCount += 1;
        await client.sourceExec(sql, params);
      },
    },
    clock: fixedClock(NOW),
    rng: seededRng(9),
  });
  await seedDefaultSources(registry, NOW);
  execCount = 0;
});

const byKey = async (key: string): Promise<SourceRow> => {
  const found = (await registry.listSources()).find((s) => s.config?.['defaultKey'] === key);
  if (found === undefined) throw new Error('missing seeded source ' + key);
  return found;
};

describe('syncLocaleSources (Pitfall 12)', () => {
  it('retargets open-meteo, solar-lunar and holidays to the new place; NASA is untouched', async () => {
    const nasaBefore = await byKey('default:rss:nasa');

    const result = await syncLocaleSources(registry, NYC, NOW);
    expect(result).toEqual({ updated: 3 });

    const weather = await byKey('default:open-meteo:London');
    expect(weather.endpoint).toContain('latitude=40.71&longitude=-74.01');
    expect(weather.endpoint.startsWith('https://')).toBe(true);
    expect(weather.config?.['city']).toEqual({
      name: 'New York',
      latitude: 40.71,
      longitude: -74.01,
    });
    // A new place polls on the next tick rather than waiting out the old cadence.
    expect(weather.lastPolledAtMs).toBeNull();

    const sky = await byKey('default:solar-lunar:local');
    expect(sky.endpoint).toBe('');
    expect(sky.config?.['latitude']).toBe(40.71);
    expect(sky.config?.['longitude']).toBe(-74.01);

    const holidays = await byKey('default:holidays:GB');
    expect(holidays.endpoint).toMatch(/\/2026\/US$/);
    expect(holidays.config?.['country']).toBe('US');
    expect(resolveSourceEndpoint(holidays, NOW)).toMatch(/\/2026\/US$/);

    expect(await byKey('default:rss:nasa')).toEqual(nasaBefore);
  });

  it('a second call with the same locale performs no writes', async () => {
    await syncLocaleSources(registry, NYC, NOW);
    execCount = 0;
    expect(await syncLocaleSources(registry, NYC, NOW + 60_000)).toEqual({ updated: 0 });
    expect(execCount).toBe(0);
  });

  it('clears stale conditional-request validators when the endpoint changes', async () => {
    const holidays = await byKey('default:holidays:GB');
    await registry.recordPoll(holidays.id, NOW, '"etag-gb"', 'Mon, 01 Dec 2026 00:00:00 GMT');
    await syncLocaleSources(registry, NYC, NOW);
    const after = await byKey('default:holidays:GB');
    expect(after.etag).toBeNull();
    expect(after.lastModified).toBeNull();
  });

  it.each(['us', 'USA', 'U1', ''])('a country of %j leaves holidays unchanged', async (country) => {
    const before = await byKey('default:holidays:GB');
    const result = await syncLocaleSources(registry, { ...NYC, country }, NOW);
    expect(result).toEqual({ updated: 2 });
    expect(await byKey('default:holidays:GB')).toEqual(before);
  });

  it('an absent country leaves holidays unchanged', async () => {
    const result = await syncLocaleSources(registry, { latitude: 40.71, longitude: -74.01 }, NOW);
    expect(result).toEqual({ updated: 2 });
    expect((await byKey('default:holidays:GB')).config?.['country']).toBe('GB');
  });

  it.each([
    ['latitude 91', { latitude: 91, longitude: 0 }],
    ['latitude -90.5', { latitude: -90.5, longitude: 0 }],
    ['longitude 181', { latitude: 0, longitude: 181 }],
    ['longitude -180.1', { latitude: 0, longitude: -180.1 }],
    ['NaN latitude', { latitude: Number.NaN, longitude: 0 }],
    ['infinite longitude', { latitude: 0, longitude: Number.POSITIVE_INFINITY }],
  ])('out-of-range coordinates (%s) write nothing', async (_label, coords) => {
    expect(await syncLocaleSources(registry, { ...coords, country: 'US' }, NOW)).toEqual({
      updated: 0,
    });
    expect(execCount).toBe(0);
  });

  it('a rejected retarget aborts that source only', async () => {
    const weather = await byKey('default:open-meteo:London');
    const refusing: Registry = {
      ...registry,
      retargetSource: async (id, endpoint, patch) =>
        id === weather.id
          ? { ok: false, reason: 'refused' }
          : registry.retargetSource(id, endpoint, patch),
    };
    expect(await syncLocaleSources(refusing, NYC, NOW)).toEqual({ updated: 2 });
    expect((await byKey('default:open-meteo:London')).endpoint).toContain('latitude=51.5074');
    expect((await byKey('default:holidays:GB')).config?.['country']).toBe('US');
  });

  it('a tombstoned (removed) default is not retargeted', async () => {
    const weather = await byKey('default:open-meteo:London');
    await registry.removeSource(weather.id);
    execCount = 0;
    expect(await syncLocaleSources(registry, NYC, NOW)).toEqual({ updated: 2 });
    expect((await byKey('default:open-meteo:London')).endpoint).toContain('latitude=51.5074');
  });
});

describe('registry.retargetSource', () => {
  it('refuses a non-https endpoint before any write', async () => {
    const weather = await byKey('default:open-meteo:London');
    const result = await registry.retargetSource(weather.id, 'http://evil.example/forecast', {});
    expect(result.ok).toBe(false);
    expect(execCount).toBe(0);
    expect((await byKey('default:open-meteo:London')).endpoint).toBe(weather.endpoint);
  });

  it('merges the patch into the current config and never drops defaultKey', async () => {
    const sky = await byKey('default:solar-lunar:local');
    const result = await registry.retargetSource(sky.id, null, {
      latitude: 1,
      defaultKey: 'hijacked',
    });
    expect(result).toEqual({ ok: true });
    const after = await byKey('default:solar-lunar:local');
    expect(after.config?.['latitude']).toBe(1);
    expect(after.config?.['local']).toBe(true);
    expect(after.endpoint).toBe('');
  });
});
