import { Writable } from 'node:stream';
import type { InjectOptions, LightMyRequestResponse } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MESSENGER_ADMIN_ROUTES } from './admin-routes.js';
import { newMatrixIdentifiers } from './identifiers.js';
import type { AgeBand } from './pair-rules.js';
import type { ReportStore } from './report-store.js';
import { createMessengerHarness, type MessengerHarness, type SignedIn } from './test-harness.js';

const MINORS_ON = { DAYFLOW_MESSENGER_MINORS_ENABLED: '1' };
const EMAIL = 'person@example.test';

let h: MessengerHarness;
afterEach(() => h.app.close());

const reviews = (headers: Record<string, string>) =>
  h.app.inject({ url: '/v1/admin/messenger/age-band-reviews', headers });
const setBand = (
  accountId: string,
  headers: Record<string, string>,
  payload: InjectOptions['payload'] = { ageBand: '18+' },
): Promise<LightMyRequestResponse> =>
  h.app.inject({
    method: 'PUT',
    url: `/v1/admin/messenger/accounts/${accountId}/age-band`,
    headers,
    payload,
  });
const audits = async () =>
  (await h.adminRepo.listAdminAudit({ action: 'messenger.age_band.set' })).items;
const bearer = (who: SignedIn) => ({ authorization: `Bearer ${who.accessToken}` });
const becomeYounger = (who: SignedIn) =>
  h.app.inject({
    method: 'PUT',
    url: '/v1/messenger/profile',
    headers: bearer(who),
    payload: { ageBand: '16-17', displayName: 'Pat' },
  });

describe('the review of age bands', () => {
  it('does not exist while the flag is off, also for an admin', async () => {
    h = await createMessengerHarness({ isEnabled: false });
    const cookie = await h.signInAdmin();
    expect(MESSENGER_ADMIN_ROUTES).toHaveLength(8);
    for (const [method, url] of MESSENGER_ADMIN_ROUTES) {
      for (const headers of [{ cookie }, {}]) {
        const res = await h.app.inject({ method, url, headers });
        expect(res.statusCode).toBe(404);
        expect(res.json().error.code).toBe('NOT_FOUND');
      }
    }
  });

  it('is for admins only', async () => {
    h = await createMessengerHarness();
    const who = await h.signIn(EMAIL);
    for (const headers of [
      {},
      bearer(who),
      { cookie: 'df_admin_session=not-a-real-session-token' },
    ]) {
      for (const res of [await reviews(headers), await setBand(who.accountId, headers)]) {
        expect(res.statusCode).toBe(401);
        expect(res.headers['cache-control']).toBe('no-store');
      }
    }
    expect(await audits()).toEqual([]);
  });

  it.each<readonly [AgeBand, Record<string, string>, number]>([
    ['16-17', MINORS_ON, 200],
    ['16-17', {}, 403],
    ['18+', {}, 200],
  ])('ends with the band %s, settings %j, and a session gives %i', async (ageBand, env, status) => {
    h = await createMessengerHarness({ env });
    const cookie = await h.signInAdmin();
    const who = await h.signIn(EMAIL);
    expect((await becomeYounger(who)).json()).toMatchObject({ isReviewPending: true });
    expect((await reviews({ cookie })).json()).toEqual({
      reviews: [
        {
          accountId: who.accountId,
          displayName: 'Pat',
          ageBand: '16-17',
          previousBand: '18+',
          reviewSince: expect.any(String),
        },
      ],
    });

    const res = await setBand(who.accountId, { cookie }, { ageBand });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true });
    expect((await reviews({ cookie })).json()).toEqual({ reviews: [] });
    expect((await h.requestSession(who)).statusCode).toBe(status);
    expect(await audits()).toEqual([
      {
        id: expect.any(String),
        adminUsername: 'admin',
        sessionId: expect.any(String),
        action: 'messenger.age_band.set',
        targetType: 'account',
        targetId: who.accountId,
        details: { ageBand },
        ipHash: expect.stringMatching(/^[0-9a-f]{64}$/),
        createdAt: expect.any(String),
      },
    ]);
    expect(h.bandChanges().at(-1)).toEqual({
      accountId: who.accountId,
      oldBand: '16-17',
      newBand: ageBand,
      adminUsername: 'admin',
    });
  });

  it('lists an account after an answer under 13 without the answer', async () => {
    h = await createMessengerHarness();
    const cookie = await h.signInAdmin();
    const who = await h.signIn(EMAIL, { messagingName: 'Pat' });
    await h.app.inject({
      method: 'PUT',
      url: '/v1/messenger/profile',
      headers: bearer(who),
      payload: { ageBand: 'under-13' },
    });
    expect((await reviews({ cookie })).json()).toEqual({
      reviews: [
        {
          accountId: who.accountId,
          displayName: 'Pat',
          ageBand: '18+',
          previousBand: null,
          reviewSince: expect.any(String),
        },
      ],
    });
    expect((await setBand(who.accountId, { cookie })).statusCode).toBe(200);
    expect((await h.requestSession(who)).statusCode).toBe(200);
  });

  it('ends sessions at once when the new band may not message', async () => {
    h = await createMessengerHarness();
    const cookie = await h.signInAdmin();
    const who = await h.signIn(EMAIL);
    const session = await h.openSession(who);
    expect((await setBand(who.accountId, { cookie }, { ageBand: '13-15' })).statusCode).toBe(200);
    // No timer runs here.
    await vi.waitFor(() => expect(h.fake.isLive(session.accessToken)).toBe(false));
  });

  it('finds no account without a band, and records nothing', async () => {
    h = await createMessengerHarness();
    const cookie = await h.signInAdmin();
    const unset = await h.signIn(EMAIL, { ageBand: null });
    const answers = new Set<string>();
    for (const id of [unset.accountId, '01ARZ3NDEKTSV4RRFFQ69G5FAV', '%00']) {
      const res = await setBand(id, { cookie });
      answers.add(`${res.statusCode} ${res.body}`);
    }
    expect([...answers]).toEqual(['404 {"error":{"code":"NOT_FOUND","message":"Not found."}}']);
    expect(await audits()).toEqual([]);
    expect(await h.safety.getProfile(unset.accountId)).toBeNull();
  });

  it.each([{}, { ageBand: 'under-13' }, { ageBand: null }, { ageBand: '18+', note: 'x' }, '{'])(
    'refuses the body %j',
    async (body) => {
      h = await createMessengerHarness();
      const headers = {
        cookie: await h.signInAdmin(),
        'content-type': 'application/json',
      };
      const who = await h.signIn(EMAIL);
      expect(
        (await setBand(who.accountId, headers, body as InjectOptions['payload'])).statusCode,
      ).toBe(400);
      expect(await audits()).toEqual([]);
    },
  );
});

