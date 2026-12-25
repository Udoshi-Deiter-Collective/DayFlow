import { expect, type Page, test } from '@playwright/test';
import { expectCleanAxe } from './fixtures/axe.js';
import { expectFits, messenger, showState } from './fixtures/messenger.js';

/** Devices, backup and a new key: D1 to D3 and N1 (plan 25). */

const heading = (page: Page, name: string) =>
  messenger(page).getByRole('heading', { name, level: 3 });
const button = (page: Page, name: string) =>
  messenger(page).getByRole('button', { name, exact: true });
const press = (page: Page, name: string) => button(page, name).click();

/** In parts, so that each fits into the time of one test. */
const STATES: Readonly<Record<string, readonly string[]>> = {
  D1: [
    'D1',
    'D1-alone',
    'D1-stranger',
    'D1-unknown-trust',
    'D1-unsigned',
    'D1-failed',
    'D1-failed-first',
    'D1-loading',
    'D1-key-broken',
    'D1-signed-out',
    'D1-still-signed-in',
    'D1&backup=running',
    'D1&backup=paused',
    'D1&backup=none&no-backup=1',
    'D1&lost=unconfirmed',
    'D1&lost=keys_missing&no-key=1',
    'D1&no-answer=1',
  ],
  'N1, D2 and D3': [
    'N1',
    'N1-nothing-changed',
    'N1-backup-kept',
    'N1&seen=not_restored',
    'N1&seen=backup_unfinished',
    'N1&lost=offline',
    'N1&lost=keys_missing&no-key=1',
    'D2',
    'D3',
    'D3-not-mine',
    'D3-working',
  ],
};

for (const [part, states] of Object.entries(STATES)) {
  for (const theme of ['light', 'dark'] as const) {
    for (const width of [1280, 320]) {
      test(`${part} is clean: ${theme}, ${width}px`, async ({ page }) => {
        await page.setViewportSize({ width, height: 800 });
        for (const state of states) {
          await showState(page, state, `&theme=${theme}`);
          const label = `${state}, ${theme}, ${width}`;
          await expectCleanAxe(page, label);
          await expectFits(page, label);
          await expect(messenger(page).getByRole('heading', { level: 3 })).toBeFocused();
        }
      });
    }
  }
}

test('D1 fits at 200% zoom', async ({ page }) => {
  // What a window of 1280 pixels leaves at 200%.
  await page.setViewportSize({ width: 640, height: 400 });
  await showState(page, 'D1-stranger');
  await expectFits(page, 'D1 at 200%');
});

test('D1 names each device in its buttons, and hides none', async ({ page }) => {
  const shown = await showState(page, 'D1-stranger');
  await expect(shown).toContainText('Firefox on Linux · This device');
  // The order of day and month is the reader's.
  await expect(shown).toContainText(/Chrome on Android · Last used (22 Dec|Dec 22)/);
  await expect(shown).toContainText('Edge on Windows · Last used today');
  await expect(button(page, 'Sign out Chrome on Android')).toBeVisible();
  await expect(button(page, 'Check Edge on Windows')).toBeVisible();
  // A confirmed device needs no check, and this device no button at all.
  await expect(button(page, 'Check Chrome on Android')).toHaveCount(0);
  await expect(button(page, 'Sign out Firefox on Linux')).toHaveCount(0);
  // A device that only the package knows is shown as not confirmed. The relay can't sign it out.
  const stranger = messenger(page).getByRole('listitem').filter({ hasText: 'Unknown device' });
  await expect(stranger).toContainText('Not confirmed');
  await expect(button(page, 'Check Unknown device')).toBeVisible();
  await expect(button(page, 'Sign out Unknown device')).toHaveCount(0);
  await expect(shown).toContainText('Everything on this device is backed up.');
});

test('D1 calls nothing confirmed that the package did not confirm', async ({ page }) => {
  const shown = await showState(page, 'D1-unknown-trust');
  await expect(shown).not.toContainText('Confirmed');
  await expect(shown).not.toContainText('Not confirmed');
  await expect(messenger(page).getByRole('button', { name: /^Check / })).toHaveCount(0);
});

