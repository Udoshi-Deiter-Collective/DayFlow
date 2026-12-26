import type { Page, Route } from '@playwright/test';

/** The built app, signed in, with a pretended relay. */

const ACCOUNT_ID = '01ARZ3NDEKTSV4RRFFQ69G5FAV';

interface Reply {
  readonly status: number;
  readonly body: unknown;
}
/** Null: the connection breaks. */
type Answer = Reply | null | (() => Reply | null | Promise<Reply | null>);

const ok = (body: unknown): Reply => ({ status: 200, body });
const refusal = (status: number, code: string): Reply => ({
  status,
  body: { error: { code, message: 'No.' } },
});
const RENEWED = ok({
  accessToken: 'test-token',
  account: { id: ACCOUNT_ID, email: 'person@example.test', displayName: 'Person' },
  device: { id: 'device-1', label: 'Test browser' },
  deviceStatus: 'approved',
});
const accountSetToGo = (deletionScheduledFor: string | null): Reply =>
  ok({
    account: {
      id: ACCOUNT_ID,
      email: 'person@example.test',
      displayName: 'Person',
      emailVerified: true,
      deletionScheduledFor,
    },
    identities: [],
    passkeys: [],
    totpEnabled: false,
    totpRecoveryCodesRemaining: 0,
  });

/** Signed in, unless `answers` say otherwise. Paths look like `PUT /v1/account`. */
export async function openApp(
  page: Page,
  answers: Readonly<Record<string, Answer>>,
  stored: Readonly<Record<string, string>> = {},
): Promise<void> {
  await page.addInitScript(
    (entries) => {
      if (sessionStorage.getItem('seeded') !== null) return;
      sessionStorage.setItem('seeded', '1');
      for (const [key, value] of entries) localStorage.setItem(key, value);
    },
    Object.entries({ df_alpha_live_account: ACCOUNT_ID, ...stored }),
  );
  await page.route('**/v1/**', async (route: Route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    const name = `${request.method()} ${pathname}`;
    const known: Readonly<Record<string, Answer>> = {
      'GET /v1/auth/providers': ok({ email: true }),
      'POST /v1/auth/refresh': RENEWED,
      'POST /v1/auth/logout': ok({ ok: true }),
      'GET /v1/account': accountSetToGo(null),
      ...answers,
    };
    const answer = known[name];
    const reply = typeof answer === 'function' ? await answer() : answer;
    if (reply === null) return route.abort('connectionreset');
    const { status, body } = reply ?? refusal(503, 'UNAVAILABLE');
    return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  });
  const refreshed = page.waitForEvent('request', (r) => r.url().endsWith('/v1/auth/refresh'));
  await page.goto('/');
  await refreshed;
}
