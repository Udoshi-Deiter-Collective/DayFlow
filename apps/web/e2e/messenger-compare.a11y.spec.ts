import { expect, type Page, test } from '@playwright/test';
import { expectCleanAxe } from './fixtures/axe.js';
import { expectFits, messenger, STATES_URL, showState } from './fixtures/messenger.js';

/** Comparing seven emoji with a device of one's own or with a contact: E1 to E5 (plan 25). */

const heading = (page: Page, name: string) =>
  messenger(page).getByRole('heading', { name, level: 3 });
const button = (page: Page, name: string) =>
  messenger(page).getByRole('button', { name, exact: true });
const press = (page: Page, name: string) => button(page, name).click();
const other = (page: Page, act: 'accept' | 'same' | 'different' | 'end') =>
  page.evaluate((name) => window.compare?.[name](), act);
const asks = (page: Page, fromDevice: boolean) =>
  page.evaluate((own) => window.compare?.ask(own), fromDevice);

const STATES = [
  'E1-device',
  'E1-contact',
  'E1-contact-unconfirmed',
  'E1-contact-unconfirmed&masked=1',
  'E1-failed',
  'E2',
  'E3',
  'E4-device',
  'E4-contact',
  'E4-contact&masked=1',
  'E5-device',
  'E5-contact',
  'E-ended',
  'E-incoming',
  'E-incoming&masked=1',
];

