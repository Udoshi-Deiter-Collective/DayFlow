import { Writable } from 'node:stream';
import type { InjectOptions } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { newMatrixIdentifiers } from './identifiers.js';
import type { ReportStore } from './report-store.js';
import { maxReportBytes, openReport } from './reports.js';
import { createMessengerHarness, type MessengerHarness, type SignedIn } from './test-harness.js';

const PATH = '/v1/messenger/reports';
const EMAIL = 'person@example.test';
const CANARY = 'canary-2f9c41';

let h: MessengerHarness;
afterEach(() => h.app.close());

const serverName = (): string => {
  if (!h.config.messenger) throw new Error('no messenger configuration');
  return h.config.messenger.serverName;
};
const userId = (localpart = newMatrixIdentifiers().localpart): string =>
  `@${localpart}:${serverName()}`;
const body = (changes: object = {}) => ({
  reportedUserId: userId(),
  category: 'threat',
  reason: `Reason ${CANARY}`,
  messages: [
    {
      eventId: `$${'b'.repeat(43)}`,
      senderId: userId(),
      sentAt: '2026-12-01T10:00:00.000Z',
      text: `Text "${CANARY}" é 🙂`,
    },
  ],
  ...changes,
});

let requests = 0;
/** Each from another address, because the route is limited by address. */
const send = (
  who: SignedIn | null,
  payload: InjectOptions['payload'] = body(),
  headers: Record<string, string> = {},
) => {
  requests += 1;
  return h.app.inject({
    method: 'POST',
    url: PATH,
    remoteAddress: `10.3.${Math.floor(requests / 250)}.${(requests % 250) + 1}`,
    headers: {
      'content-type': 'application/json',
      ...(who ? { authorization: `Bearer ${who.accessToken}` } : {}),
      ...headers,
    },
    payload,
  });
};
const stored = () => [...h.reportData.reports.values()];
/** The only report there is, through the admin pages' own route. */
const readAsAdmin = async (): Promise<unknown> => {
  const headers = { cookie: await h.signInAdmin() };
  const [row] = stored();
  const url = `/v1/admin/messenger/reports/${row?.id}/read`;
  const res = await h.app.inject({ method: 'POST', url, headers });
  expect(res.statusCode).toBe(200);
  expect(res.headers['content-type']).toContain('application/json');
  return res.json().report;
};