test('D1 says what the backup does, and what is true of this device', async ({ page }) => {
  await expect(await showState(page, 'D1', '&backup=running')).toContainText(
    'Backing up. Keep DayFlow Messenger open until this is done.',
  );
  await expect(await showState(page, 'D1', '&backup=paused')).toContainText(
    'Backup is paused. It continues when DayFlow can reach the server.',
  );
  await expect(await showState(page, 'D1', '&backup=none&no-backup=1')).toContainText(
    'Your messages aren’t backed up. Make a new recovery key to start a backup.',
  );
  await expect(await showState(page, 'D1-alone')).toContainText(
    'Your messages are only on this device. Make sure you know where your recovery key is.',
  );
  const unsigned = await showState(page, 'D1-unsigned');
  await expect(unsigned).toContainText(
    'Not confirmed. DayFlow confirms this device when it can reach the server.',
  );
  await expect(await showState(page, 'D1-key-broken')).toContainText(
    'Your recovery key doesn’t work any more. You can’t send messages until you make a new one.',
  );
});

test('D1 keeps the last list when it cannot be loaded again', async ({ page }) => {
  const failed = await showState(page, 'D1-failed');
  await expect(failed).toContainText('We couldn’t load your devices.');
  await expect(button(page, 'Try again')).toBeVisible();
  await expect(failed).toContainText('Chrome on Android');
});

test('a new key that is not possible says why, and its button stays reachable', async ({
  page,
}) => {
  await showState(page, 'D1', '&lost=unconfirmed');
  const make = button(page, 'Make a new recovery key');
  await expect(make).toHaveAttribute('aria-disabled', 'true');
  await expect(make).toHaveAccessibleDescription('Confirm this device first.');
  await make.focus();
  await expect(make).toBeFocused();
  await make.click({ force: true });
  await expect(heading(page, 'Devices and recovery key')).toBeVisible();
  await expect(button(page, 'Enter my recovery key')).toBeVisible();

  // Where no key works, entering one would be a dead end.
  await showState(page, 'D1', '&lost=keys_missing&no-key=1');
  await expect(button(page, 'Make a new recovery key')).toHaveAccessibleDescription(
    'This device can’t change your recovery key yet.',
  );
  await expect(button(page, 'Use another device')).toBeVisible();
  await expect(button(page, 'Enter my recovery key')).toHaveCount(0);

  await showState(page, 'D1', '&no-answer=1');
  await expect(button(page, 'Make a new recovery key')).toHaveAccessibleDescription(
    'You can do this when DayFlow can reach the server.',
  );
});

test('N1 has no main button, and says for each answer why it is closed', async ({ page }) => {
  const open = await showState(page, 'N1');
  await expect(open).toContainText('Your backed-up messages stay as they are.');
  await expect(open).toContainText('Until the new one is done, this device has the only full copy');
  await expect(messenger(page).locator('.df-auth-btn--primary')).toHaveCount(0);
  await expect(button(page, 'I lost my key')).not.toHaveAttribute('aria-disabled');
  await expect(button(page, 'Someone may have seen my key')).not.toHaveAttribute('aria-disabled');

  await showState(page, 'N1', '&seen=not_restored');
  const seen = button(page, 'Someone may have seen my key');
  await expect(button(page, 'I lost my key')).not.toHaveAttribute('aria-disabled');
  await expect(seen).toHaveAttribute('aria-disabled', 'true');
  await expect(seen).toHaveAccessibleDescription('This device doesn’t have all your messages yet.');
  await expect(button(page, 'Continue getting messages back')).toBeVisible();
  await seen.focus();
  await expect(seen).toBeFocused();

  await showState(page, 'N1', '&seen=backup_unfinished');
  await expect(button(page, 'Someone may have seen my key')).toHaveAccessibleDescription(
    'Wait until your backup is done.',
  );

  // If the first way is closed, so is the second, for the same reason.
  await showState(page, 'N1', '&lost=offline');
  for (const name of ['I lost my key', 'Someone may have seen my key']) {
    await expect(button(page, name)).toHaveAttribute('aria-disabled', 'true');
    await expect(button(page, name)).toHaveAccessibleDescription(
      'You can do this when DayFlow can reach the server.',
    );
  }
});

