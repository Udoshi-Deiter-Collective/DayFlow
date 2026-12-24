import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { newMatrixIdentifiers } from '../src/messenger/identifiers.js';
import { openReport } from '../src/messenger/reports.js';
import { createLiveRelay, eventually, type LiveRelay, type Person } from './relay-harness.js';
import { compose } from './support.js';

/** Reports through the API, on the real database and with the relay's own role. */

const CANARY = 'canary-5b3a96';
const DAY = 86_400_000;

let relay: LiveRelay;
let admin: string;
beforeAll(async () => {
  relay = await createLiveRelay({ LOG_LEVEL: 'trace' });
  admin = await relay.signInAdmin();
});
afterAll(() => relay.close());

const report = (who: Person, reportedUserId: string, changes: object = {}) => {
  const sent = JSON.stringify({
    reportedUserId,
    category: 'child_safety',
    reason: `Reason ${CANARY}`,
    messages: [
      {
        eventId: `$${'d'.repeat(43)}`,
        senderId: reportedUserId,
        sentAt: '2026-12-01T10:00:00.000Z',
        text: `Text "${CANARY}" é 🙂`,
      },
    ],
    ...changes,
  });
  const answer = relay.app.inject({
    method: 'POST',
    url: '/v1/messenger/reports',
    remoteAddress: who.remoteAddress,
    headers: { authorization: `Bearer ${who.accessToken}`, 'content-type': 'application/json' },
    payload: sent,
  });
  return { sent, answer };
};
const asAdmin = (method: 'GET' | 'POST' | 'PUT', path: string, payload?: object) =>
  relay.app.inject({
    method,
    url: `/v1/admin/messenger/reports${path}`,
    headers: { cookie: admin },
    ...(payload ? { payload } : {}),
  });
const rowOf = async (reporter: Person) => {
  const res = await relay.owner.query<{
    id: string;
    reported_account_id: string | null;
    ciphertext: Buffer;
  }>('SELECT * FROM messenger_reports WHERE reporter_account_id = $1', [reporter.accountId]);
  const [row] = res.rows;
  if (!row || res.rows.length !== 1) throw new Error(`${res.rows.length} reports`);
  return row;
};
const accessesOf = async (id: string): Promise<readonly string[]> => {
  const res = await relay.owner.query<{ action: string }>(
    'SELECT action FROM messenger_report_access WHERE report_id = $1 ORDER BY id',
    [id],
  );
  return res.rows.map((r) => r.action);
};

