import { expect, type Locator, type Page, test } from '@playwright/test';
import { expectCleanAxe } from './fixtures/axe.js';
import { messenger, STATES_URL } from './fixtures/messenger.js';
import type { FakeControls } from './messenger-states/fakes.js';

/** M1 and M2: the list and the conversation. */

const STATES_PAGE = `${STATES_URL}/`;
const list = (page: Page): Locator => page.getByRole('navigation', { name: 'Chats' });
const chat = (page: Page, name: string): Locator =>
  page.getByRole('region', { name: `Chat with ${name}`, exact: true });
const rowOf = (page: Page, name: string): Locator =>
  list(page)
    .locator('.df-chats__row')
    .filter({ has: page.locator('.df-chats__name', { hasText: name }) });
/** Nothing sticks out at the side, and no control is too small to press. */
const expectFits = async (page: Page, label: string): Promise<void> => {
  const found = await page.evaluate(() => {
    const root = document.querySelector('.df-chats');
    const buttons = [...(root?.querySelectorAll('button') ?? [])].filter((el) =>
      el.checkVisibility(),
    );
    return {
      width: document.documentElement.scrollWidth - window.innerWidth,
      cut: [...(root?.querySelectorAll('.df-chats__list, .df-chat') ?? [])].some(
        (el) => el.scrollWidth > el.clientWidth,
      ),
      small: buttons
        .filter((el) => el.getBoundingClientRect().height < 24)
        .map((el) => el.textContent),
    };
  });
  expect(found, label).toEqual({ width: 0, cut: false, small: [] });
};
const show = async (page: Page, state: string): Promise<void> => {
  await page.goto(`${STATES_PAGE}?state=${state}`);
  await list(page).waitFor();
};
const open = async (page: Page, name: string, query = '&more=1'): Promise<Locator> => {
  await show(page, `M1${query}`);
  await rowOf(page, name).click();
  await chat(page, name).waitFor();
  return chat(page, name);
};
const field = (page: Page): Locator => page.getByRole('textbox');
const act = (page: Page, name: string, text: string): Promise<void> =>
  page.evaluate(
    ([who, what]) => (window as unknown as { fake: FakeControls }).fake.say(who ?? '', what ?? ''),
    [name, text],
  );

