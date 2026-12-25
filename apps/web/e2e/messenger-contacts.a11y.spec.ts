import { expect, test } from '@playwright/test';
import { expectCleanAxe } from './fixtures/axe.js';
import { expectFits, messenger, showState } from './fixtures/messenger.js';
import { scanQr } from './fixtures/qr.js';

/** M4: contacts and invites. */

const STATES = [
  'M4',
  'M4&masked=1',
  'M4-empty',
  'M4-new-chat',
  'M4-invite',
  'M4-link',
  'M4-link&masked=1',
  'M4-code',
  'M4-use',
  'M4-request',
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
      }
    });
  }
}

test('an invite is made with the keyboard, and its link is shown once', async ({ page }) => {
  const dialog = await showState(page, 'M4');
  await dialog.getByRole('button', { name: 'Invite someone' }).press('Enter');
  await dialog.getByRole('button', { name: 'Make invite' }).press('Enter');
  await expect(dialog.getByRole('heading', { name: 'Your link' })).toBeFocused();
  await expect(dialog.getByLabel('Your link')).toHaveValue(/\/messages#invite=x{43}$/);
  await dialog.getByRole('button', { name: 'Done' }).press('Enter');
  await expect(dialog.getByRole('heading', { name: 'Contacts', exact: true })).toBeFocused();
  await expect(dialog).not.toContainText('xxxx');
});

test('the QR code holds exactly the link, in both themes, and not under the curtain', async ({
  page,
}) => {
  for (const theme of ['light', 'dark']) {
    const dialog = await showState(page, 'M4-link', `&theme=${theme}`);
    const link = await dialog.getByLabel('Your link').inputValue();
    const code = dialog.getByRole('img', { name: /^QR code of this invite/ });
    expect(await scanQr(page, code), theme).toBe(link);
    await expect(dialog).toContainText('It is the same link.');
  }
  // A camera reads it from across a room. The link stays, for the one at the screen.
  const dialog = await showState(page, 'M4-link', '&masked=1');
  await expect(dialog.getByRole('img')).toHaveCount(0);
  await expect(dialog.locator('svg.df-contacts__qr')).toHaveCount(0);
  await expect(dialog).toContainText('Turn off Privacy Curtain to show the QR code.');
  await expect(dialog.getByLabel('Your link')).toHaveValue(/\/messages#invite=x{43}$/);
});

test('a typed code is sent, and every refusal reads the same', async ({ page }) => {
  let dialog = await showState(page, 'M4-use');
  await dialog.getByLabel('Link or code').fill('7k2qf m9xr4');
  await page.keyboard.press('Enter');
  await expect(dialog.getByRole('heading', { name: 'Request sent' })).toBeFocused();
  await expect(page).toHaveTitle('7K2QFM9XR4');
  const refused = 'This invite can’t be used. Ask the person for a new one.';
  dialog = await showState(page, 'M4-use', '&answer=refused');
  for (const typed of ['7K2QF-M9XR4', 'not an invite']) {
    await dialog.getByLabel('Link or code').fill(typed);
    await page.keyboard.press('Enter');
    await expect(dialog.getByRole('alert')).toHaveText(refused);
  }
});

test('after an answer the focus goes to the next request', async ({ page }) => {
  const dialog = await showState(page, 'M4');
  await dialog.getByRole('button', { name: 'Accept Ben' }).press('Enter');
  await expect(dialog.getByRole('button', { name: 'Accept Dan' })).toBeFocused();
  await expect(dialog.getByRole('button', { name: 'Write to Ben' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Decline Dan' }).press('Enter');
  await expect(
    messenger(page).getByRole('heading', { name: 'Contacts', exact: true }),
  ).toBeFocused();
});