describe('reports', () => {
  const CANARY = 'canary-81d7e0';
  const DAY = 86_400_000;
  const inDays = (days: number): string => new Date(Date.now() + days * DAY).toISOString();

  /** Sends a report and returns what was sent, with its ID. */
  const report = async (who: SignedIn, category = 'threat') => {
    const { serverName } = h.config.messenger ?? { serverName: '' };
    const userId = (): string => `@${newMatrixIdentifiers().localpart}:${serverName}`;
    const sent = {
      messages: [
        {
          text: `Text ${CANARY}`,
          eventId: `$${'c'.repeat(43)}`,
          senderId: userId(),
          sentAt: '2026-12-01T10:00:00.000Z',
        },
      ],
      reportedUserId: userId(),
      category,
      reason: `Reason ${CANARY}`,
    };
    const before = new Set(h.reportData.reports.keys());
    const res = await h.app.inject({
      method: 'POST',
      url: '/v1/messenger/reports',
      headers: bearer(who),
      payload: sent,
    });
    expect(res.statusCode).toBe(202);
    const id = [...h.reportData.reports.keys()].find((key) => !before.has(key)) ?? '';
    return { id, sent };
  };
  const list = (headers: Record<string, string>, query = '') =>
    h.app.inject({ url: `/v1/admin/messenger/reports${query}`, headers });
  const act = (
    headers: Record<string, string>,
    id: string,
    action: 'read' | 'close' | 'hold',
    payload?: object,
  ) =>
    h.app.inject({
      method: action === 'hold' ? 'PUT' : 'POST',
      url: `/v1/admin/messenger/reports/${id}/${action}`,
      headers,
      ...(payload ? { payload } : {}),
    });
  const reportAudits = async () =>
    (await h.adminRepo.listAdminAudit({ action: 'messenger.report' })).items.filter(
      (entry) => entry.action !== 'messenger.report.list',
    );

  it('are for admins only', async () => {
    h = await createMessengerHarness();
    const who = await h.signIn(EMAIL);
    const { id } = await report(who);
    for (const headers of [
      {},
      bearer(who),
      { cookie: 'df_admin_session=not-a-real-session-token' },
    ]) {
      for (const res of [
        await list(headers),
        await act(headers, id, 'read'),
        await act(headers, id, 'close'),
        await act(headers, id, 'hold', { until: inDays(1) }),
      ]) {
        expect(res.statusCode).toBe(401);
        expect(res.body).not.toContain(CANARY);
      }
    }
    expect(h.reportData.accesses).toEqual([]);
    expect(h.reportData.reports.get(id)).toMatchObject({ closedAt: null, holdUntil: null });
  });

  it('are listed without their content, child safety first', async () => {
    h = await createMessengerHarness();
    const headers = { cookie: await h.signInAdmin() };
    const who = await h.signIn(EMAIL);
    const [first, urgent, closed] = [
      await report(who),
      await report(who, 'child_safety'),
      await report(who),
    ];
    await act(headers, closed.id, 'close');
    const res = await list(headers);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.json().reports.map((r: { id: string }) => r.id)).toEqual([urgent.id, first.id]);
    expect(res.json().reports[1]).toEqual({
      id: first.id,
      reporterAccountId: who.accountId,
      reportedAccountId: null,
      category: 'threat',
      messageCount: 1,
      createdAt: expect.any(String),
      closedAt: null,
      legalHoldUntil: null,
    });
    expect((await list(headers, '?status=open')).body).toBe(res.body);
    expect((await list(headers, '?offset=1')).json().reports).toMatchObject([{ id: first.id }]);
    const listedClosed = await list(headers, '?status=closed');
    expect(listedClosed.json().reports).toMatchObject([
      { id: closed.id, closedAt: expect.any(String) },
    ]);
    for (const { body } of [res, listedClosed]) {
      expect(body).not.toContain(CANARY);
      expect(body).not.toMatch(/ciphertext|reason|text/i);
    }
    for (const query of ['?status=all', '?offset=-1', '?offset=x', '?reporter=me']) {
      expect((await list(headers, query)).statusCode).toBe(400);
    }
    // Looking at the list opens nothing.
    expect(h.reportData.accesses.map((a) => a.action)).toEqual(['close']);
  });

  it('are shown as sent and as unverified, with one access record for each time', async () => {
    h = await createMessengerHarness();
    const headers = { cookie: await h.signInAdmin() };
    const { id, sent } = await report(await h.signIn(EMAIL));
    const { accesses } = h.reportData;
    expect(accesses).toHaveLength(0);
    for (const count of [1, 2]) {
      const res = await act(headers, id, 'read');
      expect(res.statusCode).toBe(200);
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.json()).toEqual({
        report: sent,
        isVerified: false,
        notice: expect.stringContaining('has not checked'),
      });
      expect(accesses).toHaveLength(count);
      const access = accesses.at(-1);
      expect(access).toEqual({
        reportId: id,
        adminUsername: 'admin',
        adminSessionId: expect.stringMatching(/.+/),
        action: 'read',
        holdUntil: null,
      });
      const audited = await reportAudits();
      expect(audited).toHaveLength(count);
      expect(audited[0]).toMatchObject({
        adminUsername: 'admin',
        sessionId: access?.adminSessionId,
        action: 'messenger.report.read',
        targetId: id,
        details: {},
      });
    }
  });

  it('that do not exist leave no record', async () => {
    h = await createMessengerHarness();
    const headers = { cookie: await h.signInAdmin() };
    for (const id of ['01ARZ3NDEKTSV4RRFFQ69G5FAV', '%00']) {
      for (const res of [
        await act(headers, id, 'read'),
        await act(headers, id, 'close'),
        await act(headers, id, 'hold', { until: inDays(1) }),
        await act(headers, id, 'hold', { until: null }),
      ]) {
        expect(res.statusCode).toBe(404);
      }
    }
    expect(h.reportData.accesses).toEqual([]);
    expect(await reportAudits()).toEqual([]);
  });

  it('are closed, held and released, each with a record', async () => {
    h = await createMessengerHarness();
    const headers = { cookie: await h.signInAdmin() };
    const { id } = await report(await h.signIn(EMAIL));
    const row = async () => {
      const [open, closed] = [await list(headers), await list(headers, '?status=closed')];
      return [...open.json().reports, ...closed.json().reports][0];
    };
    const until = inDays(364);
    expect((await act(headers, id, 'hold', { until })).json()).toEqual({ ok: true });
    expect(await row()).toMatchObject({ closedAt: null, legalHoldUntil: until });
    expect((await act(headers, id, 'close')).json()).toEqual({ ok: true });
    expect(await row()).toMatchObject({ closedAt: expect.any(String), legalHoldUntil: until });
    expect((await act(headers, id, 'hold', { until: null })).json()).toEqual({ ok: true });
    expect(await row()).toMatchObject({ closedAt: expect.any(String), legalHoldUntil: null });
    expect(h.reportData.accesses.map((a) => [a.action, a.holdUntil])).toEqual([
      ['hold', until],
      ['close', null],
      ['release', null],
    ]);
    const audited = (await reportAudits()).map((a) => a.action);
    expect([...audited].sort()).toEqual(
      ['close', 'hold', 'release'].map((action) => `messenger.report.${action}`),
    );
  });

  it('are not held for a time that has passed, is too far away or is none', async () => {
    h = await createMessengerHarness();
    const headers = { cookie: await h.signInAdmin() };
    const { id } = await report(await h.signIn(EMAIL));
    for (const body of [
      ...[{ until: inDays(-1) }, { until: inDays(366) }, { until: 'later' }, { until: 5 }],
      ...[{}, { until: null, id: 'x' }, []],
    ]) {
      expect((await act(headers, id, 'hold', body)).statusCode).toBe(400);
    }
    expect(h.reportData.accesses).toEqual([]);
  });

  describe('when something fails', () => {
    const log: string[] = [];
    const start = (wrapReports: (store: ReportStore) => ReportStore) =>
      createMessengerHarness({
        env: { LOG_LEVEL: 'trace' },
        wrapReports,
        options: {
          logDestination: new Writable({
            write(chunk, _encoding, done) {
              log.push(String(chunk));
              done();
            },
          }),
        },
      });
    const expectError = (res: LightMyRequestResponse): void => {
      expect(res.statusCode).toBe(500);
      expect(res.json()).toEqual({
        error: { code: 'INTERNAL_ERROR', message: 'An unexpected error occurred.' },
      });
      expect(log.join('')).toContain('Messenger request failed');
      expect(log.join('')).not.toContain(CANARY);
    };

    it('give no content without an access record', async () => {
      h = await start((store) => ({
        ...store,
        read: async () => {
          throw new Error(`no record for ${CANARY}`);
        },
      }));
      const headers = { cookie: await h.signInAdmin() };
      const { id } = await report(await h.signIn(EMAIL));
      expectError(await act(headers, id, 'read'));
    });

    it('give no content without the entry in the admin audit', async () => {
      h = await start((store) => store);
      const headers = { cookie: await h.signInAdmin() };
      const { id } = await report(await h.signIn(EMAIL));
      const append = vi.spyOn(h.adminRepo, 'appendAdminAudit').mockRejectedValue(new Error(CANARY));
      expectError(await act(headers, id, 'read'));
      append.mockRestore();
      expect((await act(headers, id, 'read')).statusCode).toBe(200);
    });

    it('give no content that was stored under another report', async () => {
      h = await start((store) => store);
      const headers = { cookie: await h.signInAdmin() };
      const who = await h.signIn(EMAIL);
      const [one, two] = [await report(who), await report(who)];
      const { reports } = h.reportData;
      const [a, b] = [reports.get(one.id), reports.get(two.id)];
      if (!a || !b) throw new Error('no reports');
      reports.set(one.id, { ...a, ciphertext: b.ciphertext });
      expectError(await act(headers, one.id, 'read'));
      expect(h.reportData.accesses).toHaveLength(1);
    });

    it('nor does the log show any after reading works', async () => {
      h = await start((store) => store);
      const headers = { cookie: await h.signInAdmin() };
      const { id } = await report(await h.signIn(EMAIL));
      const res = await act(headers, id, 'read');
      expect(res.body).toContain(CANARY);
      await h.app.close(); // writes the request records
      const records = JSON.stringify(await h.adminRepo.queryHttpLogs({ limit: 500 }));
      const entries = JSON.stringify(await h.adminRepo.listAdminAudit({}));
      expect(records).toContain('/v1/admin/messenger/reports/:id/read');
      for (const text of [log.join(''), records, entries]) expect(text).not.toContain(CANARY);
    });
  });
});