for (const theme of ['light', 'dark'] as const) {
  for (const width of [1280, 320]) {
    test(`list and chats are clean: ${theme}, ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      for (const state of ['M1', 'M1&masked=1', 'M1-no-contacts', 'M1-no-chats']) {
        await show(page, `${state}&theme=${theme}`);
        await expectCleanAxe(page, `${state}, ${theme}, ${width}`);
        await expectFits(page, `${state}, ${theme}, ${width}`);
      }
      for (const name of ['Maria', 'Book club', 'Ben', 'Lea', 'Cem', 'Eva']) {
        await open(page, name, `&more=1&theme=${theme}`);
        await expectCleanAxe(page, `${name}, ${theme}, ${width}`);
        await expectFits(page, `${name}, ${theme}, ${width}`);
      }
    });
  }
}

test('text of others is never markup', async ({ page }) => {
  const ben = await open(page, 'Ben');
  await expect(ben.getByText('<img src=x')).toBeVisible();
  await expect(ben.locator('img, .df-chat__text a')).toHaveCount(0);
  await expect(page).not.toHaveTitle('markup');
});

test('a message is written, answered and edited with the keyboard', async ({ page }) => {
  const maria = await open(page, 'Maria');
  await expect(field(page)).toBeFocused();
  await page.keyboard.type('Yes, I am');
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.type('See you');
  await page.keyboard.press('Enter');
  await expect(maria.locator('.df-chat__text').last()).toHaveText('Yes, I am\nSee you');
  await expect(field(page)).toHaveValue('');
  await expect(field(page)).toBeFocused();
  // Sent by now: only then it can be edited. "Sent" is the time alone.
  await page.waitForTimeout(200);

  await page.keyboard.type('unsent');
  await maria
    .getByRole('button', { name: /^Actions for your message/ })
    .last()
    .press('Enter');
  // The menu puts the focus on its first entry, and that must not happen between focus and Enter.
  await expect(page.getByRole('menuitem').first()).toBeFocused();
  await page.getByRole('menuitem', { name: 'Edit', exact: true }).press('Enter');
  await expect(field(page)).toBeFocused();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('No');
  await page.keyboard.press('Enter');
  await expect(maria.locator('.df-chat__message').last()).toContainText('Edited');
  // The text that was there before the edit is still there.
  await expect(field(page)).toHaveValue('unsent');
  await page.keyboard.press('Escape');
  await expect(rowOf(page, 'Maria')).toBeFocused();
});

test('an unsent text survives leaving the chat, and a refusal', async ({ page }) => {
  await open(page, 'Maria', '&refuses=1');
  await page.keyboard.type('Keep me');
  await page.keyboard.press('Enter');
  await expect(page.getByText('Not sent. Try again later.')).toBeVisible();
  await expect(field(page)).toHaveValue('Keep me');
  await rowOf(page, 'Tom').click();
  await expect(field(page)).toHaveValue('');
  await rowOf(page, 'Maria').click();
  await expect(field(page)).toHaveValue('Keep me');
});

test('a changed contact is asked about before anything is sent', async ({ page }) => {
  const eva = await open(page, 'Eva');
  await page.keyboard.type('Hello Eva');
  await page.keyboard.press('Enter');
  await expect(messenger(page)).toBeVisible();
  await messenger(page).getByRole('button', { name: 'Don’t send yet' }).click();
  await expect(eva.locator('.df-chat__text')).toHaveCount(1);
  await expect(field(page)).toHaveValue('Hello Eva');
  await field(page).press('Enter');
  await messenger(page).getByRole('button', { name: 'Send without checking' }).click();
  await expect(eva.locator('.df-chat__text')).toHaveCount(2);
});

test('older messages keep the place, and new ones do not pull the reader down', async ({
  page,
}) => {
  const dan = await open(page, 'Dan');
  const box = dan.locator('.df-chat__messages');
  await expect(dan.locator('.df-chat__message')).toHaveCount(30);
  const marked = dan.getByText('Message 46', { exact: true });
  await dan.getByRole('button', { name: 'Show earlier messages' }).scrollIntoViewIfNeeded();
  const before = (await marked.boundingBox())?.y ?? 0;
  await dan.getByRole('button', { name: 'Show earlier messages' }).click();
  await expect(dan.locator('.df-chat__message')).toHaveCount(60);
  expect(Math.abs(((await marked.boundingBox())?.y ?? 0) - before)).toBeLessThan(4);
  const top = await box.evaluate((el) => el.scrollTop);
  await act(page, 'dan', 'Something new');
  await expect(dan.getByRole('button', { name: 'New messages below' })).toBeVisible();
  expect(await box.evaluate((el) => el.scrollTop)).toBe(top);
  await dan.getByRole('button', { name: 'New messages below' }).click();
  await expect(dan.getByText('Something new', { exact: true })).toBeInViewport();
});

test('reactions, deleting and "Nothing to answer"', async ({ page }) => {
  const maria = await open(page, 'Maria');
  await maria
    .getByRole('button', { name: /^Actions for Maria/ })
    .last()
    .click();
  await page.getByRole('menuitem', { name: 'React', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Heart', exact: true }).click();
  await maria.getByRole('button', { name: 'Heart, 1 person, you too' }).click();
  await expect(maria.locator('.df-chat__reaction')).toHaveCount(0);

  await maria
    .getByRole('button', { name: /^Actions for your message/ })
    .first()
    .click();
  await page.getByRole('menuitem', { name: 'Delete', exact: true }).click();
  await messenger(page).getByRole('button', { name: 'Delete for everyone' }).click();
  await expect(maria.getByText('You deleted this message.')).toBeVisible();

  await maria.getByRole('button', { name: 'Actions for the chat with Maria' }).click();
  await page.getByRole('menuitem', { name: 'Nothing to answer' }).click();
  await expect(
    list(page).locator('section', { hasText: 'Other chats' }).getByText('Maria'),
  ).toBeVisible();
});

test('on a phone the list and the chat take turns', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await open(page, 'Tom', '');
  await expect(list(page)).toBeHidden();
  await page.getByRole('button', { name: 'Back to chats' }).click();
  await expect(rowOf(page, 'Tom')).toBeFocused();
});

test('offline, a message says that it waits', async ({ page }) => {
  const maria = await open(page, 'Maria', '&offline=1');
  await expect(maria).toContainText('You’re offline.');
  await field(page).fill('Later');
  await page.keyboard.press('Enter');
  await expect(maria.locator('.df-chat__message').last()).toContainText('Waiting to be sent');
});
