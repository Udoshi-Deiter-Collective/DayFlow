import { expect, type Page, test } from '@playwright/test';
import { expectCleanAxe } from './fixtures/axe.js';
import {
  ACCOUNT_ID,
  type Answer,
  type AppRelay,
  accountSetToGo,
  expectFits,
  messenger,
  ok,
  openApp,
  PROFILE,
  packageFiles,
  refusal,
  STATES_URL,
  seedStore,
  stores,
} from './fixtures/messenger.js';

/** O1: the question before a sign-out, and what is deleted when. */

const question = (page: Page) => page.getByRole('dialog', { name: 'Sign out', exact: true });
const account = (page: Page) => page.getByRole('dialog', { name: 'Account & devices' });
const FIRST = 'Your messages aren’t fully backed up';

const STATES = [
  'O1',
  'O1&failed=1',
  'O1&unsent=2&drafts=1',
  'O1-old',
  'O1-complete',
  'O1-key',
  'O1-key&unsent=1',
  'O1-delete',
  'O1-delete-key',
  'O1-left',
];
for (const theme of ['light', 'dark'] as const) {
  for (const width of [1280, 320]) {
    test(`every question is clean: ${theme}, ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      for (const state of STATES) {
        await page.goto(`${STATES_URL}/?state=${state}&theme=${theme}`);
        const label = `${state}, ${theme}, ${width}`;
        await expectCleanAxe(page, label);
        await expectFits(page, label);
        await expect(messenger(page).getByRole('heading', { level: 3 })).toBeFocused();
      }
    });
  }
}

test('nothing moves when the backup finishes, and the way on is said', async ({ page }) => {
  await page.goto(`${STATES_URL}/?state=O1`);
  const out = messenger(page).getByRole('button', { name: 'Sign out and lose them' });
  await expect(messenger(page).getByRole('status')).toHaveText('Backing up…');
  const before = await out.boundingBox();
  await out.focus();
  await page.evaluate(() => window.dispatchEvent(new Event('backup-done')));
  await expect(messenger(page).getByRole('status')).toHaveText(
    'Your backup is done. You can continue.',
  );
  expect(await out.boundingBox()).toEqual(before);
  await expect(out).toBeFocused();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await expect(
    messenger(page).getByRole('heading', { name: 'Do you have your recovery key?' }),
  ).toBeFocused();
});

test('what was not sent is counted before a sign-out, and only there', async ({ page }) => {
  await page.goto(`${STATES_URL}/?state=O1&unsent=2&drafts=1`);
  await expect(messenger(page)).toContainText(
    'You have 2 messages that haven’t been sent yet. They are lost if you sign out. You have text in 1 chat that you haven’t sent. It is lost if you sign out.',
  );
  for (const state of ['O1', 'O1-delete&unsent=2']) {
    await page.goto(`${STATES_URL}/?state=${state}`);
    await expect(messenger(page)).not.toContainText('sent');
  }
});

test('the second question offers a new key last, also before a deletion', async ({ page }) => {
  for (const [state, go] of [
    ['O1-key', 'I have my key, sign out'],
    ['O1-delete-key', 'Delete account'],
  ] as const) {
    await page.goto(`${STATES_URL}/?state=${state}`);
    const stay = state === 'O1-key' ? 'Stay signed in' : 'Keep my account';
    await expect(messenger(page).locator('.df-msg__actions').getByRole('button')).toHaveText([
      stay,
      go,
      'Make a new recovery key',
    ]);
    await messenger(page).getByRole('button', { name: 'Make a new recovery key' }).click();
    await expect(messenger(page)).toBeHidden();
  }
});

const DEVICE = { id: 'device-1', label: 'Test browser', status: 'approved', isCurrent: true };
const ANSWERS: Readonly<Record<string, Answer>> = {
  'GET /v1/messenger/status': ok({ available: true }),
  'GET /v1/messenger/profile': ok(PROFILE),
  'GET /v1/devices': ok({ devices: [DEVICE] }),
  'GET /v1/account/audit': ok({ events: [] }),
};
/** A person with messages in this browser. The pretended relay gives no messenger session. */
async function withMessages(page: Page, answers: Readonly<Record<string, Answer>> = {}) {
  const relay = await openApp(page, { ...ANSWERS, ...answers });
  await seedStore(page, ACCOUNT_ID);
  await page.reload();
  return relay;
}
const openAccount = async (page: Page): Promise<void> => {
  await page.getByRole('button', { name: /menu/i }).first().click();
  await page.getByRole('menuitem', { name: 'Account & devices' }).click();
  await expect(account(page)).toBeVisible();
};
const left = (page: Page): Promise<readonly string[]> =>
  page.evaluate(async () =>
    [
      ...Object.keys(localStorage),
      ...(await indexedDB.databases()).map(({ name }) => name ?? ''),
    ].filter((name) => name.includes('messenger')),
  );
const chooseSignOut = async (page: Page): Promise<void> => {
  await openAccount(page);
  await account(page).getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(question(page).getByRole('heading', { name: FIRST })).toBeFocused();
};
const loseThem = (page: Page) =>
  question(page).getByRole('button', { name: 'Sign out and lose them' });
const logouts = (page: Page): string[] => {
  const seen: string[] = [];
  page.on('request', (r) => {
    if (/auth\/logout|devices\/device-1|messenger\/session/.test(r.url())) {
      seen.push(`${r.method()} ${new URL(r.url()).pathname}`);
    }
  });
  return seen;
};

test('a server that is slow to answer does not cost the sign-in', async ({ page }) => {
  await openApp(page, {
    ...ANSWERS,
    'GET /v1/auth/providers': async () => {
      await new Promise((done) => setTimeout(done, 2500));
      return ok({ email: true });
    },
  });
  await openAccount(page);
  await expect(account(page).getByRole('button', { name: 'Sign out', exact: true })).toBeVisible();
});

test('without messages, signing out asks nothing and loads nothing more', async ({ page }) => {
  const relay: AppRelay = await openApp(page, ANSWERS);
  await openAccount(page);
  await account(page).getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(page.locator('.df-auth-head h1')).toBeVisible();
  await expect(account(page)).toBeHidden();
  expect(relay.files.filter((path) => path.includes('SignOutGuard'))).toEqual([]);
  expect(packageFiles(relay)).toEqual([]);
  expect(relay.asked).toEqual([]);
});

test('with site data blocked, the app still opens', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', ({ message }) => errors.push(message));
  await page.addInitScript(() => {
    for (const name of ['localStorage', 'indexedDB']) {
      Object.defineProperty(window, name, {
        get: () => {
          throw new DOMException('Access is denied for this document.', 'SecurityError');
        },
      });
    }
  });
  await page.route('**/v1/**', (route) => route.fulfill({ status: 503, json: {} }));
  await page.goto('/overview');
  await expect(page.locator('main').first()).toBeVisible();
  // What was there first may be gone again once the effects have run.
  await page.waitForTimeout(1_000);
  await expect(page.locator('main').first()).toBeVisible();
  expect(errors).toEqual([]);
});

test('the question can only be closed on purpose, and changes nothing then', async ({ page }) => {
  await withMessages(page);
  const seen = logouts(page);
  await chooseSignOut(page);
  await expect(question(page).getByRole('status')).toHaveText(
    'We can’t reach your backup right now.',
    { timeout: 20_000 },
  );
  await page.mouse.click(5, 5);
  await expect(question(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(question(page)).toBeHidden();
  await expect(account(page)).toBeVisible();
  await expect(account(page).getByRole('button', { name: 'Sign out', exact: true })).toBeFocused();
  expect(seen.filter((name) => name !== 'POST /v1/messenger/session')).toEqual([]);
  expect(await stores(page)).toBe(2);
});

test('after the sign-out nothing is left, with the keyboard only', async ({ page }) => {
  await withMessages(page);
  const seen = logouts(page);
  await chooseSignOut(page);
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(loseThem(page)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('.df-auth-head h1')).toBeFocused({ timeout: 20_000 });
  await expect(account(page)).toBeHidden();
  expect(await left(page)).toEqual([]);
  expect(seen.filter((name) => name !== 'POST /v1/messenger/session')).toEqual([
    'POST /v1/auth/logout',
  ]);
  await page.reload();
  expect(await left(page)).toEqual([]);
});

test('a refused sign-out deletes nothing', async ({ page }) => {
  await withMessages(page, { 'POST /v1/auth/logout': refusal(503, 'UNAVAILABLE') });
  await chooseSignOut(page);
  await loseThem(page).click();
  await expect(question(page).getByRole('alert')).toHaveText(
    'We couldn’t sign you out. Nothing was deleted. Try again.',
  );
  expect(await stores(page)).toBe(2);
  expect(await left(page)).not.toContain('dayflow-messenger-sign-out');
});

test('a lost answer: the refresh decides', async ({ page }) => {
  const relay = await withMessages(page);
  await chooseSignOut(page);
  relay.answers = {
    ...relay.answers,
    'POST /v1/auth/logout': null,
    'POST /v1/auth/refresh': null,
  };
  await loseThem(page).click();
  await expect(question(page).getByRole('alert')).toContainText('Nothing was deleted');
  expect(await stores(page)).toBe(2);
  expect(await left(page)).toContain('dayflow-messenger-sign-out');

  // The page closes here. At the next start the relay says that nobody is signed in.
  relay.answers = { ...relay.answers, 'POST /v1/auth/refresh': refusal(401, 'SESSION_EXPIRED') };
  await page.reload();
  await expect.poll(() => left(page)).toEqual([]);
});

test('"Sign out device" ends with the device, and its messages go', async ({ page }) => {
  const relay = await withMessages(page, { 'DELETE /v1/devices/device-1': ok({}) });
  await openAccount(page);
  const seen = logouts(page);
  relay.answers = {
    ...relay.answers,
    'POST /v1/auth/logout': refusal(401, 'DEVICE_REVOKED'),
  };
  await account(page).getByRole('button', { name: 'Sign out device' }).click();
  await expect(question(page).getByRole('heading', { name: FIRST })).toBeFocused();
  expect(seen).not.toContain('DELETE /v1/devices/device-1');
  relay.answers = { ...relay.answers, 'POST /v1/auth/refresh': refusal(401, 'DEVICE_REVOKED') };
  await loseThem(page).click();
  await expect(page.locator('.df-auth-head h1')).toBeFocused({ timeout: 20_000 });
  expect(await left(page)).toEqual([]);
});

test('"Delete account" asks too, and deletes nothing here', async ({ page }) => {
  const relay = await withMessages(page, { 'DELETE /v1/account': refusal(503, 'UNAVAILABLE') });
  await openAccount(page);
  await account(page)
    .getByRole('button', { name: /^Delete account/ })
    .click();
  const dialog = page.getByRole('dialog', { name: 'Delete account' });
  await expect(dialog).toContainText('Your other devices may have messages');
  await dialog.getByRole('button', { name: 'Delete account' }).click();
  await expect(dialog.getByRole('alert')).toHaveText(
    'We couldn’t schedule the deletion. Nothing was changed. Try again.',
  );
  relay.answers = {
    ...relay.answers,
    'DELETE /v1/account': ok({}),
    'GET /v1/account': accountSetToGo('2027-01-23T00:00:00.000Z'),
  };
  await dialog.getByRole('button', { name: 'Delete account' }).click();
  await expect(dialog).toBeHidden();
  await expect(account(page).getByRole('button', { name: 'Cancel deletion' })).toBeFocused();
  expect(await stores(page)).toBe(2);
});

test('the login page asks too', async ({ page }) => {
  await withMessages(page);
  const seen = logouts(page);
  await page.goto('/#login');
  await page.reload();
  await page.getByRole('button', { name: 'Sign out', exact: true }).press('Enter');
  await expect(question(page).getByRole('heading', { name: FIRST })).toBeVisible();
  expect(seen).not.toContain('POST /v1/auth/logout');
});
