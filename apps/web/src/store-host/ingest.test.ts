// Ingest glue unit tests: pure normalizer dispatch + idempotency + city search. A fake dbClient (no
// worker, no OPFS) captures inserted signals so the wiring is a fast Node unit test — the real
// opfs-sahpool insert path is covered by the store suite (02-02) and the inspector (02-05).

import { fixedClock, type Signal, seededRng } from '@dayflow/core';
import { describe, expect, it, vi } from 'vitest';
import { seedDefaultSources } from './default-sources.js';
import { geocodeCity, type IngestDbClient, ingestPayload, RSS_SOURCE_DESKS } from './ingest.js';
import type { Registry } from './registry.js';
import type { SourceRow } from './scheduler.js';

// A representative Open-Meteo forecast body (the shape the connector sniffs: current + hourly, with
// a declared utc_offset so timestamps are deterministic). Inlined — the host passes the transport
// body as a string and ingestPayload JSON-parses it for the open-meteo connector.
const openMeteoOk = (): string =>
  JSON.stringify({
    latitude: 51.5,
    longitude: -0.12,
    utc_offset_seconds: 0,
    timezone: 'GMT',
    current_units: { time: 'iso8601', temperature_2m: '°C', weather_code: 'wmo code' },
    current: { time: '2025-12-15T11:00', temperature_2m: 4.3, weather_code: 3 },
    hourly_units: { time: 'iso8601', temperature_2m: '°C' },
    hourly: {
      time: ['2025-12-15T10:00', '2025-12-15T11:00', '2025-12-15T12:00'],
      temperature_2m: [3.1, 4.3, 5.0],
    },
  });

const makeSource = (over: Partial<SourceRow> = {}): SourceRow => ({
  id: 'src-weather',
  connector: 'open-meteo',
  endpoint: 'https://api.open-meteo.com/v1/forecast?latitude=51.5&longitude=-0.12',
  cadenceSeconds: 1800,
  conditionalRequests: false,
  status: 'active',
  etag: null,
  lastModified: null,
  lastPolledAtMs: null,
  userSupplied: false,
  ...over,
});

interface FakeDb extends IngestDbClient {
  readonly inserted: Signal[][];
}

const makeDb = (): FakeDb => {
  const inserted: Signal[][] = [];
  return {
    inserted,
    async insert(signals) {
      // Emulate the store's idempotent partial unique index on (source_id, stream_key, upstream_id):
      // a signal whose upstream_id was already inserted does not count again.
      const keyOf = (s: Signal): string =>
        `${s.sourceId}|${s.streamKey}|${s.provenance.upstreamId ?? ''}`;
      const seen = new Set(inserted.flat().map(keyOf));
      let count = 0;
      for (const s of signals) {
        const key = keyOf(s);
        if (s.provenance.upstreamId !== undefined && seen.has(key)) continue;
        seen.add(key);
        count += 1;
      }
      inserted.push([...signals]);
      return { inserted: count };
    },
  };
};

