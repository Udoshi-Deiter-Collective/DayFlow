import { readFile } from 'node:fs/promises';
import { expect, type Page, test } from '@playwright/test';
import { expectCleanAxe } from './fixtures/axe.js';
import { expectFits, messenger, showState } from './fixtures/messenger.js';

/** The recovery key: K1 to K6, X1 and I1. */

const KEY = 'EsT7 k2Pq 9aBc dW4x 7hJm N3rt YuZ8 pLq2 bVc6 Xw5e Rt9K mNb4';
const heading = (page: Page, name: string) =>
  messenger(page).getByRole('heading', { name, level: 3 });
const press = (page: Page, name: string) =>
  messenger(page).getByRole('button', { name, exact: true }).click();

const STATES = [
  'K1',
  'K1&masked=1',
  'K1-unfinished',
  'K1-new',
  'K1-seen',
  'K1-new-undone',
  'K1-new-unfinished',
  'X1',
  'X1-new',
  'X1-unfinished',
  'X1-start-again',
  'K3',
  'K3-new',
  'K3-start-again',
  'K4',
  'K4&devices=1',
  'K4-lost',
  'K4-seen',
  'K4-no-backup',
  'K4-start-again',
  'K5',
  'K6',
  'I1',
  'I1-refused',
];
for (const theme of ['light', 'dark'] as const) {
  for (const width of [1280, 320]) {
    test(`every key screen is clean: ${theme}, ${width}px`, async ({ page }) => {
      test.setTimeout(90_000);
      await page.setViewportSize({ width, height: 800 });
      for (const state of STATES) {
        await showState(page, state, `&theme=${theme}`);
        const label = `${state}, ${theme}, ${width}`;
        await expectCleanAxe(page, label);
        await expectFits(page, label);
        await expect(messenger(page).getByRole('heading', { level: 3 })).toBeFocused();
      }
    });
  }
}

test('the key stays readable at 200% zoom and in forced colours', async ({ page }) => {
  // What a window of 1280 pixels leaves at 200%.
  await page.setViewportSize({ width: 640, height: 400 });
  await page.emulateMedia({ forcedColors: 'active' });
  await showState(page, 'K1');
  await expectFits(page, 'K1 at 200%');
  const border = await messenger(page)
    .locator('.df-msg__key')
    .evaluate((el) => getComputedStyle(el).borderTopWidth);
  expect(border).toBe('1px');
});

test('the key is spelled for a screen reader, copied with spaces, and saved as a file', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const dialog = await showState(page, 'K1');
  const groups = dialog.getByRole('list', { name: 'Your recovery key' }).getByRole('listitem');
  await expect(groups).toHaveCount(12);
  await expect(groups.first()).toMatchAriaSnapshot(
    '- listitem: "Group 1: capital E, small s, capital T, 7"',
  );

  await press(page, 'Copy the key');
  await expect(dialog.getByRole('status')).toHaveText('Copied. Paste it into a safe place now.');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(KEY);

  const downloading = page.waitForEvent('download');
  await press(page, 'Download the key');
  const file = await downloading;
  expect(file.suggestedFilename()).toBe('dayflow-message-recovery-key.txt');
  expect(await readFile(await file.path(), 'utf8')).toContain(`recovery key\n\n${KEY}\n\nThis key`);
  await expect(dialog.getByRole('status')).toContainText('Downloaded as');

  await page.evaluate(() => {
    navigator.clipboard.writeText = () => Promise.reject(new Error('no'));
  });
  await press(page, 'Copy the key');
  await expect(dialog.getByRole('status')).toHaveText(
    'Copying didn’t work. Download the key or write it down.',
  );
});

test('the Privacy Curtain hides the key until the person asks for it', async ({ page }) => {
  await showState(page, 'K1', '&masked=1');
  expect(await page.content()).not.toContain('EsT7');
  await press(page, 'Show the key');
  await expect(messenger(page).getByText('EsT7')).toBeVisible();
});

test('K4 leads to the devices where they can open', async ({ page }) => {
  await showState(page, 'key-flow', '&devices=1');
  await press(page, 'I’ve saved the key');
  await messenger(page).getByLabel('Last two groups').fill('Rt9KmNb4');
  await page.keyboard.press('Enter');
  await expect(heading(page, 'Messages are on')).toBeFocused();
  await press(page, 'Devices and recovery key');
  await expect(messenger(page)).toContainText('Went to: D1');

  // Without that place the button is not there.
  await showState(page, 'key-flow');
  await press(page, 'I’ve saved the key');
  await messenger(page).getByLabel('Last two groups').fill('Rt9KmNb4');
  await page.keyboard.press('Enter');
  await expect(heading(page, 'Messages are on')).toBeFocused();
  await expect(
    messenger(page).getByRole('button', { name: 'Devices and recovery key' }),
  ).toHaveCount(0);
});

