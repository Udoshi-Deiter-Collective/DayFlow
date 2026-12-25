import { expect, test } from '@playwright/test';
import { expectCleanAxe } from './fixtures/axe.js';
import {
  type Answer,
  accountSetToGo,
  expectFits,
  messenger,
  NO_PROFILE,
  NOTE,
  ok,
  openApp,
  openMessenger,
  PROFILE,
  packageFiles,
  refusal,
  showState,
} from './fixtures/messenger.js';

/** The way into DayFlow Messenger: T1 to T3, U1 and G1 to G6. */

const STATES = [
  'T1',
  'T2',
  'T2&refused=1',
  'T3',
  'U1',
  'G1',
  'G2',
  'G3',
  'G4-deleted',
  'G4-kept',
  'G5',
  'G6',
  'ready',
  'fault',
  'start-again-later',
  'start-again-later-no-key',
];
for (const theme of ['light', 'dark'] as const) {
  for (const width of [1280, 320]) {
    test(`every screen is clean: ${theme}, ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      for (const state of STATES) {
        await showState(page, state, `&theme=${theme}`);
        const label = `${state}, ${theme}, ${width}`;
        await expectCleanAxe(page, label);
        await expectFits(page, label);
        // A refused name puts the focus on the field instead.
        if (!state.includes('refused')) {
          await expect(messenger(page).getByRole('heading', { level: 3 })).toBeFocused();
        }
      }
    });
  }
}

test('a fault shows U1 instead of a blank page, and can be tried again', async ({ page }) => {
  const dialog = await showState(page, 'fault');
  await expect(page.getByRole('heading', { name: 'Messenger states', level: 1 })).toBeAttached();
  await expect(dialog).toContainText('Messages aren’t available right now');
  await dialog.getByRole('button', { name: 'Try again' }).click();
  await expect(dialog).toContainText('Your messages are set up on this device. Chats come next.');
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(page.getByText('Closed')).toBeVisible();
});

test('G4 says "deleted" only if messages were deleted', async ({ page }) => {
  await expect(await showState(page, 'G4-deleted')).toContainText('were deleted');
  const kept = await showState(page, 'G4-kept');
  await expect(kept).toContainText('still encrypted');
  await expect(kept).toContainText('after December 31 at 02:10 PM');
  await expect(kept).not.toContainText('were deleted');
});

const OFFERED = { 'GET /v1/messenger/status': ok({ available: true }) };
const NEW_PERSON = { ...OFFERED, 'GET /v1/messenger/profile': ok(NO_PROFILE) };

test('with the messenger off there is one question, and nothing else', async ({ page }) => {
  const relay = await openApp(page, { 'GET /v1/messenger/status': ok({ available: false }) });
  await page.waitForLoadState('networkidle');
  expect(relay.asked).toEqual([]);
  const dialog = await openMessenger(page);
  await expect(dialog).toContainText('Messenger isn’t available yet. We’re still building it.');
  await page.waitForLoadState('networkidle');
  expect(relay.asked).toEqual(['GET /v1/messenger/status']);
  expect(packageFiles(relay)).toEqual([]);
  expect(relay.files.filter((path) => path.includes('MessengerFlow'))).toEqual([]);
  const left = await page.evaluate(async () => ({
    keys: Object.keys(localStorage).filter((key) => key.includes('messenger')),
    databases: (await indexedDB.databases()).filter(({ name }) => name?.includes('messenger')),
  }));
  expect(left).toEqual({ keys: [], databases: [] });
});

/** Every way to a "no" at the age question. */
const NO_ANSWERS: readonly (readonly [string, Answer])[] = [
  ['the age band refused', refusal(403, 'MESSENGER_AGE_BAND_REFUSED')],
  ['not available', refusal(403, 'MESSENGER_NOT_AVAILABLE')],
  ['saved, but not allowed', ok({ ...PROFILE, isAvailable: false })],
  ['saved, but under review', ok({ ...PROFILE, isAvailable: false, isReviewPending: true })],
  ['too many requests', refusal(429, 'RATE_LIMITED')],
  ['an outage', refusal(503, 'UNAVAILABLE')],
  ['an unknown error', refusal(418, 'SOMETHING_NEW')],
  ['no answer', null],
];

test('every refusal and every outage look and sound the same, and load nothing', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const seen = new Map<string, string>();
  for (const [cause, answer] of NO_ANSWERS) {
    const relay = await openApp(page, { ...NEW_PERSON, 'PUT /v1/messenger/profile': answer });
    const dialog = await openMessenger(page);
    // With the keyboard only.
    await expect(dialog.getByRole('heading', { name: 'Turn on messages' })).toBeFocused();
    await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');
    await expect(dialog.getByRole('heading', { name: 'Choose the name people see' })).toBeFocused();
    await page.keyboard.press('Tab');
    await page.keyboard.type('Ann');
    await page.keyboard.press('Enter');
    await expect(dialog.getByRole('heading', { name: 'Choose your age group' })).toBeFocused();
    await expect(dialog.getByRole('radio', { checked: true })).toHaveCount(0);
    await page.keyboard.press('Tab');
    await page.keyboard.press('Space');
    await page.keyboard.press('Enter');
    const heading = dialog.getByRole('heading', { name: 'Messages aren’t available right now' });
    await expect(heading, cause).toBeFocused();
    const read = async () =>
      (await dialog.innerHTML()).replaceAll(/(id|for|aria-[a-z]+by)="[^"]*"/g, '$1');
    const first = await read();

    const started = Date.now();
    await dialog.getByRole('button', { name: 'Try again' }).click();
    await expect(dialog.getByRole('button', { name: 'Trying…' })).toBeVisible();
    await expect(dialog.getByRole('status')).toHaveText('Still not available.');
    expect(Date.now() - started).toBeGreaterThanOrEqual(1000);
    seen.set(cause, `${first}\n${await read()}`);

    // The first radio is "Under 13", whose answer goes without the name. The same one goes again.
    const sent = relay.bodies.filter((body) => body !== '');
    expect(sent).toEqual(Array(2).fill('{"ageBand":"under-13"}'));
    expect(packageFiles(relay)).toEqual([]);
    const stored = await page.evaluate(() =>
      JSON.stringify({ ...localStorage, ...sessionStorage }),
    );
    expect(stored).not.toMatch(/under-13|ageBand/);
    await page.unrouteAll({ behavior: 'ignoreErrors' });
  }
  expect(new Set(seen.values()).size, 'one screen for every cause').toBe(1);
});

test('a name the relay does not take leads back to the field', async ({ page }) => {
  await openApp(page, {
    ...NEW_PERSON,
    'PUT /v1/messenger/profile': refusal(400, 'MESSENGER_NAME_INVALID'),
  });
  const dialog = await openMessenger(page);
  await dialog.getByRole('button', { name: 'Start setup' }).click();
  const field = dialog.getByLabel('Your name for messages');
  await expect(field).toHaveValue('');
  for (const [name, problem] of [
    ['', 'Enter a name.'],
    ['a'.repeat(41), 'Use 40 characters or fewer.'],
    ['a@b', 'Leave out the @ sign.'],
  ] as const) {
    await field.fill(name);
    await dialog.getByRole('button', { name: 'Continue' }).click();
    await expect(dialog.getByRole('alert')).toHaveText(problem);
    await expect(field).toBeFocused();
  }
  await field.fill('Ann');
  await dialog.getByRole('button', { name: 'Continue' }).click();
  await dialog.getByRole('button', { name: 'Continue' }).click();
  await expect(dialog.getByRole('alert')).toHaveText('Choose an age group to continue.');
  await dialog.getByLabel('18 or older').check();
  await dialog.getByRole('button', { name: 'Continue' }).click();
  await expect(dialog.getByRole('alert')).toContainText('This name has characters');
  await expect(field).toHaveValue('Ann');
});

test('someone who is not allowed never downloads the package', async ({ page }) => {
  for (const answers of [
    { ...OFFERED, 'GET /v1/messenger/profile': ok({ ...PROFILE, isAvailable: false }) },
    { ...OFFERED, 'GET /v1/messenger/profile': refusal(503, 'UNAVAILABLE') },
    { 'GET /v1/messenger/status': refusal(503, 'UNAVAILABLE') },
  ]) {
    const relay = await openApp(page, answers);
    await expect(await openMessenger(page)).toContainText('Messages aren’t available right now');
    expect(packageFiles(relay)).toEqual([]);
    await page.unrouteAll({ behavior: 'ignoreErrors' });
  }
});

test('the package loads once messages are allowed, and an outage after it is U1', async ({
  page,
}) => {
  const relay = await openApp(page, { ...OFFERED, 'GET /v1/messenger/profile': ok(PROFILE) });
  await expect(await openMessenger(page)).toContainText('Messages aren’t available right now', {
    timeout: 20_000,
  });
  expect(packageFiles(relay)).not.toEqual([]);
  expect(relay.asked).toContain('POST /v1/messenger/session');
});

test('an account that is set to be deleted leads to Account & devices', async ({ page }) => {
  const relay = await openApp(page, {
    ...OFFERED,
    'GET /v1/messenger/profile': ok(PROFILE),
    'GET /v1/account': accountSetToGo('2026-12-31T00:00:00.000Z'),
  });
  const dialog = await openMessenger(page);
  await expect(dialog).toContainText('Your account is set to be deleted');
  expect(packageFiles(relay)).toEqual([]);
  await dialog.getByRole('button', { name: 'Open Account & devices' }).click();
  await expect(page.getByRole('dialog', { name: 'Account & devices' })).toBeVisible();
});

test('offline, it waits and goes on by itself', async ({ page, context }) => {
  await openApp(page, NEW_PERSON);
  await openMessenger(page);
  await expect(messenger(page)).toContainText('Turn on messages');
  await page.keyboard.press('Escape');
  let isBack = false;
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await page.route('**/v1/messenger/**', (route) =>
    isBack
      ? route.fulfill({
          json: route.request().url().endsWith('status') ? { available: true } : NO_PROFILE,
        })
      : route.abort('internetdisconnected'),
  );
  await context.setOffline(true);
  await openMessenger(page);
  await expect(messenger(page)).toContainText('You’re offline');
  isBack = true;
  await context.setOffline(false);
  await expect(messenger(page)).toContainText('Turn on messages');
});

/** What the package leaves in a browser with messages. */
const seedStore = (page: import('@playwright/test').Page, scope: string) =>
  page.evaluate(async (owner) => {
    const opened = <T>(request: IDBRequest<T>): Promise<T> =>
      new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    const prefix = 'dayflow-messenger-d1';
    for (const end of ['', '-meta']) {
      (await opened(indexedDB.open(`${prefix}::matrix-sdk-crypto${end}`))).close();
    }
    const opening = indexedDB.open('dayflow-messenger', 1);
    opening.onupgradeneeded = () => {
      opening.result.createObjectStore('stores');
      opening.result.createObjectStore('records');
    };
    const db = await opened(opening);
    const entry = {
      scope: owner,
      userId: '@u:example.test',
      deviceId: 'd1',
      prefix,
      addedAt: 1,
      current: true,
      endedAt: null,
      wrapped: { key: {}, iv: new Uint8Array(12), data: {} },
    };
    const stores = db.transaction('stores', 'readwrite').objectStore('stores');
    await opened(stores.put(entry, [owner, 'd1']));
    db.close();
    localStorage.setItem('dayflow-messenger-note', 'on');
  }, scope);
const stores = (page: import('@playwright/test').Page) =>
  page.evaluate(
    async () =>
      (await indexedDB.databases()).filter(({ name }) => name?.includes('dayflow-messenger-d1'))
        .length,
  );

for (const [name, refresh, isLeft, words] of [
  ['revoked', refusal(401, 'DEVICE_REVOKED'), 0, 'messages stored here were deleted'],
  ['reused', refusal(401, 'SESSION_REUSE_DETECTED'), 2, 'Messages stored here are still encrypted'],
  ['an outage', refusal(503, 'UNAVAILABLE'), 2, 'Messages aren’t available right now'],
  ['no answer', null, 2, 'Messages aren’t available right now'],
] as const) {
  test(`the sign-in at the start: ${name}`, async ({ page }) => {
    const relay = await openApp(page, {});
    await seedStore(page, '01ARZ3NDEKTSV4RRFFQ69G5FAV');
    relay.answers = { 'POST /v1/auth/refresh': refresh };
    await page.reload();
    // Without opening the messenger.
    await expect.poll(() => stores(page)).toBe(isLeft);
    await expect(await openMessenger(page)).toContainText(words);
    expect(await stores(page)).toBe(isLeft);
    expect(packageFiles(relay)).toEqual([]);
    if (name === 'revoked' || name === 'reused') {
      // Also at the next start, when nothing is asked any more.
      await page.reload();
      await expect(await openMessenger(page)).toContainText(words);
      await messenger(page).getByRole('button', { name: 'Sign in' }).click();
      await expect(messenger(page)).toBeHidden();
    } else {
      expect(await page.evaluate((key) => localStorage.getItem(key), NOTE)).toBe('on');
    }
  });
}

test('another account that signs in finds nothing of the one before', async ({ page }) => {
  const relay = await openApp(page, {});
  await seedStore(page, '01BX5ZZKBKACTAV9WEVGEMMVRZ');
  await page.reload();
  await expect.poll(() => stores(page)).toBe(0);
  expect(await page.evaluate((key) => localStorage.getItem(key), NOTE)).toBeNull();
  expect(packageFiles(relay)).toEqual([]);
});

test('a second tab waits, and opens when the first one lets go', async ({ page, context }) => {
  const answers = { ...OFFERED, 'GET /v1/messenger/profile': ok(PROFILE) };
  await openApp(page, answers);
  const other = await context.newPage();
  await other.goto('/robots.txt');
  await other.evaluate(
    (name) =>
      new Promise<void>((held) => {
        void navigator.locks.request(name, () => {
          held();
          return new Promise(() => undefined);
        });
      }),
    'dayflow-messenger:01ARZ3NDEKTSV4RRFFQ69G5FAV',
  );
  await openMessenger(page);
  await expect(messenger(page)).toContainText('Messages are open in another tab', {
    timeout: 20_000,
  });
  await other.close();
  // The pretended relay gives no session.
  await expect(messenger(page)).toContainText('Messages aren’t available right now');
});