describe('ingest ingestPayload (connectors → store, SIG-02)', () => {
  it('ingesting an Open-Meteo ok payload produces signals and calls insert', async () => {
    const db = makeDb();
    const result = await ingestPayload(db, makeSource(), openMeteoOk(), {
      clock: fixedClock(1_765_800_000_000),
      rng: seededRng(1),
    });
    expect(result.inserted).toBeGreaterThan(0);
    expect(db.inserted).toHaveLength(1);
    expect(db.inserted[0]?.every((s) => s.sourceId === 'src-weather')).toBe(true);
  });

  it('re-ingesting the same payload is idempotent (same upstream ids, zero new rows)', async () => {
    const db = makeDb();
    const deps = { clock: fixedClock(1_765_800_000_000), rng: seededRng(1) };
    const first = await ingestPayload(db, makeSource(), openMeteoOk(), deps);
    const second = await ingestPayload(db, makeSource(), openMeteoOk(), deps);
    expect(first.inserted).toBeGreaterThan(0);
    // The second ingest of the identical payload inserts zero new rows (upstream_id collision).
    expect(second.inserted).toBe(0);
  });

  it('routes each source.connector to the correct normalizer', async () => {
    const db = makeDb();
    // An unknown connector yields no signals (no normalizer registered) — no throw.
    const unknown = await ingestPayload(db, makeSource({ connector: 'nope' }), '{}', {
      clock: fixedClock(1_765_800_000_000),
      rng: seededRng(1),
    });
    expect(unknown.inserted).toBe(0);

    // The rss connector routes to the RSS normalizer: a minimal RSS body yields at least one signal.
    const rssBody =
      '<?xml version="1.0"?><rss version="2.0"><channel><title>t</title><item><title>a</title><guid>g1</guid></item></channel></rss>';
    const rss = await ingestPayload(
      db,
      makeSource({ id: 'src-rss', connector: 'rss', conditionalRequests: true }),
      rssBody,
      { clock: fixedClock(1_765_800_000_000), rng: seededRng(2) },
    );
    expect(rss.inserted).toBeGreaterThan(0);
  });

  it('the NASA rss default also stores feed.story markers on the space desk (D-31)', async () => {
    const db = makeDb();
    const rssBody =
      '<?xml version="1.0"?><rss version="2.0"><channel><title>NASA</title>' +
      '<item><title>a</title><guid>g1</guid><pubDate>Mon, 15 Dec 2025 10:00:00 GMT</pubDate></item>' +
      '<item><title>b</title><guid>g2</guid><pubDate>Mon, 15 Dec 2025 11:00:00 GMT</pubDate></item>' +
      '</channel></rss>';
    const nasa = makeSource({
      id: 'src-nasa',
      connector: 'rss',
      endpoint: 'https://www.nasa.gov/feed/',
      config: { defaultKey: 'default:rss:nasa' },
    });
    const deps = { clock: fixedClock(1_765_800_000_000), rng: seededRng(3) };
    const result = await ingestPayload(db, nasa, rssBody, deps);

    const batch = db.inserted[0] ?? [];
    const items = batch.filter((s) => s.streamKey === 'feed.items');
    const markers = batch.filter((s) => s.streamKey === 'feed.story');
    expect(items).toHaveLength(2);
    expect(markers).toHaveLength(2);
    expect(markers.every((m) => m.dimensions['desk'] === 'space')).toBe(true);
    expect(markers.every((m) => m.provenance.fetchedVia === 'derived')).toBe(true);
    // One insert call carries items AND markers (single write per poll).
    expect(db.inserted).toHaveLength(1);
    expect(result.inserted).toBe(4);

    // Re-ingesting the same feed is idempotent for the markers too.
    const again = await ingestPayload(db, nasa, rssBody, deps);
    expect(again.inserted).toBe(0);
  });

  it('an rss source with no desk mapping inserts only feed.items', async () => {
    const db = makeDb();
    const rssBody =
      '<?xml version="1.0"?><rss version="2.0"><channel><title>t</title>' +
      '<item><title>a</title><guid>g1</guid></item></channel></rss>';
    for (const config of [undefined, { defaultKey: 'default:rss:other' }, { defaultKey: 7 }]) {
      const source = makeSource({
        id: 'src-user-rss',
        connector: 'rss',
        ...(config === undefined ? {} : { config }),
      });
      await ingestPayload(db, source, rssBody, {
        clock: fixedClock(1_765_800_000_000),
        rng: seededRng(4),
      });
    }
    const all = db.inserted.flat();
    expect(all.length).toBeGreaterThan(0);
    expect(all.every((s) => s.streamKey === 'feed.items')).toBe(true);
  });

  it('RSS_SOURCE_DESKS maps only the curated NASA default to the space desk', () => {
    expect(RSS_SOURCE_DESKS).toEqual({ 'default:rss:nasa': 'space' });
  });

  it('solar-lunar ingests LOCALLY from source config (no network body) and is day-idempotent (D-06/SIG-02)', async () => {
    const db = makeDb();
    // A null body — exactly what the scheduler hands a local source; the input is built from config.
    const solarSource = makeSource({
      id: 'src-solar',
      connector: 'solar-lunar',
      endpoint: '',
      config: { local: true, latitude: 51.5074, longitude: -0.1278 },
    });
    const deps = { clock: fixedClock(1_765_800_000_000), rng: seededRng(7) };
    const first = await ingestPayload(db, solarSource, null, deps);
    // Local ephemeris produces sky.daylight / sky.daylightSeconds / sky.moonPhase with NO fetch.
    expect(first.inserted).toBeGreaterThan(0);
    expect(db.inserted[0]?.every((s) => s.provenance.connector === 'solar-lunar')).toBe(true);
    const streams = new Set(db.inserted[0]?.map((s) => s.streamKey));
    expect(streams.has('sky.daylight')).toBe(true);
    expect(streams.has('sky.moonPhase')).toBe(true);
    // Re-ingesting the SAME day (clock advanced within the day) inserts zero new rows: the connector's
    // upstreamId hashes the UTC-midnight dateMs, which the host keeps stable across intraday re-polls.
    const second = await ingestPayload(db, solarSource, null, {
      clock: fixedClock(1_765_800_000_000 + 3 * 3_600_000),
      rng: seededRng(7),
    });
    expect(second.inserted).toBe(0);
  });

  it('geocodeCity parses a mocked Open-Meteo geocoding response into candidates (D-07)', async () => {
    const fetchFn = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            results: [
              {
                name: 'London',
                latitude: 51.5074,
                longitude: -0.1278,
                country: 'United Kingdom',
                admin1: 'England',
              },
              { name: 'London', latitude: 42.9834, longitude: -81.233, country: 'Canada' },
            ],
          }),
          { status: 200 },
        ),
    ) as unknown as typeof fetch;
    const candidates = await geocodeCity('London', { fetchFn });
    expect(candidates).toHaveLength(2);
    expect(candidates[0]?.name).toBe('London');
    expect(candidates[0]?.latitude).toBeCloseTo(51.5074);
    expect(candidates[1]?.country).toBe('Canada');
  });

  it('geocodeCity returns [] on a blocked/thrown fetch (honest, no proxy)', async () => {
    const fetchFn = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    }) as unknown as typeof fetch;
    expect(await geocodeCity('London', { fetchFn })).toEqual([]);
  });

  it('geocodeCity returns [] on a 200 with a non-JSON body (captive portal, WR-08)', async () => {
    const fetchFn = vi.fn(
      async () =>
        new Response('<html>You are not connected to the internet</html>', {
          status: 200,
          headers: { 'content-type': 'text/html' },
        }),
    ) as unknown as typeof fetch;
    expect(await geocodeCity('London', { fetchFn })).toEqual([]);
  });
});

