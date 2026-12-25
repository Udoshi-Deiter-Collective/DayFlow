import { expect, type Locator, type Page, test } from '@playwright/test';
import { expectCleanAxe } from './fixtures/axe.js';
import { expectFits, messenger, STATES_URL } from './fixtures/messenger.js';

/** The page with all its dialogs: which place leads where, and where the focus goes afterwards. */

const STATES_PAGE = `${STATES_URL}/`;
const list = (page: Page): Locator => page.getByRole('navigation', { name: 'Chats' });
const rowOf = (page: Page, name: string): Locator =>
  list(page)
    .locator('.df-chats__row')
    .filter({ has: page.locator('.df-chats__name', { hasText: name }) });
const heading = (page: Page, name: string | RegExp): Locator =>
  messenger(page).getByRole('heading', { name, level: 3 });
const inDialog = (page: Page, name: string | RegExp): Promise<void> =>
  messenger(page).getByRole('button', { name }).press('Enter');
const show = async (page: Page, query = ''): Promise<void> => {
  await page.goto(`${STATES_PAGE}?state=M1&more=1${query}`);
  await list(page).waitFor();
};
const openChat = async (page: Page, name: string, query = ''): Promise<void> => {
  await show(page, query);
  await rowOf(page, name).press('Enter');
  await page.locator('.df-chat').waitFor();
};
/** A menu and one of its entries, by keyboard. */
const choose = async (page: Page, menu: Locator, entry: string): Promise<void> => {
  await menu.press('Enter');
  // The menu takes the focus a frame later. An Enter before that would press its first entry.
  await expect(page.getByRole('menuitem').first()).toBeFocused();
  await page.getByRole('menuitem', { name: entry, exact: true }).press('Enter');
};
const theirs = (page: Page): Locator =>
  page.getByRole('button', { name: /^Actions for (?!your|the chat).*message/ });
const mine = (page: Page): Locator =>
  page.getByRole('button', { name: /^Actions for your message/ });

interface Way {
  readonly place: string;
  readonly chat: string;
  readonly of: 'theirs' | 'mine' | 'chat';
  readonly entry: string;
  readonly leadsTo: string | RegExp;
}
/** Every way out of a chat, as 04-UI-SPEC M2 names it. */
const WAYS: readonly Way[] = (
  [
    ['Maria', 'theirs', 'Report', 'Report Maria (1 of 2)'],
    ['Maria', 'theirs', 'Block Maria', 'Block Maria?'],
    ['Maria', 'theirs', 'Leave this chat', 'Leave this chat with Maria?'],
    ['Maria', 'mine', 'Leave this chat', 'Leave this chat with Maria?'],
    ['Maria', 'mine', 'Report or block…', 'Maria'],
    ['Maria', 'chat', 'Leave this chat', 'Leave this chat with Maria?'],
    ['Maria', 'chat', 'Report or block…', 'Maria'],
    ['Book club', 'theirs', 'Report', 'Report Lea (1 of 2)'],
    ['Book club', 'theirs', 'Block Lea', 'Block Lea?'],
    ['Book club', 'theirs', 'Leave this chat', 'Leave “Book club”?'],
    ['Book club', 'mine', 'Leave this chat', 'Leave “Book club”?'],
    ['Book club', 'mine', 'Report or block…', 'Book club'],
    ['Book club', 'chat', 'People', 'Book club'],
    ['Book club', 'chat', 'Leave this chat', 'Leave “Book club”?'],
  ] as const
).map(([chat, of, entry, leadsTo]) => ({
  ...{ chat, of, entry, leadsTo },
  place: `${chat}, ${of}`,
}));

