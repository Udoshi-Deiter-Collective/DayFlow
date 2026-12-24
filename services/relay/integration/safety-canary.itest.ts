import { describe, expect, it } from 'vitest';
import { type Member, synapseLog, useRealRelay } from './real-relay.js';
import { as, at, contentsOf, send, sharedRoom, V3 } from './rooms.js';
import { compose, encryptedEvent, type Json, matrix, text } from './support.js';

/**
 * Three texts that must not travel: a report's, an encrypted message's and the name of an account.
 * Both databases are dumped whole, so a new table or column is searched too.
 */

const relay = useRealRelay();
const { api, asAdmin, connect, newMember } = relay;

const dumpOf = (service: string, user: string): Promise<string> =>
  compose('exec', '-T', service, 'pg_dump', '-U', user, '-d', user);
const relayDump = () => dumpOf('postgres', 'dayflow');
const synapseDump = () => dumpOf('synapse-postgres', 'synapse');
const databaseLogs = () => compose('logs', '--no-color', 'postgres', 'synapse-postgres');

/** As written, as hex, which is how a dump shows bytes, and as base64 at each of three offsets. */
const formsOf = (value: string): readonly string[] => {
  const bytes = Buffer.from(value);
  const inBase64 = [0, 1, 2].map((offset) =>
    Buffer.concat([Buffer.alloc(offset), bytes])
      .toString('base64')
      // The characters at the ends also depend on the neighbors.
      .slice(offset === 0 ? 0 : 4, -4),
  );
  return [value, bytes.toString('hex'), ...inBase64];
};
const foundIn = (place: string, value: string): readonly string[] => {
  const haystack = place.toLowerCase();
  return formsOf(value).filter((form) => haystack.includes(form.toLowerCase()));
};

const twoContacts = async (): Promise<readonly [Member, Member, string]> => {
  const [ann, ben] = [await newMember({ name: 'Ann' }), await newMember({ name: 'Ben' })];
  await connect(ann, ben);
  return [ann, ben, await sharedRoom('direct', ann, ben)];
};

describe('the search', () => {
  it('finds each form', () => {
    const value = 'canary-control-81c2f0';
    for (const offset of [0, 1, 2, 3]) {
      const wrapped = Buffer.from(`${'x'.repeat(offset)}${value}yyy`);
      expect(foundIn(wrapped.toString('base64'), value)).not.toEqual([]);
      expect(foundIn(wrapped.toString('hex'), value)).not.toEqual([]);
    }
  });
});

describe('the text of a report', () => {
  it('is only where an administrator opens it, and that leaves a record', async () => {
    const canary = 'canary-report-6e01d9b7';
    const [ann, ben] = await twoContacts();
    const report = {
      reportedUserId: ben.userId,
      category: 'harassment',
      reason: `Because ${canary}`,
      messages: [
        {
          eventId: `$${'e'.repeat(43)}`,
          senderId: ben.userId,
          sentAt: '2026-12-01T10:00:00.000Z',
          text: `He wrote ${canary}`,
        },
      ],
    };
    const sent = await api(ann.person, 'POST', 'messenger/reports', report);
    expect([sent.status, sent.json]).toEqual([202, { ok: true }]);

    const { owner, pool } = relay.live();
    const stored = await owner.query<{ id: string }>(
      'SELECT id FROM messenger_reports WHERE reporter_account_id = $1',
      [ann.person.accountId],
    );
    expect(stored.rows).toHaveLength(1);
    const id = stored.rows[0]?.id ?? '';
    const records = async () =>
      (
        await owner.query<{ action: string; admin_username: string }>(
          'SELECT action, admin_username FROM messenger_report_access WHERE report_id = $1',
          [id],
        )
      ).rows;
    const listed = await asAdmin('GET', 'messenger/reports');
    expect(JSON.stringify(listed.json)).toContain(id);
    expect(JSON.stringify(listed.json)).not.toContain(canary);
    expect(await records()).toEqual([]);
    const read = await asAdmin('POST', `messenger/reports/${id}/read`);
    expect(read.json).toMatchObject({ report, isVerified: false });
    expect(await records()).toEqual([{ action: 'read', admin_username: 'admin' }]);

    // Also the request log, which the relay writes when an administrator looks at it.
    expect((await asAdmin('GET', 'logs/http')).status).toBe(200);
    const dump = await relayDump();
    expect(dump).toContain(id); // the search can find what is there
    expect(foundIn(dump, canary)).toEqual([]);
    const other = await synapseDump();
    expect(other).toContain(ben.localpart);
    expect(foundIn(other, canary)).toEqual([]);
    const log = await relay.log();
    expect(log).toContain('DayFlow relay listening');
    for (const place of [log, await synapseLog(), await databaseLogs()]) {
      expect(foundIn(place, canary)).toEqual([]);
    }

    for (const sql of [
      'SELECT * FROM messenger_reports',
      'SELECT ciphertext FROM messenger_reports',
      'SELECT * FROM messenger_report_access',
    ]) {
      await expect(pool.query(sql), sql).rejects.toMatchObject({ code: '42501' });
    }
  });
});