test('a first setup works with the keyboard only', async ({ page }) => {
  await showState(page, 'key-flow');
  await expect(heading(page, 'Save your recovery key')).toBeFocused();
  await expect(messenger(page)).toContainText('Step 3 of 3');
  // Download, copy, "I've saved the key".
  for (let i = 0; i < 3; i += 1) await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await expect(heading(page, 'Check that you saved it')).toBeFocused();
  expect(await page.content()).not.toContain('EsT7');

  const field = messenger(page).getByLabel('Last two groups');
  await expect(field).toHaveAttribute('autocapitalize', 'none');
  await expect(field).toHaveAttribute('spellcheck', 'false');
  await page.keyboard.press('Tab');
  for (const [typed, problem] of [
    ['mNb4', 'Type the last 8 characters of the key.'],
    ['rt9k mnb4', 'Almost. Check which letters are capitals.'],
    ['Rt9K mNb5', 'That doesn’t match the end of your key.'],
  ] as const) {
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type(typed);
    await page.keyboard.press('Enter');
    await expect(messenger(page).getByRole('alert')).toContainText(problem);
    await expect(field).toBeFocused();
    await expect(field).toHaveValue(typed);
  }
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('Rt9KmNb4');
  await page.keyboard.press('Enter');
  await expect(heading(page, 'Turning on messages')).toBeFocused();
  await expect(messenger(page).getByRole('status')).toHaveText('Step 3 of 3: Checking');
  await expect(heading(page, 'Messages are on')).toBeFocused();
  await press(page, 'Done');
  await expect(page.getByText('Closed')).toBeVisible();
});

/** Every way to close a dialog. The last one is a browser that does not ask. */
const CLOSINGS: readonly (readonly [string, (page: Page) => Promise<void>])[] = [
  ['Escape', (page) => page.keyboard.press('Escape')],
  [
    'Escape twice',
    async (page) => {
      await page.keyboard.press('Escape');
      await page.keyboard.press('Escape');
    },
  ],
  ['the close button', (page) => press(page, 'Close dialog')],
  [
    'the event',
    (page) =>
      messenger(page).evaluate((dialog) => {
        dialog.dispatchEvent(new Event('cancel', { cancelable: true }));
      }),
  ],
  [
    'the browser itself',
    (page) => messenger(page).evaluate((dialog) => (dialog as HTMLDialogElement).close()),
  ],
];
for (const [name, close] of CLOSINGS) {
  test(`closing asks first on K1 and K2: ${name}`, async ({ page }) => {
    await showState(page, 'key-flow');
    for (const [title, back] of [
      ['Save your recovery key', 'I’ve saved the key'],
      ['Check that you saved it', 'Show the key again'],
    ] as const) {
      await expect(heading(page, title)).toBeVisible();
      await page.mouse.click(5, 5);
      await expect(heading(page, title)).toBeVisible();
      await close(page);
      await expect(heading(page, 'Stop setting up messages?')).toBeFocused();
      await expect(page.getByText('Open', { exact: true })).toBeAttached();
      await press(page, 'Keep going');
      await expect(heading(page, title)).toBeFocused();
      await press(page, back);
    }
  });
}

test('stopping closes the dialog', async ({ page }) => {
  await showState(page, 'key-flow');
  await press(page, 'Stop for now');
  await expect(heading(page, 'Stop setting up messages?')).toBeFocused();
  await page.waitForTimeout(600);
  await page.keyboard.press('Escape');
  await expect(page.getByText('Closed')).toBeVisible();
});

test('the browser asks before leaving only while the work runs', async ({ page }) => {
  const isAsking = () =>
    page.evaluate(() => {
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    });
  await showState(page, 'key-flow');
  await press(page, 'I’ve saved the key');
  expect(await isAsking()).toBe(false);
  await messenger(page).getByLabel('Last two groups').fill('Rt9K mNb4');
  await press(page, 'Turn on messages');
  await expect(heading(page, 'Turning on messages')).toBeVisible();
  expect(await isAsking()).toBe(true);
  await expect(heading(page, 'Messages are on')).toBeVisible();
  expect(await isAsking()).toBe(false);
});

for (const [end, title] of [
  ['unclear', 'Messages aren’t available right now'],
  ['interrupted', 'Setup didn’t finish'],
] as const) {
  test(`after an interruption: ${end}`, async ({ page }) => {
    await showState(page, 'key-flow', `&end=${end}`);
    await press(page, 'I’ve saved the key');
    await messenger(page).getByLabel('Last two groups').fill('Rt9K mNb4');
    await press(page, 'Turn on messages');
    await expect(heading(page, title)).toBeFocused();
    if (end === 'interrupted') {
      // No key works after an interrupted setup: a new one is made, and none is asked for.
      await press(page, 'Set up again');
      await expect(heading(page, 'Save your recovery key')).toBeFocused();
      await expect(messenger(page)).not.toContainText('it still works');
      await press(page, 'I’ve saved the key');
      await messenger(page).getByLabel('Last two groups').fill('Rt9K mNb4');
      await press(page, 'Continue');
      await expect(heading(page, 'Confirm that it’s you')).toBeFocused();
      await expect(messenger(page)).not.toContainText('gone for good');
      await expect(messenger(page).getByRole('button', { name: 'Enter my key' })).toHaveCount(0);
    }
  });
}

test('K4 tells when the browser may clear messages', async ({ page }) => {
  for (const isKept of [true, false]) {
    await page.addInitScript((kept) => {
      navigator.storage.persisted = async () => kept;
      navigator.storage.persist = async () => kept;
    }, isKept);
    await showState(page, 'K4');
    const notice = messenger(page).getByText('This browser may clear your messages');
    await expect(notice).toHaveCount(isKept ? 0 : 1);
  }
});
