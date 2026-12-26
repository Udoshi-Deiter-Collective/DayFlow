import { expect, type Locator, type Page, test } from '@playwright/test';
import { expectCleanAxe } from './fixtures/axe.js';
import { messenger, STATES_URL } from './fixtures/messenger.js';
import type { FakeControls } from './messenger-states/fakes.js';

/** M3: files before they are sent, and in the chat. */

const ivy = (page: Page): Locator =>
  page.getByRole('region', { name: 'Chat with Ivy', exact: true });
const field = (page: Page): Locator => page.getByRole('textbox');
const rows = (page: Page): Locator =>
  page.getByRole('navigation', { name: 'Chats' }).locator('.df-chats__row');
const open = async (page: Page, query = ''): Promise<Locator> => {
  await page.goto(`${STATES_URL}/?state=M3${query}`);
  await rows(page).filter({ hasText: 'Ivy' }).click();
  await ivy(page).waitFor();
  return ivy(page);
};
/** Under the curtain no row has a name, so the chat is found by its place. */
const openMasked = async (page: Page, query = ''): Promise<Locator> => {
  await page.goto(`${STATES_URL}/?state=M3${query}`);
  await rows(page).first().waitFor();
  const names = await rows(page).allTextContents();
  await page.goto(`${STATES_URL}/?state=M3${query}&masked=1`);
  await rows(page)
    .nth(names.findIndex((name) => name.includes('Ivy')))
    .click();
  const chat = page.getByRole('region', { name: 'Chat', exact: true });
  await chat.waitFor();
  return chat;
};
/** The message that holds this file. */
const fileOf = (page: Page, name: string): Locator =>
  ivy(page)
    .locator('.df-chat__message')
    .filter({ has: page.locator('.df-file__name', { hasText: name }) });
const opened = (page: Page): Promise<readonly string[]> =>
  page.evaluate(() => (window as unknown as { fake: FakeControls }).fake.opened);
const choose = (page: Page, name: string, text = 'Some content'): Promise<void> =>
  page.locator('input[type=file]').setInputFiles({
    name,
    mimeType: 'application/octet-stream',
    buffer: Buffer.from(text),
  });
/** Nothing sticks out at the side, and no control is too small to press. */
const expectFits = async (page: Page, label: string): Promise<void> => {
  const found = await page.evaluate(() => {
    const root = document.querySelector('.df-chat');
    const buttons = [...(root?.querySelectorAll('button') ?? [])].filter((el) =>
      el.checkVisibility(),
    );
    return {
      width: document.documentElement.scrollWidth - window.innerWidth,
      cut: root !== null && root.scrollWidth > root.clientWidth,
      small: buttons
        .filter((el) => el.getBoundingClientRect().height < 24)
        .map((el) => el.textContent),
    };
  });
  expect(found, label).toEqual({ width: 0, cut: false, small: [] });
};

