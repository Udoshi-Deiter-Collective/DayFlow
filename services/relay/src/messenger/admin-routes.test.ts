import type { InjectOptions, LightMyRequestResponse } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MESSENGER_ADMIN_ROUTES } from './admin-routes.js';
import type { AgeBand } from './pair-rules.js';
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
    expect(MESSENGER_ADMIN_ROUTES).toHaveLength(2);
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