describe('seedDefaultSources (day-0 defaults, D-06/D-13) idempotency', () => {
  /** A fixed seed-time instant — seeding derives the holidays year from it, not ambient time (WR-11). */
  const SEED_NOW = Date.UTC(2026, 11, 15, 12, 0, 0);

  interface SeededRow {
    connector: string;
    endpoint: string;
    id: string;
    config?: Record<string, unknown>;
    status: string;
  }

  /** A fake registry that persists config (incl. defaultKey) and status like the real one (WR-06). */
  const makeSeedRegistry = (added: SeededRow[]): Registry => {
    let idCounter = 0;
    return {
      async addSource(spec) {
        idCounter += 1;
        const id = `seed-${idCounter}`;
        added.push({
          connector: spec.connector,
          endpoint: spec.endpoint,
          id,
          status: 'active',
          ...(spec.config !== undefined ? { config: spec.config } : {}),
        });
        return { ok: true, id };
      },
      async removeSource() {},
      async pauseSource() {},
      async resumeSource() {},
      async listSources() {
        return added.map((a) =>
          makeSource({
            id: a.id,
            connector: a.connector,
            endpoint: a.endpoint,
            status: a.status,
            ...(a.config !== undefined ? { config: a.config } : {}),
          }),
        );
      },
      async setSourceStatus() {},
      async recordPoll() {},
      async retargetSource() {
        return { ok: true };
      },
    };
  };

  it('seeds the curated set once; a second call adds nothing', async () => {
    const added: SeededRow[] = [];
    const registry = makeSeedRegistry(added);

    const firstSeed = await seedDefaultSources(registry, SEED_NOW);
    expect(firstSeed.length).toBeGreaterThan(0);
    const countAfterFirst = added.length;
    // Every seeded row persists its stable defaultKey — the idempotency anchor (WR-06).
    expect(added.every((a) => typeof a.config?.['defaultKey'] === 'string')).toBe(true);

    const secondSeed = await seedDefaultSources(registry, SEED_NOW);
    expect(secondSeed).toEqual([]);
    expect(added.length).toBe(countAfterFirst);
  });

  it('a tombstoned (removed) default never resurrects, even with a changed endpoint (WR-06)', async () => {
    const added: SeededRow[] = [];
    const registry = makeSeedRegistry(added);
    await seedDefaultSources(registry, SEED_NOW);
    const weather = added.find((a) => a.connector === 'open-meteo');
    expect(weather).toBeDefined();
    if (weather === undefined) return;
    // The user removed the default; the registry tombstones it. The endpoint is ALSO changed to
    // prove dedup is by defaultKey, not by the connector+endpoint signature.
    weather.status = 'removed';
    weather.endpoint = 'https://api.open-meteo.com/v1/forecast?latitude=48.85&longitude=2.35';

    const reSeed = await seedDefaultSources(registry, SEED_NOW);
    expect(reSeed).toEqual([]);
    expect(added.filter((a) => a.connector === 'open-meteo')).toHaveLength(1);
  });
});
