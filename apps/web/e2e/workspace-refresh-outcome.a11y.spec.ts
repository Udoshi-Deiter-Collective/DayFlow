import { expect, type Page, type Route, test } from '@playwright/test';

/** What each answer to the sign-in refresh does to the app. No answer may look like a sign-out. */

const LIVE_ACCOUNT = 'df_alpha_live_account';
const ACCOUNT_ID = '01ARZ3NDEKTSV4RRFFQ69G5FAV';

type Answer = (route: Route) => Promise<void>;
const json =
  (status: number, body: unknown): Answer =>
  (route) =>
    route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
const RENEWED = json(200, {
  accessToken: 'test-token',
  account: { id: ACCOUNT_ID, email: 'person@example.test', displayName: 'Person' },
  device: { id: 'device-1', label: 'Test browser' },
  deviceStatus: 'approved',
});
const refused = (status: number, code: string): Answer =>
  json(status, { error: { code, message: 'No.' } });

/** A browser that was signed in before, whose refresh now gets this answer. */
const open = async (page: Page, refresh: Answer, others: Answer = refused(503, 'UNAVAILABLE')) => {
  const asked: string[] = [];
  await page.addInitScript(
    ([key, id]) => {
      if (sessionStorage.getItem('seeded') !== null) return;
      sessionStorage.setItem('seeded', '1');
      localStorage.setItem(key, id);
    },
    [LIVE_ACCOUNT, ACCOUNT_ID] as const,
  );
  await page.route('**/v1/**', async (route) => {
    const { pathname } = new URL(route.request().url());
    asked.push(pathname);
    if (pathname === '/v1/auth/providers') return json(200, { email: true })(route);
    if (pathname === '/v1/auth/refresh') return refresh(route);
    if (pathname === '/v1/auth/logout') return json(200, { ok: true })(route);
    return others(route);
  });
  await page.goto('/');
  await expect.poll(() => asked).toContain('/v1/auth/refresh');
  return asked;
};
const liveAccount = (page: Page) => page.evaluate((key) => localStorage.getItem(key), LIVE_ACCOUNT);
const menuItem = async (page: Page, name: string) => {
  await page.getByRole('button', { name: /menu/i }).first().click();
  return page.getByRole('menuitem', { name });
};

test('a renewed sign-in stays, and a chosen sign-out ends it', async ({ page }) => {
  const asked = await open(page, RENEWED);
  const signOut = await menuItem(page, 'Sign out');
  await expect(signOut).toBeVisible();
  expect(await liveAccount(page)).toBe(ACCOUNT_ID);
  await signOut.click();
  await expect.poll(() => liveAccount(page)).toBeNull();
  expect(asked).toContain('/v1/auth/logout');
});

test('a 401 ends the sign-in', async ({ page }) => {
  await open(page, refused(401, 'SESSION_EXPIRED'));
  await expect.poll(() => liveAccount(page)).toBeNull();
  await expect(await menuItem(page, 'Sign in')).toBeVisible();
});

for (const [name, answer] of [
  ['403', refused(403, 'FORBIDDEN')],
  ['503', refused(503, 'UNAVAILABLE')],
  ['no answer', (route: Route) => route.abort('connectionreset')],
] as const) {
  test(`${name} keeps the account for the next try`, async ({ page }) => {
    const answered = page.waitForEvent(
      name === 'no answer' ? 'requestfailed' : 'requestfinished',
      (request) => request.url().endsWith('/v1/auth/refresh'),
    );
    await open(page, answer);
    await answered;
    await expect(await menuItem(page, 'Sign in')).toBeVisible();
    expect(await liveAccount(page)).toBe(ACCOUNT_ID);
  });
}