describe('a report', () => {
  let reporter: Person;
  let id: string;
  let sent: string;

  it('is stored byte for byte and encrypted, about the right account', async () => {
    reporter = await relay.signIn();
    const reported = await relay.signIn();
    const { userId } = await relay.openSession(reported);
    const known = report(reporter, userId);
    const unknown = report(
      await relay.signIn(),
      `@${newMatrixIdentifiers().localpart}:${userId.split(':').slice(1).join(':')}`,
    );
    const [a, b] = [await known.answer, await unknown.answer];
    expect([a.statusCode, a.body]).toEqual([202, '{"ok":true}']);
    expect([b.statusCode, b.body]).toEqual([a.statusCode, a.body]);

    const row = await rowOf(reporter);
    expect(row.reported_account_id).toBe(reported.accountId);
    expect(row.ciphertext.includes(CANARY)).toBe(false);
    const opened = openReport(relay.masterKey, row.id, row.ciphertext);
    expect(opened.equals(Buffer.from(known.sent))).toBe(true);
    id = row.id;
    sent = known.sent;
  });

  it('is listed without content, and each read leaves one record', async () => {
    const listed = await asAdmin('GET', '');
    expect(listed.json().reports).toContainEqual(expect.objectContaining({ id }));
    expect(listed.body).not.toContain(CANARY);
    expect(await accessesOf(id)).toEqual([]);
    const read = await asAdmin('POST', `/${id}/read`);
    expect(read.json()).toMatchObject({ report: JSON.parse(sent), isVerified: false });
    expect(await accessesOf(id)).toEqual(['read']);
    expect((await asAdmin('POST', '/01ARZ3NDEKTSV4RRFFQ69G5FAV/read')).statusCode).toBe(404);
  });

  it('can be as large as the form allows, with links to files in it (D-57)', async () => {
    const [who, reported] = [await relay.signIn(), await relay.signIn()];
    const { userId } = await relay.openSession(reported);
    const link = `mxc://localhost/abc ${CANARY} `;
    const { sent: large, answer } = report(who, userId, {
      messages: Array.from({ length: 50 }, () => ({
        eventId: `$${'d'.repeat(43)}`,
        senderId: userId,
        sentAt: '2026-12-01T10:00:00.000Z',
        text: link + '漢'.repeat(8192 - link.length),
        isShortened: true,
      })),
    });
    expect((await answer).statusCode).toBe(202);
    const read = await asAdmin('POST', `/${(await rowOf(who)).id}/read`);
    expect(read.json().report).toEqual(JSON.parse(large));
  });

  it('is not shown when the record cannot be written', async () => {
    const constraint = 'messenger_test_refuse';
    await relay.owner.query(
      `ALTER TABLE messenger_report_access
       ADD CONSTRAINT ${constraint} CHECK (report_id = '') NOT VALID`,
    );
    try {
      const res = await asAdmin('POST', `/${id}/read`);
      expect(res.statusCode).toBe(500);
      expect(res.body).not.toContain(CANARY);
    } finally {
      await relay.owner.query(`ALTER TABLE messenger_report_access DROP CONSTRAINT ${constraint}`);
    }
    expect(await accessesOf(id)).toEqual(['read']);
  });

  it('survives the start of a relay under a hold, and not after the release', async () => {
    const until = new Date(Date.now() + 30 * DAY).toISOString();
    expect((await asAdmin('POST', `/${id}/close`)).statusCode).toBe(200);
    expect((await asAdmin('PUT', `/${id}/hold`, { until })).statusCode).toBe(200);
    await relay.owner.query(
      "UPDATE messenger_reports SET closed_at = NOW() - INTERVAL '181 days' WHERE id = $1",
      [id],
    );
    const purged = 'Old messenger reports deleted';
    const startAnother = async (): Promise<void> => {
      const another = await createLiveRelay();
      await eventually(async () => another.logText().includes(purged)).finally(another.close);
    };
    await startAnother();
    expect((await rowOf(reporter)).id).toBe(id);
    expect((await asAdmin('PUT', `/${id}/hold`, { until: null })).statusCode).toBe(200);
    await startAnother();
    await expect(rowOf(reporter)).rejects.toThrow('0 reports');
    expect(await accessesOf(id)).toEqual(['read', 'close', 'hold', 'release']);
  });
});

// Last, so that the logs hold everything above.
describe('the text of a report', () => {
  it('is in no log and in no table', async () => {
    const res = await relay.app.inject({
      url: '/v1/admin/logs/http', // also writes the waiting request records
      headers: { cookie: admin },
    });
    expect(res.statusCode).toBe(200);
    const log = relay.logText();
    expect(log).toContain('Messenger request failed');
    expect(log).not.toContain(CANARY);
    const serverLog = await compose('logs', '--no-color', 'postgres', 'synapse');
    // The database logs the refused record with its statement.
    expect(serverLog).toContain('messenger_test_refuse');
    expect(serverLog).not.toContain(CANARY);

    const tables = await relay.owner.query<{ name: string }>(
      "SELECT tablename AS name FROM pg_tables WHERE schemaname = 'public'",
    );
    expect(tables.rows.map((t) => t.name)).toContain('http_request_logs');
    for (const { name } of tables.rows) {
      const found = await relay.owner.query(
        `SELECT 1 FROM ${name} t WHERE t::text LIKE '%' || $1 || '%'
           OR t::text LIKE '%' || encode(convert_to($1, 'UTF8'), 'hex') || '%' LIMIT 1`,
        [CANARY],
      );
      expect(found.rows, name).toEqual([]);
    }
    const records = await relay.owner.query(
      "SELECT 1 FROM http_request_logs WHERE route = '/v1/messenger/reports'",
    );
    expect(records.rows).toEqual([]);
  });
});