test('N1 says what a stopped try left behind', async ({ page }) => {
  await expect(await showState(page, 'N1-nothing-changed')).toContainText(
    'Nothing was changed. Throw away the new key you just saved.',
  );
  await expect(await showState(page, 'N1-backup-kept')).toContainText('Your backup was kept.');
});

test('from D1 a new key asks why, and each answer begins its path', async ({ page }) => {
  await showState(page, 'devices-flow');
  await expect(button(page, 'Sign out Chrome on Android')).toBeVisible();
  await press(page, 'Make a new recovery key');
  await expect(heading(page, 'Why do you need a new key?')).toBeFocused();
  await press(page, 'Go back');
  await expect(heading(page, 'Devices and recovery key')).toBeFocused();
  await press(page, 'Make a new recovery key');
  await press(page, 'Someone may have seen my key');
  await expect(messenger(page)).toContainText('New key: seen');

  await showState(page, 'devices-flow');
  await press(page, 'Make a new recovery key');
  await press(page, 'I lost my key');
  await expect(messenger(page)).toContainText('New key: lost');
});

test('without a backup on the server the question is skipped', async ({ page }) => {
  await showState(page, 'devices-flow', '&no-backup=1&backup=none');
  await press(page, 'Make a new recovery key');
  await expect(messenger(page)).toContainText('New key: no_backup');
});

test('a stopped new key opens N1 with its notice, and the reason leads on', async ({ page }) => {
  const shown = await showState(page, 'devices-flow-N1', '&seen=not_restored');
  await expect(heading(page, 'Why do you need a new key?')).toBeFocused();
  await expect(shown).toContainText('Nothing was changed. Throw away the new key you just saved.');
  await press(page, 'Continue getting messages back');
  await expect(messenger(page)).toContainText('Went to: R2');
});

test('D3 signs the other device out, and Escape closes only the question', async ({ page }) => {
  await showState(page, 'devices-flow');
  await press(page, 'Sign out Chrome on Android');
  await expect(heading(page, 'Sign out Chrome on Android?')).toBeFocused();
  await expect(messenger(page)).toContainText('It leaves DayFlow at once, not only messages.');
  await expect(messenger(page)).not.toContainText('remove any passkey you don’t know');
  // The safe button comes first.
  await page.keyboard.press('Tab');
  await expect(button(page, 'Keep it signed in')).toBeFocused();
  await press(page, 'Keep it signed in');
  await expect(heading(page, 'Devices and recovery key')).toBeFocused();
  await expect(button(page, 'Sign out Chrome on Android')).toBeVisible();

  await press(page, 'Sign out Chrome on Android');
  await press(page, 'Sign it out');
  await expect(heading(page, 'Devices and recovery key')).toBeFocused();
  await expect(messenger(page).getByRole('status')).toHaveText('Chrome on Android is signed out.');
  await expect(button(page, 'Sign out Chrome on Android')).toHaveCount(0);
});

test('a sign-out that failed says so, and the device stays in the list', async ({ page }) => {
  await showState(page, 'devices-flow', '&sign-out-fails=1');
  await press(page, 'Sign out Chrome on Android');
  await press(page, 'Sign it out');
  await expect(messenger(page).getByRole('status')).toHaveText(
    'That didn’t work. Chrome on Android is still signed in. Try again.',
  );
  await expect(button(page, 'Sign out Chrome on Android')).toBeVisible();
});

test('D2 leads to the comparison or to the sign-out, by keyboard alone', async ({ page }) => {
  await showState(page, 'devices-flow');
  await button(page, 'Check Edge on Windows').focus();
  await page.keyboard.press('Enter');
  await expect(heading(page, 'Is this device yours?')).toBeFocused();
  await expect(messenger(page)).toContainText('approving lets a device into DayFlow');
  await page.keyboard.press('Tab');
  await expect(button(page, 'It’s mine, compare emoji')).toBeFocused();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await expect(heading(page, 'Sign out Edge on Windows?')).toBeFocused();
  await expect(messenger(page)).toContainText(
    'Then open Account & devices and remove any passkey you don’t know.',
  );
  await press(page, 'Keep it signed in');
  await press(page, 'Check Edge on Windows');
  await press(page, 'Decide later');
  await expect(heading(page, 'Devices and recovery key')).toBeFocused();
});