describe('an encrypted message', () => {
  it('stays on Synapse: the relay neither stores nor logs it', async () => {
    const canary = 'canary-message-c4d28a55';
    const [ann, ben, roomId] = await twoContacts();
    const content: Json = { ...encryptedEvent(), ciphertext: canary };
    expect((await send(ann, roomId, 'm.room.encrypted', content)).status).toBe(200);
    expect(JSON.stringify(await contentsOf(ben, roomId))).toContain(canary);

    expect(foundIn(await synapseDump(), canary)).toContain(canary);
    expect((await asAdmin('GET', 'logs/http')).status).toBe(200);
    const dump = await relayDump();
    expect(dump).toContain(ann.localpart);
    expect(foundIn(dump, canary)).toEqual([]);
    expect(foundIn(dump, roomId)).toEqual([]);
    for (const place of [await relay.log(), await synapseLog(), await databaseLogs()]) {
      expect(foundIn(place, canary)).toEqual([]);
    }
  });
});

describe('the name of the account', () => {
  it('reaches neither the other person nor Synapse', async () => {
    const canary = 'Canary Wilhelmina 7f3b';
    const [ann, ben] = [await newMember({ name: 'Ann' }), await newMember({ name: 'Ben' })];
    const renamed = await api(ann.person, 'PATCH', 'account', { displayName: canary });
    expect(renamed.status).toBe(200);
    expect(JSON.stringify((await api(ann.person, 'GET', 'account')).json)).toContain(canary);

    // From the request on, through every answer that shows Ben something of Ann.
    const seen: unknown[] = [];
    const look = async () => {
      for (const path of ['contacts', 'blocks', 'invites']) {
        seen.push((await api(ben.person, 'GET', `messenger/${path}`)).json);
      }
    };
    const redeemed = await relay.redeem(ben.person, await relay.invite(ann.person, 'link'));
    seen.push(redeemed.json);
    await look();
    const contactId = text(redeemed.json['contactId']);
    const accept = `messenger/contacts/${contactId}/accept`;
    expect((await api(ann.person, 'POST', accept)).status).toBe(200);
    await look();
    const roomId = await sharedRoom('direct', ann, ben);
    seen.push(await contentsOf(ben, roomId));
    for (const path of ['sync?timeout=0&full_state=true', `profile/${at(ann.userId)}`]) {
      const { status, json } = await as(ben, 'GET', `${V3}/${path}`);
      expect(status).toBe(200);
      seen.push(json);
    }
    const keys = { device_keys: { [ann.userId]: [] } };
    seen.push((await matrix('POST', `${V3}/keys/query`, { token: ben.token, body: keys })).json);
    await api(ben.person, 'POST', 'messenger/blocks', { contactId });
    await look();

    const all = JSON.stringify(seen);
    expect(all).toContain('"displayName":"Ann"');
    expect(all).toContain(ann.userId);
    for (const secret of [canary, ann.person.email, ann.person.accountId]) {
      expect(foundIn(all, secret), secret).toEqual([]);
    }
    const dump = await synapseDump();
    expect(dump).toContain(ann.localpart);
    for (const secret of [canary, ann.person.email, ann.person.accountId]) {
      expect(foundIn(dump, secret), secret).toEqual([]);
    }
    expect(foundIn(await relayDump(), canary)).toContain(canary);
  });
});
