// News-desk ingest: the desk payload the workspace ALREADY fetched (/alpha/news) is stored as
// feed.story markers without a second poll. Driven against a real migrated store through a DbClient
// slice that applies the worker's source-sql guard, so the provenance row's SQL is proven legal too.

import { fixedClock, seededRng } from '@dayflow/core';
import type { Db } from '@dayflow/store';
import { beforeEach, describe, expect, it } from 'vitest';
import { ingestNewsGroups, NEWS_DESK_SOURCE_ID, type NewsIngestDeps } from './news-ingest.js';
import { dbClientOver, openMigratedTestDb } from './node-db.test-support.js';

// The /alpha/news LiveFeedGroup[] shape (apps/web/e2e/fixtures/news-groups.json, 05-05).
const groups = (): unknown => [
  {
    topic: 'local',
    source: 'Local desk wire',
    beat: 'Local headlines',
    entries: [
      { title: 'Local story 1', url: 'https://example.org/local/story-1', date: 1781523900000 },
      { title: 'Local story 2', url: 'https://example.org/local/story-2', date: 1781523000000 },
      // Duplicate URL within a desk: one story, not two.
      { title: 'Local story 2b', url: 'https://example.org/local/story-2', date: 1781523000000 },
    ],
  },
  {
    topic: 'world',
    source: 'World desk wire',
    beat: 'World headlines',
    entries: [
      { title: 'World story 1', url: 'https://example.org/world/story-1', date: 1781523900000 },
      { title: 'Bad link', url: 'http://example.org/world/insecure', date: 1781523900000 },
    ],
  },
];

const NOW = 1_781_530_000_000;

let db: Db;
let deps: NewsIngestDeps;
beforeEach(async () => {
  db = await openMigratedTestDb();
  deps = { db: dbClientOver(db), clock: fixedClock(NOW), rng: seededRng(5) };
});

const sourceRow = (): Record<string, unknown> | undefined =>
  db.prepare('SELECT * FROM source WHERE id = ?').get(NEWS_DESK_SOURCE_ID);

describe('ingestNewsGroups (D-31, no second poll)', () => {
  it('inserts one feed.story signal per unique story; a second call inserts 0', async () => {
    const first = await ingestNewsGroups(deps, groups());
    expect(first.inserted).toBe(3);
    const second = await ingestNewsGroups(deps, groups());
    expect(second.inserted).toBe(0);

    const rows = db.prepare('SELECT * FROM signal').all();
    expect(rows).toHaveLength(3);
    for (const row of rows) {
      expect(row['stream_key']).toBe('feed.story');
      expect(row['source_id']).toBe(NEWS_DESK_SOURCE_ID);
      const provenance = JSON.parse(String(row['provenance'])) as Record<string, unknown>;
      expect(provenance['fetchedVia']).toBe('relay');
      // No headline text or URL is ever persisted.
      const serialized = JSON.stringify(row);
      expect(serialized).not.toContain('story-1');
      expect(serialized).not.toContain('Local story');
    }
  });

  it('first call creates the news-desk provenance row with status external; later calls keep it', async () => {
    expect(sourceRow()).toBeUndefined();
    await ingestNewsGroups(deps, groups());
    const row = sourceRow();
    expect(row?.['status']).toBe('external');
    expect(row?.['connector']).toBe('news-desk');
    expect(row?.['created_at']).toBe(NOW);
    const config = JSON.parse(String(row?.['config_json'])) as Record<string, unknown>;
    expect(config['external']).toBe(true);
    expect(config['fetchedVia']).toBe('relay');
    expect(config['userSupplied']).toBe(false);

    await ingestNewsGroups({ ...deps, clock: fixedClock(NOW + 60_000) }, groups());
    expect(db.prepare('SELECT COUNT(*) AS n FROM source').get()?.['n']).toBe(1);
    expect(sourceRow()?.['created_at']).toBe(NOW);
  });

  it('a malformed payload ensures the row but inserts nothing and never throws', async () => {
    await expect(ingestNewsGroups(deps, { not: 'groups' })).resolves.toEqual({ inserted: 0 });
    await expect(ingestNewsGroups(deps, null)).resolves.toEqual({ inserted: 0 });
  });

  it('a paused or removed news-desk row is respected: nothing is ingested', async () => {
    await ingestNewsGroups(deps, []);
    for (const status of ['paused', 'removed']) {
      db.prepare('UPDATE source SET status = ? WHERE id = ?').run(status, NEWS_DESK_SOURCE_ID);
      await expect(ingestNewsGroups(deps, groups())).resolves.toEqual({ inserted: 0 });
      expect(sourceRow()?.['status']).toBe(status);
    }
    expect(db.prepare('SELECT COUNT(*) AS n FROM signal').get()?.['n']).toBe(0);
  });

  it('a row flipped to active (e.g. resumed) is restored to external before ingesting', async () => {
    await ingestNewsGroups(deps, []);
    db.prepare('UPDATE source SET status = ? WHERE id = ?').run('active', NEWS_DESK_SOURCE_ID);
    const result = await ingestNewsGroups(deps, groups());
    expect(result.inserted).toBe(3);
    expect(sourceRow()?.['status']).toBe('external');
  });
});