for (const { place, chat, of, entry, leadsTo } of WAYS) {
  test(`${place}: ${entry}`, async ({ page }) => {
    await openChat(page, chat);
    const menu =
      of === 'chat'
        ? page.getByRole('button', { name: `Actions for the chat with ${chat}` })
        : (of === 'mine' ? mine(page) : theirs(page)).last();
    await choose(page, menu, entry);
    await expect(heading(page, leadsTo)).toBeFocused();
    await expect(messenger(page)).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(messenger(page)).toHaveCount(0);
    // Back where it came from: at the message, or at the button of the chat.
    const holder = page.locator(':focus');
    await expect(holder).toHaveCount(1);
    await expect(
      of === 'chat' ? menu : page.locator('.df-chat__messages').locator(':focus'),
    ).toBeFocused();
  });
}

test('every message has its ways out, whatever its state', async ({ page }) => {
  await openChat(page, 'Ben');
  const menus = page.locator('.df-chat__message').getByRole('button', { name: /^Actions for/ });
  const count = await menus.count();
  expect(count).toBeGreaterThan(9);
  for (let index = 0; index < count; index += 1) {
    const menu = menus.nth(index);
    const isMine = /your message/.test((await menu.getAttribute('aria-label')) ?? '');
    await menu.press('Enter');
    const items = page.getByRole('menuitem');
    await expect(items.first()).toBeVisible();
    const labels = await items.allInnerTexts();
    expect(labels).toEqual(
      expect.arrayContaining(
        isMine
          ? ['Leave this chat', 'Report or block…']
          : ['Report', 'Block Ben', 'Leave this chat'],
      ),
    );
    await page.keyboard.press('Escape');
  }
});

test('from the person: report, then block, one dialog at a time', async ({ page }) => {
  await openChat(page, 'Maria');
  await choose(page, mine(page).last(), 'Report or block…');
  await inDialog(page, 'Report');
  await expect(heading(page, 'Report Maria (1 of 2)')).toBeFocused();
  await expect(messenger(page)).toHaveCount(1);
  await messenger(page).getByLabel('A threat or violence').press('Space');
  await messenger(page).getByLabel('What happened?').fill('Example');
  await messenger(page).getByRole('checkbox').last().press('Space');
  await inDialog(page, 'Look at the report');
  await inDialog(page, 'Send report');
  await expect(heading(page, 'Report sent')).toBeFocused();
  await inDialog(page, 'Block Maria');
  await expect(heading(page, 'Block Maria?')).toBeFocused();
  await expect(messenger(page)).toContainText('Hiking group (4 people)');
  await inDialog(page, 'Block and leave 2 chats');
  await expect(heading(page, 'Maria is blocked')).toBeFocused();
  await expect(rowOf(page, 'Maria')).toHaveCount(0);
  await expect(rowOf(page, 'Hiking group')).toHaveCount(0);
  await inDialog(page, 'Done');
  await expect(page.locator('.df-chat')).toHaveCount(0);
  // The chat is gone, so the list has the focus.
  await expect(list(page).locator(':focus')).toHaveCount(1);

  await choose(page, page.getByRole('button', { name: 'Messages menu' }), 'Message settings');
  await inDialog(page, 'Blocked people');
  await inDialog(page, 'Unblock Maria');
  await inDialog(page, 'Unblock');
  await expect(messenger(page)).toContainText('You haven’t blocked anyone.');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Messages menu' })).toBeFocused();
});

test('after leaving, the chat is gone and the focus is in the list', async ({ page }) => {
  await openChat(page, 'Book club');
  await choose(page, theirs(page).last(), 'Leave this chat');
  await inDialog(page, 'Leave group');
  await expect(messenger(page)).toHaveCount(0);
  await expect(rowOf(page, 'Book club')).toHaveCount(0);
  await expect(list(page).locator(':focus')).toHaveCount(1);
});