describe('reporting a person', () => {
  it('does not exist while the flag is off', async () => {
    h = await createMessengerHarness({ isEnabled: false });
    const who = await h.signIn(EMAIL);
    for (const res of [await send(who, '{}'), await send(null, '{}'), await send(who, '{')]) {
      expect(res.statusCode).toBe(404);
      expect(res.json().error.code).toBe('NOT_FOUND');
    }
  });

  it('stores nothing for an account that is not on the list', async () => {
    h = await createMessengerHarness();
    const listed = await h.signIn(EMAIL);
    const other = await h.signIn('other@example.test');
    h = await h.restart({ DAYFLOW_MESSENGER_ACCOUNTS: listed.accountId });
    const refused = await send(other);
    expect(refused.statusCode).toBe(403);
    expect(refused.json().error.code).toBe('MESSENGER_NOT_AVAILABLE');
    expect(stored()).toHaveLength(0);
    expect((await send(listed)).statusCode).toBe(202);
  });

  it('needs a signed-in, approved device', async () => {
    h = await createMessengerHarness();
    await h.signIn(EMAIL);
    const pending = await h.signIn(EMAIL);
    expect((await send(null)).statusCode).toBe(401);
    expect((await send(null, '{')).statusCode).toBe(401);
    expect((await send(pending)).statusCode).toBe(403);
    expect(stored()).toEqual([]);
  });

  it('stores what was sent byte for byte, encrypted, and adds only the fields of the row', async () => {
    h = await createMessengerHarness();
    const who = await h.signIn(EMAIL);
    const reported = await h.signIn('other@example.test');
    const { userId: reportedUserId } = await h.openSession(reported);
    const asked = h.fake.requests.length;
    const sent = JSON.stringify(body({ reportedUserId }));

    const res = await send(who, sent);
    expect(res.statusCode).toBe(202);
    expect(res.body).toBe('{"ok":true}');
    expect(res.headers['cache-control']).toBe('no-store');
    const [row, ...rest] = stored();
    if (!row) throw new Error('no report');
    expect(rest).toEqual([]);
    const { id, ciphertext, ...fields } = row;
    expect(fields).toEqual({
      reporterAccountId: who.accountId,
      reportedAccountId: reported.accountId,
      category: 'threat',
      messageCount: 1,
      createdAt: expect.any(Number),
      closedAt: null,
      holdUntil: null,
    });
    expect(openReport(h.config.masterKey, id, ciphertext).equals(Buffer.from(sent))).toBe(true);
    expect(ciphertext.includes(CANARY)).toBe(false);
    expect(() => openReport(h.config.masterKey, 'another', ciphertext)).toThrow();
    // Nothing was asked of Synapse.
    expect(h.fake.requests.length).toBe(asked);
  });

  it('answers the same whether or not the reported name exists, and tells the person nothing', async () => {
    h = await createMessengerHarness();
    const [who, reported] = [await h.signIn(EMAIL), await h.signIn('other@example.test')];
    const { userId: known } = await h.openSession(reported);
    const headers = { authorization: `Bearer ${reported.accessToken}` };
    const seen = async () => {
      const answers = [];
      for (const path of [
        ...['messenger/profile', 'messenger/contacts', 'messenger/blocks'],
        ...['account', 'account/audit'],
      ]) {
        const res = await h.app.inject({ url: `/v1/${path}`, headers });
        expect(res.statusCode, path).toBe(200);
        answers.push(res.json());
      }
      return answers;
    };
    const before = await seen();
    const answers = [];
    for (const reportedUserId of [known, userId(), userId()]) {
      const res = await send(who, body({ reportedUserId }));
      const { date: _, ...others } = res.headers;
      answers.push(JSON.stringify([res.statusCode, res.body, others]));
    }
    expect(new Set(answers).size).toBe(1);
    expect(await seen()).toEqual(before);
    const exported = await h.app.inject({ method: 'POST', url: '/v1/account/export', headers });
    expect(exported.statusCode).toBe(200);
    expect(exported.body).not.toMatch(/report/i);
    expect((await h.requestSession(reported)).statusCode).toBe(200);
  });

  it('takes a report from someone who may not send messages', async () => {
    h = await createMessengerHarness();
    const unset = await h.signIn(EMAIL, { ageBand: null });
    const reviewed = await h.signIn('other@example.test');
    await h.safety.requireReview(reviewed.accountId);
    for (const who of [unset, reviewed]) expect((await send(who)).statusCode).toBe(202);
  });

  it('refuses the eleventh in a day', async () => {
    h = await createMessengerHarness();
    const who = await h.signIn(EMAIL);
    for (let i = 0; i < 10; i += 1) expect((await send(who)).statusCode).toBe(202);
    const res = await send(who);
    expect(res.statusCode).toBe(429);
    expect(res.json().error.code).toBe('MESSENGER_REPORT_LIMIT');
    expect(stored()).toHaveLength(10);
    h.letTimePass(25 * 3_600_000);
    expect((await send(who)).statusCode).toBe(202);
  });

  it('takes five requests a minute from one address', async () => {
    h = await createMessengerHarness();
    const statuses = [];
    for (let i = 0; i < 6; i += 1) {
      const res = await h.app.inject({ method: 'POST', url: PATH, payload: {} });
      statuses.push(res.statusCode);
    }
    expect(statuses).toEqual([401, 401, 401, 401, 401, 429]);
  });

  it.each<readonly [string, string]>([
    ['three bytes', '\u6f22'],
    ['four bytes for two', '\u{1f600}'],
    ['six bytes', '\u0001'],
  ])('takes and shows 50 of the longest messages, in characters of %s', async (_name, char) => {
    h = await createMessengerHarness();
    const who = await h.signIn(EMAIL);
    const [message] = body().messages;
    const text = char.repeat(8192 / char.length);
    expect(text).toHaveLength(8192);
    const sent = body({
      reason: char.repeat(1000 / char.length),
      messages: Array.from({ length: 50 }, () => ({ ...message, text, isShortened: true })),
    });
    expect((await send(who, sent)).statusCode).toBe(202);
    expect(await readAsAdmin()).toEqual(sent);
  });

  it('takes a message with a link to a file, and shows it as text', async () => {
    h = await createMessengerHarness();
    const who = await h.signIn(EMAIL);
    const [message] = body().messages;
    const text = 'Look at mxc://matrix.example.test/abc and https://example.test/x.png';
    const sent = body({ messages: [{ ...message, text }] });
    const asked = h.fake.requests.length;
    expect((await send(who, sent)).statusCode).toBe(202);
    expect(await readAsAdmin()).toEqual(sent);
    expect(h.fake.requests.length).toBe(asked);
  });

  it('says when the whole report is too large, and other routes keep their limit and parser', async () => {
    h = await createMessengerHarness();
    const who = await h.signIn(EMAIL);
    const sized = (bytes: number): string => `"${'x'.repeat(bytes - 2)}"`;
    const largest = maxReportBytes(serverName());
    const answers = [];
    for (const bytes of [largest, largest + 1]) {
      const res = await send(who, sized(bytes));
      answers.push([res.statusCode, res.json().error.code]);
      expect(res.headers['cache-control']).toBe('no-store');
    }
    expect(answers).toEqual([
      [400, 'INVALID_REQUEST'],
      [413, 'MESSENGER_REPORT_TOO_LARGE'],
    ]);
    expect(stored()).toEqual([]);

    const block = (payload: object) =>
      h.app.inject({
        method: 'POST',
        url: '/v1/messenger/blocks',
        headers: { authorization: `Bearer ${who.accessToken}` },
        payload,
      });
    expect((await block({ userId: 'x'.repeat(65 * 1024) })).statusCode).toBe(413);
    expect((await block({ userId: userId() })).statusCode).toBe(200);
  });

  it('refuses a body that is not exactly a report', async () => {
    h = await createMessengerHarness();
    const who = await h.signIn(EMAIL);
    const good = JSON.stringify(body());
    for (const payload of [
      '',
      '{',
      ` ${good}`,
      good.replace('{', '{"reason":"another",'),
      JSON.stringify(body({ file: 'x' })),
      JSON.stringify(body({ reason: '' })),
      JSON.stringify(body({ reportedUserId: `@${newMatrixIdentifiers().localpart}:other.test` })),
    ]) {
      const res = await send(who, payload);
      expect([res.statusCode, res.json().error.code]).toEqual([400, 'INVALID_REQUEST']);
    }
    for (const type of ['text/plain', 'application/x-www-form-urlencoded']) {
      expect((await send(who, good, { 'content-type': type })).statusCode).toBe(415);
    }
    expect(stored()).toEqual([]);
  });
});

