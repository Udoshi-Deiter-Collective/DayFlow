/** The rules of the People list in 019_messenger_people.sql, on a real database. */

import { randomBytes } from 'node:crypto';
import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runMigrations } from '../db/migrate.js';
import { createDbPool } from '../db/pool.js';
import { createPostgresRepository } from '../db/repository.js';
import { DEFAULT_SAFETY } from './config.js';
import { createPostgresSafetyStore } from './postgres-safety-store.js';

const MIGRATE_URL = process.env['TEST_DATABASE_MIGRATE_URL'];
const APP_URL = process.env['TEST_DATABASE_APP_URL'];

describe.skipIf(!MIGRATE_URL || !APP_URL)('the People list on Postgres', () => {
  let owner: Pool;
  let app: Pool;
  const accounts: string[] = [];

  beforeAll(async () => {
    owner = createDbPool(MIGRATE_URL ?? '');
    app = createDbPool(APP_URL ?? '');
    await runMigrations(owner);
  });
  afterAll(async () => {
    await owner.query('DELETE FROM accounts WHERE id = ANY($1)', [accounts]);
    await Promise.all([owner.end(), app.end()]);
  });

  const settings = { ...DEFAULT_SAFETY, minorsEnabled: true };
  const store = () => createPostgresSafetyStore(app, settings);
  const person = async (name: string, band: '16-17' | '18+' = '18+'): Promise<string> => {
    const id = `acct_people_${randomBytes(8).toString('hex')}`;
    accounts.push(id);
    await createPostgresRepository(app).createAccount({
      id,
      email: `${id}@example.test`,
      displayName: 'Account',
      emailVerifiedAt: null,
      wrappedDek: randomBytes(48),
    });
    expect(await store().setProfile(id, { ageBand: band, displayName: name })).toBe('set');
    return id;
  };
  const seenBy = async (who: string) =>
    (await store().listPeople(who))
      .filter((p) => accounts.includes(p.accountId))
      .map((p) => p.displayName)
      .sort();
  const rowFor = async (who: string, other: string) => {
    const row = (await store().listPeople(who)).find((p) => p.accountId === other);
    if (!row) throw new Error('not listed');
    return row;
  };

  it('keeps the visibility rules, and takes a request to a contact', async () => {
    const [ann, bob, cat, late, kid] = [
      await person('Ann'),
      await person('Bob'),
      await person('Cat'),
      await person('Late'),
      await person('Kid', '16-17'),
    ];
    for (const who of [ann, bob, cat]) expect(await store().joinPeople(who)).toBe(true);
    expect(await store().joinPeople(kid)).toBe(false);
    expect(await store().peopleAccess(kid)).toBe('refused');
    expect(await store().peopleAccess(late)).toBe('notice');
    expect(await seenBy(late)).toEqual([]);
    expect(await seenBy(kid)).toEqual([]);
    expect(await seenBy(ann)).toEqual(['Bob', 'Cat']);

    const bobRow = await rowFor(ann, bob);
    const contactId = await store().requestPerson(ann, bobRow.listingId);
    expect(contactId).not.toBeNull();
    expect(await store().requestPerson(ann, bobRow.listingId)).toBeNull();
    expect((await rowFor(bob, ann)).contact).toMatchObject({ isMineToAnswer: true });
    expect(await store().answerRequest(bob, contactId ?? '', true)).toBe(true);
    expect((await rowFor(ann, bob)).contact?.localpart).toBeTruthy();

    const catRow = await rowFor(ann, cat);
    const asked = await store().requestPerson(ann, catRow.listingId);
    await store().answerRequest(cat, asked ?? '', false);
    expect(await store().requestPerson(ann, catRow.listingId)).toBeNull();

    await store().block(bob, { contactId: contactId ?? '' });
    expect(await seenBy(ann)).toEqual(['Cat']);
    expect(await seenBy(bob)).toEqual(['Cat']);
    expect(await store().requestPerson(ann, bobRow.listingId)).toBeNull();
  });

  it('lets a person leave the list, and only themselves', async () => {
    const [dee, eve] = [await person('Dee'), await person('Eve')];
    for (const who of [dee, eve]) await store().joinPeople(who);
    await store().leavePeople(dee);
    expect(await store().peopleAccess(dee)).toBe('notice');
    expect(await seenBy(eve)).not.toContain('Dee');
    expect(await seenBy(eve)).not.toHaveLength(0);
    await store().leavePeople(dee);
  });

  it('gives the relay role no way to the tables', async () => {
    for (const table of ['messenger_listings', 'messenger_people_requests']) {
      await expect(app.query(`SELECT 1 FROM ${table}`)).rejects.toMatchObject({ code: '42501' });
    }
  });
});