test('people of a group: report, block, write, remove', async ({ page }) => {
  await openChat(page, 'Hiking group');
  const people = async (name: string): Promise<void> => {
    await choose(
      page,
      page.getByRole('button', { name: 'Actions for the chat with Hiking group' }),
      'People',
    );
    await inDialog(page, `More about ${name}`);
  };
  await people('Ben');
  await inDialog(page, 'Report');
  await expect(heading(page, 'Report Ben (1 of 2)')).toBeFocused();
  await page.keyboard.press('Escape');
  await people('Ben');
  await inDialog(page, 'Block');
  await expect(heading(page, 'Block Ben?')).toBeFocused();
  await page.keyboard.press('Escape');
  await people('Tom');
  // Tom wrote nothing in this group and nothing elsewhere.
  await expect(messenger(page).getByRole('button', { name: 'Report' })).toHaveCount(0);
  await inDialog(page, 'Remove from group');
  await expect(messenger(page)).not.toContainText('Tom');
  await page.keyboard.press('Escape');
  await people('Maria');
  await inDialog(page, 'Write');
  await expect(page.getByRole('region', { name: 'Chat with Maria', exact: true })).toBeVisible();
});

test('contacts: report, remove, block, and a new group', async ({ page }) => {
  await show(page);
  const contacts = list(page).getByRole('button', { name: 'Contacts' });
  const menu = async (name: string, entry: string): Promise<void> => {
    await contacts.press('Enter');
    await choose(
      page,
      messenger(page).getByRole('button', { name: `Actions for ${name}`, exact: true }),
      entry,
    );
  };
  for (const [entry, leadsTo] of [
    ['Report', 'Report Maria (1 of 2)'],
    ['Remove contact', 'Remove Maria from your contacts?'],
    ['Block', 'Block Maria?'],
  ] as const) {
    await menu('Maria', entry);
    await expect(heading(page, leadsTo)).toBeFocused();
    await expect(messenger(page)).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(contacts).toBeFocused();
  }
  // Cem never wrote.
  await contacts.press('Enter');
  await messenger(page).getByRole('button', { name: 'Actions for Cem' }).press('Enter');
  await expect(page.getByRole('menuitem', { name: 'Block' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Report' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');

  await list(page).getByRole('button', { name: 'New chat' }).press('Enter');
  await inDialog(page, 'New group');
  await expect(heading(page, 'New group')).toBeFocused();
  await messenger(page).getByLabel('Name of the group').fill('Choir');
  await messenger(page).getByLabel('Cem').press('Space');
  await inDialog(page, 'Make group');
  await expect(page.getByRole('region', { name: 'Chat with Choir', exact: true })).toBeVisible();
});

test('an invitation to a group is joined or declined', async ({ page }) => {
  const look = (): Promise<void> =>
    list(page).getByRole('button', { name: 'Look at the invitation from Ann' }).press('Enter');
  await show(page);
  await look();
  await inDialog(page, 'Decline');
  await expect(messenger(page)).toHaveCount(0);
  await expect(list(page).getByText('invites you to a group')).toHaveCount(0);
  await show(page);
  await look();
  await expect(heading(page, 'Ann invites you to a group')).toBeFocused();
  await inDialog(page, 'Join');
  await expect(page.locator('.df-chat')).toBeVisible();
  // Ann is no contact, and nobody else is there.
  await expect(page.locator('.df-chat')).toContainText(
    'You can’t write in this group right now. You can still read it or leave.',
  );
  await expect(page.getByRole('textbox')).toHaveCount(0);
});

for (const theme of ['light', 'dark'] as const) {
  test(`dialogs over the page are clean: ${theme}, 320px`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 800 });
    await openChat(page, 'Maria', `&theme=${theme}`);
    await mine(page).last().press('Enter');
    await expect(page.locator('.df-msg-menu button').first()).toBeFocused();
    await page.getByRole('button', { name: 'Report or block…' }).press('Enter');
    await expect(heading(page, 'Maria')).toBeFocused();
    await expectCleanAxe(page, `person, ${theme}`);
    await expectFits(page, `person, ${theme}`);
    await inDialog(page, 'Block');
    await expect(heading(page, 'Block Maria?')).toBeFocused();
    await expectCleanAxe(page, `block, ${theme}`);
    await expectFits(page, `block, ${theme}`);
  });
}