describe('the text of a report', () => {
  it('reaches no log, request record or audit entry, whatever happens', async () => {
    const log: string[] = [];
    let isBroken = false;
    const failing = (store: ReportStore): ReportStore => ({
      ...store,
      submit: async (accountId, report) => {
        // As Postgres and a careless library would put it.
        if (isBroken) {
          throw Object.assign(new Error(`failed for ${CANARY}`), {
            code: '23514',
            detail: `Failing row contains (${CANARY})`,
          });
        }
        return store.submit(accountId, report);
      },
    });
    h = await createMessengerHarness({
      env: { LOG_LEVEL: 'trace', DAYFLOW_MESSENGER_REPORTS_PER_DAY: '1' },
      wrapReports: failing,
      options: {
        logDestination: new Writable({
          write(chunk, _encoding, done) {
            log.push(String(chunk));
            done();
          },
        }),
      },
    });
    const who = await h.signIn(EMAIL);
    const statuses: number[] = [];
    const attempt = async (...args: Parameters<typeof send>): Promise<void> => {
      const res = await send(...args);
      expect(res.body).not.toContain(CANARY);
      statuses.push(res.statusCode);
    };
    const good = JSON.stringify(body());
    await attempt(who, good);
    await attempt(who, good); // over the limit
    await attempt(null, good);
    await attempt(who, good.slice(0, -5));
    await attempt(who, good.replace(CANARY, `${CANARY}\u0001`));
    await attempt(who, JSON.stringify(body({ [CANARY]: CANARY })));
    await attempt(who, good, { 'content-type': 'text/plain' });
    await attempt(who, JSON.stringify(body({ reason: CANARY.repeat(200_000) })));
    isBroken = true;
    await attempt(who, good);
    expect(statuses).toEqual([202, 429, 401, 400, 400, 400, 415, 413, 500]);

    const cookie = await h.signInAdmin();
    const shown = await h.app.inject({ url: '/v1/admin/logs/http', headers: { cookie } });
    await h.app.close(); // writes the request records
    const records = await h.adminRepo.queryHttpLogs({ limit: 500 });
    const audits = await h.adminRepo.listAdminAudit({});
    const text = log.join('');
    expect(text).toContain('Messenger request failed');
    expect(text).toContain('/v1/auth/email/verify');
    expect(records.items.length).toBeGreaterThan(0);
    for (const where of [text, shown.body, JSON.stringify(records), JSON.stringify(audits)]) {
      expect(where).not.toContain(CANARY);
      // Nor does the everyday log show that someone sent a report.
      expect(where).not.toContain(PATH);
    }
  });
});