for (const theme of ['light', 'dark'] as const) {
  for (const width of [1280, 320]) {
    test(`the comparison is clean: ${theme}, ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      for (const state of [...STATES, 'E3-agreed']) {
        await showState(page, state, `&theme=${theme}`);
        const label = `${state}, ${theme}, ${width}`;
        await expectCleanAxe(page, label);
        await expectFits(page, label);
        if (state !== 'E3-agreed') {
          await expect(messenger(page).getByRole('heading', { level: 3 })).toBeFocused();
        }
      }
    });
  }
}

test('E3 fits at 200% zoom and in forced colours', async ({ page }) => {
  // What a window of 1280 pixels leaves at 200%.
  await page.setViewportSize({ width: 640, height: 400 });
  await page.emulateMedia({ forcedColors: 'active' });
  await showState(page, 'E3');
  await expectFits(page, 'E3 at 200%, forced colours');
  await expect(messenger(page).getByRole('listitem')).toHaveCount(7);
  // Each picture keeps its frame where colours are forced.
  const border = await messenger(page)
    .getByRole('listitem')
    .first()
    .evaluate((el) => getComputedStyle(el).borderTopWidth);
  expect(border).toBe('1px');
});

test('E3 reads seven names in order, and neither button is the main one', async ({ page }) => {
  await showState(page, 'E3');
  const pictures = messenger(page).getByRole('list', { name: 'The 7 pictures, in order' });
  await expect(pictures.getByRole('listitem')).toHaveText([
    /Dog$/,
    /Key$/,
    /Tree$/,
    /Moon$/,
    /Hat$/,
    /Fish$/,
    /Bell$/,
  ]);
  // A reader hears the names, which must match, and never the pictures.
  await expect(pictures.locator('[aria-hidden="true"]')).toHaveCount(7);
  await expect(messenger(page).locator('.df-auth-btn--primary')).toHaveCount(0);
  const [same, different] = [button(page, 'They are the same'), button(page, 'They are different')];
  expect(await same.getAttribute('class')).toBe(await different.getAttribute('class'));
  // The focus is on the heading, not on "same".
  await expect(heading(page, 'Do both screens show the same?')).toBeFocused();
});

test('E1 says for whom the seven pictures speak', async ({ page }) => {
  const own = await showState(page, 'E1-device');
  await expect(heading(page, 'Compare emoji with Edge on Windows')).toBeFocused();
  await expect(own).toContainText('Open DayFlow Messenger on Edge on Windows now.');
  await expect(own).toContainText('you are confirming that device and no other');

  const contact = await showState(page, 'E1-contact');
  await expect(contact).toContainText('Do this in person or on a call where you know the voice.');
  await expect(contact).toContainText('Don’t send the pictures in a message.');

  const warned = await showState(page, 'E1-contact-unconfirmed');
  await expect(warned).toContainText('Ben has a device that isn’t confirmed.');
});

test('under the Privacy Curtain no contact is named', async ({ page }) => {
  for (const state of ['E1-contact-unconfirmed', 'E4-contact', 'E-incoming']) {
    const shown = await showState(page, state, '&masked=1');
    await expect(shown).not.toContainText('Ben');
  }
  await showState(page, 'E4-contact', '&masked=1');
  await expect(heading(page, 'This person is confirmed')).toBeFocused();
});

test('a comparison with an own device runs from D2 to E4 and back to D1', async ({ page }) => {
  await showState(page, 'devices-flow');
  await press(page, 'Check Edge on Windows');
  await press(page, 'It’s mine, compare emoji');
  await expect(heading(page, 'Compare emoji with Edge on Windows')).toBeFocused();
  await press(page, 'Start comparing');
  await expect(heading(page, 'Waiting for Edge on Windows')).toBeFocused();
  await expect(messenger(page)).toContainText('Open DayFlow Messenger there and choose “Compare”.');
  await other(page, 'accept');
  await expect(heading(page, 'Do both screens show the same?')).toBeFocused();
  await press(page, 'They are the same');
  // The buttons are gone, so the focus goes to what took their place.
  const waiting = messenger(page).getByText('Waiting for the other side to answer.');
  await expect(waiting).toBeFocused();
  await expect(button(page, 'They are the same')).toHaveCount(0);
  await expect(button(page, 'Stop comparing')).toBeVisible();
  await other(page, 'same');
  await expect(heading(page, 'Edge on Windows is confirmed')).toBeFocused();
  await press(page, 'Done');
  await expect(heading(page, 'Devices and recovery key')).toBeFocused();
});

test('different pictures confirm nobody, and a comparison can begin again', async ({ page }) => {
  await showState(page, 'compare-flow');
  await press(page, 'Start comparing');
  await other(page, 'accept');
  await press(page, 'They are different');
  await expect(heading(page, 'Ben is not confirmed')).toBeFocused();
  await expect(messenger(page)).toContainText('don’t send anything private.');
  await expect(messenger(page)).not.toContainText('sign that device out');
  await press(page, 'Compare again');
  await expect(heading(page, 'Waiting for Ben')).toBeFocused();
  // The other side says "different".
  await other(page, 'accept');
  await other(page, 'different');
  await expect(heading(page, 'Ben is not confirmed')).toBeFocused();
  await press(page, 'Close');
  await expect(page.getByText('Closed')).toBeVisible();
});

test('a comparison that ended is told apart from one that differed', async ({ page }) => {
  await showState(page, 'compare-flow');
  await press(page, 'Start comparing');
  await other(page, 'end');
  await expect(heading(page, 'The comparison ended')).toBeFocused();
  await expect(messenger(page)).toContainText('Nothing was confirmed.');
  await expect(messenger(page)).not.toContainText('The pictures were different');
  await press(page, 'Compare again');
  await expect(heading(page, 'Waiting for Ben')).toBeFocused();
  await press(page, 'Stop comparing');
  await expect(page.getByText('Closed')).toBeVisible();
});

test('a comparison that cannot begin says so, and never why', async ({ page }) => {
  await showState(page, 'compare-flow', '&cannot=1&unconfirmed=1');
  await expect(messenger(page)).toContainText('Ben has a device that isn’t confirmed.');
  await press(page, 'Start comparing');
  await expect(messenger(page).getByRole('status')).toHaveText(
    'A comparison can’t begin right now. Try again later.',
  );
  await expect(heading(page, 'Compare emoji with Ben')).toBeVisible();
});

test('a request from the other side asks first, and can be refused', async ({ page }) => {
  await showState(page, 'compare-flow-incoming');
  await asks(page, false);
  await expect(heading(page, 'Ben wants to compare emoji')).toBeVisible();
  await expect(messenger(page)).toContainText('Only continue if you started this or expect it.');
  await press(page, 'Compare');
  await expect(heading(page, 'Do both screens show the same?')).toBeFocused();
  await press(page, 'They are the same');
  await other(page, 'same');
  await expect(heading(page, 'Ben is confirmed')).toBeFocused();

  await showState(page, 'compare-flow-incoming');
  await asks(page, true);
  await expect(heading(page, 'Your other device wants to compare emoji')).toBeVisible();
  await press(page, 'Not now');
  await expect(page.getByText('Closed')).toBeVisible();
});

/** The chats, where the devices and a comparison open from. */
const chats = async (page: Page): Promise<void> => {
  await page.goto(`${STATES_URL}/?state=M1&more=1&place=1`);
  await page.getByRole('navigation', { name: 'Chats' }).waitFor();
};

test('the settings of the chats lead to the devices', async ({ page }) => {
  await chats(page);
  await page.getByRole('button', { name: 'Messages menu' }).press('Enter');
  await expect(page.getByRole('menuitem').first()).toBeFocused();
  await page.getByRole('menuitem', { name: 'Message settings' }).press('Enter');
  await press(page, 'Devices and recovery key');
  await expect(page.getByText('Place: D1')).toBeVisible();
  // One dialog at a time.
  await expect(messenger(page)).toHaveCount(0);
});

test('a request to compare opens while the chats are open, with the name the chats know', async ({
  page,
}) => {
  await chats(page);
  await expect(page.getByText(/^Place:/)).toHaveCount(0);
  await page.evaluate(() =>
    (window as unknown as { fake: { asks(n: string): void } }).fake.asks('ben'),
  );
  await expect(page.getByText('Place: asked by Ben')).toBeVisible();
});

test('C1 offers the comparison, and it opens for that contact', async ({ page }) => {
  await chats(page);
  await page
    .getByRole('navigation', { name: 'Chats' })
    .locator('.df-chats__row')
    .filter({ has: page.locator('.df-chats__name', { hasText: 'Eva' }) })
    .press('Enter');
  await page.locator('.df-chat').waitFor();
  await page.keyboard.type('Hello Eva');
  await page.keyboard.press('Enter');
  // "Don't send yet" stays first.
  await expect(messenger(page).locator('.df-msg__actions button').first()).toHaveText(
    'Don’t send yet',
  );
  await press(page, 'Compare emoji with Eva');
  await expect(page.getByText('Place: compare with Eva')).toBeVisible();
});