for (const theme of ['light', 'dark'] as const) {
  for (const width of [1280, 320]) {
    test(`files are clean: ${theme}, ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      const check = async (label: string): Promise<void> => {
        await expectCleanAxe(page, `${label}, ${theme}, ${width}`);
        await expectFits(page, `${label}, ${theme}, ${width}`);
      };
      await open(page, `&theme=${theme}`);
      await check('in the chat');
      await fileOf(page, 'photo.jpg').getByRole('button', { name: 'Show picture' }).click();
      await expect(fileOf(page, 'photo.jpg').getByRole('img')).toBeVisible();
      await fileOf(page, 'page.png').getByRole('button', { name: 'Show picture' }).click();
      await fileOf(page, 'damaged.jpg').getByRole('button', { name: 'Show picture' }).click();
      await expect(fileOf(page, 'damaged.jpg').locator('.df-file__problem')).toBeVisible();
      await check('opened');
      await choose(page, 'a-rather-long-name-for-a-holiday-photo-of-2026.jpg');
      await expect(ivy(page).getByText('Can be opened until')).toBeVisible();
      await check('before sending');

      await open(page, `&theme=${theme}&files=slow`);
      await choose(page, 'plan.pdf');
      await field(page).press('Enter');
      await expect(ivy(page).getByRole('progressbar')).toBeVisible();
      await check('sending');

      await openMasked(page, `&theme=${theme}`);
      await check('masked');
    });
  }
}

test('a file is attached and sent with the keyboard alone', async ({ page }) => {
  const chat = await open(page);
  await expect(field(page)).toBeFocused();
  const choosing = page.waitForEvent('filechooser');
  await page.keyboard.press('Shift+Tab');
  await expect(chat.getByRole('button', { name: 'Record voice note' })).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(chat.getByRole('button', { name: 'Attach file' })).toBeFocused();
  await page.keyboard.press('Enter');
  await (await choosing).setFiles({
    name: 'photo.jpg',
    mimeType: 'image/jpeg',
    buffer: Buffer.alloc(4_404_019),
  });
  const draft = chat.locator('.df-file--draft');
  await expect(draft).toContainText('photo.jpg · 4.1 MB');
  await expect(draft).toContainText(
    /Locked on this device before it is sent\. Can be opened until [\w ,]+ at the latest, or for less long if this server removes files sooner\./,
  );
  await expect(field(page)).toHaveAttribute('placeholder', 'Text to go with it');
  await field(page).focus();
  await page.keyboard.type('From the hike');
  await page.keyboard.press('Enter');
  const sent = chat.locator('.df-chat__message').last();
  await expect(sent).toContainText('photo.jpg · 4.1 MB');
  await expect(sent).toContainText('From the hike');
  await expect(sent).toContainText(/Until [\w ,]+\d/);
  await expect(draft).toHaveCount(0);
  await expect(field(page)).toHaveValue('');
  await expect(field(page)).toBeFocused();
});

test('a file can be removed again, and goes out without a text too', async ({ page }) => {
  const chat = await open(page);
  const count = await chat.locator('.df-chat__message').count();
  await choose(page, 'notes.txt');
  await chat.getByRole('button', { name: 'Remove' }).click();
  await expect(chat.locator('.df-file--draft')).toHaveCount(0);
  await field(page).press('Enter');
  await expect(chat.locator('.df-chat__message')).toHaveCount(count);
  await choose(page, 'notes.txt');
  await field(page).press('Enter');
  await expect(chat.locator('.df-chat__message')).toHaveCount(count + 1);
});

test('a file that is dragged in is taken, and one over 100 MB is refused unread', async ({
  page,
}) => {
  const chat = await open(page);
  const drop = (name: string, size: number): Promise<void> =>
    page.evaluate(
      ([fileName, bytes]) => {
        const transfer = new DataTransfer();
        transfer.items.add(new File([new Uint8Array(Number(bytes))], String(fileName)));
        const form = document.querySelector('.df-chat__write');
        for (const type of ['dragover', 'drop']) {
          form?.dispatchEvent(
            new DragEvent(type, { dataTransfer: transfer, bubbles: true, cancelable: true }),
          );
        }
      },
      [name, size] as const,
    );
  await drop('small.bin', 10);
  await expect(chat.locator('.df-file--draft')).toContainText('small.bin · 10 B');
  await drop('large.bin', 104_857_601);
  await expect(chat.locator('.df-file__problem')).toHaveText(
    'This file is larger than 100 MB. Choose a smaller one.',
  );
  await expect(chat.locator('.df-file--draft')).toHaveCount(0);
});

test('an upload shows its steps, and stops when asked', async ({ page }) => {
  const chat = await open(page, '&files=slow');
  const count = await chat.locator('.df-chat__message').count();
  await choose(page, 'film.bin');
  await field(page).fill('Watch this');
  await field(page).press('Enter');
  const draft = chat.locator('.df-file--draft');
  await expect(draft.getByRole('status')).toHaveText('Locking');
  await expect(draft.getByRole('status')).toHaveText('Sending');
  await expect(draft.getByRole('button', { name: 'Remove' })).toHaveCount(0);
  await draft.getByRole('button', { name: 'Stop' }).click();
  // Stopped on request: the file is still chosen, nothing was sent, and nobody is told off.
  await expect(draft.getByRole('button', { name: 'Remove' })).toBeVisible();
  await expect(chat.getByText('Not sent.')).toHaveCount(0);
  await expect(field(page)).toHaveValue('Watch this');
  await page.waitForTimeout(600);
  await expect(chat.locator('.df-chat__message')).toHaveCount(count);
});

test('after a break the same file can be sent again', async ({ page }) => {
  const chat = await open(page, '&files=breaks');
  await choose(page, 'plan.pdf');
  await field(page).fill('The plan');
  await field(page).press('Enter');
  const draft = chat.locator('.df-file--draft');
  await expect(draft.locator('.df-file__problem')).toHaveText('Not sent. Try again later.');
  await expect(draft).toContainText('plan.pdf');
  await expect(field(page)).toHaveValue('The plan');
  // Again, without choosing it anew.
  await field(page).press('Enter');
  await expect(chat.locator('.df-chat__message').last()).toContainText('plan.pdf');
  await expect(chat.locator('.df-chat__message').last()).toContainText('The plan');
  await expect(draft).toHaveCount(0);
  await expect(field(page)).toHaveValue('');
});

test('leaving the page during an upload asks first', async ({ page }) => {
  await open(page, '&files=slow');
  await choose(page, 'film.bin');
  await field(page).press('Enter');
  await expect(ivy(page).getByRole('progressbar')).toBeVisible();
  const asked = page.waitForEvent('dialog');
  void page.close({ runBeforeUnload: true });
  const dialog = await asked;
  expect(dialog.type()).toBe('beforeunload');
  await dialog.dismiss();
});

test('a picture loads only after a press, and is released when the chat is closed', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const released: string[] = [];
    Object.assign(window, { released });
    const revoke = URL.revokeObjectURL.bind(URL);
    URL.revokeObjectURL = (url) => {
      released.push(url);
      revoke(url);
    };
  });
  const chat = await open(page);
  expect(await opened(page)).toEqual([]);
  await expect(chat.locator('img')).toHaveCount(0);
  const photo = fileOf(page, 'photo.jpg');
  // Read out as a picture, although it has no description.
  await expect(photo.locator('.df-file__name')).toContainText('Picture from Ivy, photo.jpg');
  await photo.getByRole('button', { name: 'Show picture' }).click();
  const picture = photo.getByRole('img', { name: 'Picture from Ivy, photo.jpg' });
  await expect(picture).toBeVisible();
  const address = (await picture.getAttribute('src')) ?? '';
  expect(address).toMatch(/^blob:/);
  expect(await opened(page)).toEqual(['photo.jpg']);
  // The button stays in its place, so the focus does too.
  await expect(photo.getByRole('button', { name: 'Hide picture' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(photo.getByRole('img')).toHaveCount(0);
  await page.keyboard.press('Enter');
  await expect(picture).toBeVisible();
  expect(await opened(page)).toEqual(['photo.jpg']);

  // Leaves the chat.
  await page.keyboard.press('Escape');
  await expect(chat).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { released: string[] }).released)).toEqual(
    [address],
  );
});

test('a page disguised as a picture is never shown, and only downloads', async ({ page }) => {
  const chat = await open(page);
  const disguised = fileOf(page, 'page.png');
  await disguised.getByRole('button', { name: 'Show picture' }).click();
  await expect(disguised.getByRole('status')).toHaveText(
    'This file isn’t a picture. You can download it.',
  );
  await expect(disguised.getByRole('button', { name: 'Show picture' })).toHaveCount(0);
  await expect(disguised.getByRole('button', { name: 'Download' })).toBeFocused();
  await expect(chat.locator('img, iframe, object, embed')).toHaveCount(0);
  const saving = page.waitForEvent('download');
  await disguised.getByRole('button', { name: 'Download' }).click();
  const saved = await saving;
  expect(saved.suggestedFilename()).toBe('page.png');
  expect(saved.url()).toMatch(/^blob:/);
  // It was asked for once, and its script never ran.
  expect(await opened(page)).toEqual(['page.png']);
  await expect(page).not.toHaveTitle('ran');
  expect(page.frames()).toHaveLength(1);
});

test('everything else only downloads, with a warning for what can run', async ({ page }) => {
  await open(page);
  const plan = fileOf(page, 'plan.pdf');
  await expect(plan.getByRole('button')).toHaveText(['Download', /.*/]);
  await expect(plan).toContainText('The plan');
  const saving = page.waitForEvent('download');
  await plan.getByRole('button', { name: 'Download' }).click();
  expect((await saving).suggestedFilename()).toBe('plan.pdf');

  const program = fileOf(page, 'setup.exe');
  await expect(program).toContainText('Open this only if you expected it from Ivy.');
  await expect(program.getByRole('button', { name: 'Show picture' })).toHaveCount(0);
  await expect(plan).not.toContainText('Open this only if');
});

test('expired, damaged and unreachable files each say so, and blame nobody', async ({ page }) => {
  await open(page);
  const old = fileOf(page, 'old.zip');
  await expect(old).toContainText(
    'This file is no longer available. The server removes files after a while.',
  );
  await expect(old.getByRole('button', { name: 'Download' })).toHaveCount(0);
  expect(await opened(page)).toEqual([]);

  for (const [name, button, words] of [
    ['damaged.jpg', 'Show picture', 'This file can’t be opened. It isn’t the file that was sent.'],
    [
      'gone.pdf',
      'Download',
      'This file is no longer available. The server removes files after a while.',
    ],
    ['offline.pdf', 'Download', 'The file didn’t load. Try again later.'],
  ] as const) {
    await fileOf(page, name).getByRole('button', { name: button }).click();
    await expect(fileOf(page, name).locator('.df-file__problem')).toHaveText(words);
  }
  await expect(ivy(page).locator('img')).toHaveCount(0);
});

test('under the curtain neither a name nor a picture is seen', async ({ page }) => {
  const chat = await openMasked(page);
  await expect(chat.locator('.df-file__name').first()).toBeVisible();
  for (const name of ['photo.jpg', 'plan.pdf', 'setup.exe', 'mine.png', 'Ivy']) {
    await expect(chat.getByText(name)).toHaveCount(0);
  }
  await expect(chat.getByRole('button', { name: /Show picture|Download/ })).toHaveCount(0);
  await expect(chat.getByText('Turn off Privacy Curtain to open this file.').first()).toBeVisible();
  await expect(chat.locator('img:not([role])')).toHaveCount(0);
  expect(await opened(page)).toEqual([]);
});

test('a quote of a file shows its name, and deleting one says what stays', async ({ page }) => {
  const chat = await open(page);
  await expect(chat.locator('.df-chat__quote')).toHaveText('You: mine.png');
  await chat
    .getByRole('button', { name: /^Actions for your message/ })
    .last()
    .click();
  await expect(page.getByRole('menuitem', { name: 'Edit', exact: true })).toHaveCount(0);
  await page.getByRole('menuitem', { name: 'Delete', exact: true }).click();
  await expect(messenger(page)).toContainText(
    /The locked file stays on DayFlow’s server until the server removes it\. Nobody can open it without this message\./,
  );
  await messenger(page).getByRole('button', { name: 'Delete for everyone' }).click();
  await expect(chat.getByText('You deleted this message.')).toBeVisible();
});

test('a report names a file and says that it is not sent', async ({ page }) => {
  const chat = await open(page);
  await fileOf(page, 'plan.pdf')
    .getByRole('button', { name: /^Actions for Ivy/ })
    .click();
  await page.getByRole('menuitem', { name: 'Report', exact: true }).click();
  await expect(messenger(page)).toContainText('File: plan.pdf. The file itself isn’t sent.');
  await messenger(page).getByLabel('Spam or fraud').check();
  await messenger(page).getByLabel('What happened?').fill('Not wanted.');
  await messenger(page).getByRole('button', { name: 'Look at the report', exact: true }).click();
  await expect(messenger(page)).toContainText('File: plan.pdf. The file itself isn’t sent.');
  await expect(messenger(page)).toContainText('The plan');
  await expect(chat).toBeAttached();
});
