import { expect, type Page, test } from '@playwright/test';
import { expectCleanAxe } from './fixtures/axe.js';
import { expectFits, messenger, showState } from './fixtures/messenger.js';

/** W0, the screen before a wait, and what may be said on it (plan 27). */

const heading = (page: Page, name: string) =>
  messenger(page).getByRole('heading', { name, level: 3 });
const button = (page: Page, name: string) =>
  messenger(page).getByRole('button', { name, exact: true });
const press = (page: Page, name: string) => button(page, name).click();

/** In parts, so that each fits into the time of one test. */
const STATES: Readonly<Record<string, readonly string[]>> = {
  'W0 as it asks': [
    'W0',
    'W0-lost-passkey&weaker=1',
    'W0-lost-totp',
    'W0-first-refused',
    'W0-two',
    'W0-second',
    'W0-working',
    'W0&said=no-key',
    'W0&said=a2',
    'W0&key-saved=1',
  ],
  'W0 with a problem': [
    'W0-wrong-code',
    'W0-email-failed',
    'W0-app-email-failed',
    'W0-refused',
    'W0-unclear',
    'W0-not-begun',
    'W0&left=0',
    'W0-two&left=1',
    'W0-second&left=0',
    'W0&left=0&said=no-key',
  ],
  'the stand-in for W1': [
    'W1-waiting',
    'W1-ready',
    'W1-used',
    'W1-elsewhere',
    'W1-over',
    'W1-starting',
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
          if (state !== 'W0-wrong-code') {
            await expect(messenger(page).getByRole('heading', { level: 3 })).toBeFocused();
          }
        }
      });
    }
  }
}

test('W0 gives the reason, names what works at once, and never promises a countdown', async ({
  page,
}) => {
  const email = await showState(page, 'W0');
  await expect(heading(page, 'First, a wait of about 24 hours')).toBeFocused();
  await expect(email).toContainText('This account can only be confirmed with a code by email.');
  await expect(email).toContainText('an email goes to p•••@example.test');
  await expect(email).toContainText(
    'If you find your recovery key, you can use it without waiting.',
  );
  await expect(email).toContainText('You can start 3 waits in 30 days.');
  await expect(button(page, 'I can’t use this any more')).toHaveCount(0);
  await expect(button(page, 'Send a new code')).toBeVisible();

  const passkey = await showState(page, 'W0-lost-passkey', '&weaker=1');
  await expect(passkey).toContainText('You said you can’t use your passkey any more.');
  await expect(passkey).toContainText(
    'If you find your recovery key or your passkey, you can use it without waiting.',
  );
  await expect(passkey).toContainText('Enter the current 6-digit code from your authenticator app');
  await expect(button(page, 'I can’t use this any more')).toBeVisible();

  const totp = await showState(page, 'W0-lost-totp');
  await expect(totp).toContainText('You said you can’t use your authenticator app any more.');
  await expect(totp).toContainText('your recovery key or your authenticator app');
  // No weaker way is left after a code by email.
  await expect(button(page, 'I can’t use this any more')).toHaveCount(0);

  const refused = await showState(page, 'W0-first-refused');
  await expect(refused).toContainText(
    'We couldn’t be certain that this is your first setup, so a wait is needed. Throw away the new key you just saved.',
  );
});

test('two waits are named as two, and the second as the second', async ({ page }) => {
  const two = await showState(page, 'W0-two');
  await expect(heading(page, 'First, two waits: at least 48 hours')).toBeFocused();
  await expect(two).toContainText('The second wait doesn’t start by itself.');
  await expect(two).toContainText('With your authenticator app, one wait is enough.');
  await expect(two).toContainText('You can start 3 waits in 30 days. This takes 2 of them.');
  await expect(button(page, 'Start the first wait')).toHaveClass(/primary/);

  const second = await showState(page, 'W0-second');
  await expect(heading(page, 'Now the second wait: about 24 hours')).toBeFocused();
  await expect(second).toContainText(
    'so a code by email has to be enough. Nothing has been deleted.',
  );
  await expect(button(page, 'Start the second wait')).toBeVisible();
  await expect(button(page, 'Go back')).toBeVisible();
  await expect(button(page, 'Keep looking for my key')).toHaveCount(0);

  const used = await showState(page, 'W0-second', '&said=used');
  await expect(used).toContainText('Starting again was already tried.');
  await expect(used).not.toContainText('Nothing has been deleted');
});

test('where no key works, nothing on W0 says that one does', async ({ page }) => {
  const noKey = await showState(page, 'W0', '&said=no-key');
  await expect(noKey).not.toContainText('recovery key,');
  await expect(noKey).not.toContainText('you can use it without waiting');
  await expect(button(page, 'Keep looking for my key')).toHaveCount(0);
  await expect(button(page, 'Not now')).toBeVisible();

  const lost = await showState(page, 'W0-lost-passkey', '&said=no-key');
  await expect(lost).toContainText('If you find your passkey, you can use it without waiting.');

  await showState(page, 'W0', '&said=a2');
  await expect(button(page, 'Go back')).toBeVisible();
  await expect(button(page, 'Not now')).toHaveCount(0);

  await expect(await showState(page, 'W0', '&key-saved=1')).toContainText(
    'Throw away the new key you just saved.',
  );
});

test('"has not begun" is said only where the relay said so', async ({ page }) => {
  await showState(page, 'W0-wrong-code');
  await expect(messenger(page).getByRole('alert')).toHaveText(
    'That code didn’t work. Enter the one your app shows now. The wait has not begun.',
  );
  await expect(messenger(page).getByLabel('Code', { exact: true })).toBeFocused();

  const status = messenger(page).getByRole('status');
  await showState(page, 'W0-email-failed');
  await expect(status).toHaveText(
    'We couldn’t send the email, so the wait has not begun. Nothing was changed. We’ll send you a new code when you try again.',
  );
  await showState(page, 'W0-app-email-failed');
  await expect(status).toContainText('Use the next code from your app.');
  await showState(page, 'W0-refused');
  await expect(status).toHaveText(
    'DayFlow can’t start a wait right now. The wait has not begun. Nothing was changed. Try again later.',
  );

  await showState(page, 'W0-unclear');
  await expect(status).toHaveText('We don’t know yet if the wait has begun. Nothing was deleted.');
  await expect(status).not.toContainText('has not begun');
  await expect(button(page, 'Check again')).toBeVisible();
  await showState(page, 'W0-unclear', '&said=used');
  await expect(status).not.toContainText('Nothing was deleted');
  await expect(status).toContainText('Starting again was already tried.');

  await showState(page, 'W0-not-begun');
  await expect(status).toHaveText('The wait has not begun.');
});

test('without a free start there is no field, and the date comes from the relay', async ({
  page,
}) => {
  const none = await showState(page, 'W0', '&left=0');
  await expect(heading(page, 'You can’t start a wait yet')).toBeFocused();
  await expect(none).toContainText('Too many waits were started in the last 30 days.');
  await expect(none).toContainText(
    'You can do this from January 3 at 03:40 PM. Nothing was changed.',
  );
  await expect(none).toContainText('If you didn’t start those waits: Change the password');
  await expect(messenger(page).getByRole('textbox')).toHaveCount(0);
  await expect(button(page, 'Keep looking for my key')).toHaveClass(/primary/);
  await expect(button(page, 'Open Account & devices')).toBeVisible();

  const two = await showState(page, 'W0-two', '&left=1');
  await expect(two).toContainText('You need two waits, and at the moment you can start only one.');
  await expect(two).toContainText('January 6 at 03:40 PM');

  const second = await showState(page, 'W0-second', '&left=0');
  await expect(second).toContainText('you can still go on with your authenticator app');
  await expect(button(page, 'Go back')).toHaveClass(/primary/);

  await showState(page, 'W0', '&left=0&said=no-key');
  await expect(button(page, 'Close')).toHaveClass(/primary/);
  await expect(button(page, 'Keep looking for my key')).toHaveCount(0);
});

const toW0 = async (page: Page, more: string): Promise<void> => {
  await showState(page, 'start-again-flow', `&way=email${more}`);
  await press(page, 'I have no key and no device');
  await expect(messenger(page)).toContainText('a wait of about 24 hours');
  await press(page, 'Continue without them');
  await expect(heading(page, 'First, a wait of about 24 hours')).toBeFocused();
};

test('the wait begins with Enter in the field, and no key is made before it', async ({ page }) => {
  await toW0(page, '');
  const code = messenger(page).getByLabel('Code from the email');
  await code.fill('123456');
  // A click outside is ignored, so that a typed code is not lost.
  await page.mouse.click(5, 5);
  await expect(code).toHaveValue('123456');
  await code.focus();
  await page.keyboard.press('Enter');
  await expect(heading(page, 'You can start again after December 25 at 03:40 PM')).toBeFocused();
  await expect(messenger(page)).toContainText('Nothing has been deleted. We sent an email');
  expect(await page.content()).not.toContain('EsT7');
});

test('after a failed email the field is emptied and a new code is on its way', async ({ page }) => {
  await toW0(page, '&mail=failed');
  const code = messenger(page).getByLabel('Code from the email');
  await code.fill('123456');
  await press(page, 'Start the wait');
  await expect(messenger(page).getByRole('status')).toContainText(
    'We couldn’t send the email, so the wait has not begun.',
  );
  await expect(code).toHaveValue('');
  await press(page, 'Start the wait');
  await expect(messenger(page).getByRole('status')).toHaveText('We sent you a new code.');
  await code.fill('654321');
  await press(page, 'Start the wait');
  await expect(heading(page, 'You can start again after December 25 at 03:40 PM')).toBeFocused();
});

test('without a clear answer the relay is asked, and the wait it names is shown', async ({
  page,
}) => {
  await toW0(page, '&mail=unclear');
  await messenger(page).getByLabel('Code from the email').fill('123456');
  await press(page, 'Start the wait');
  await expect(messenger(page).getByRole('status')).toContainText(
    'We don’t know yet if the wait has begun.',
  );
  await press(page, 'Check again');
  await expect(messenger(page).getByRole('status')).toHaveText('The wait has not begun.');
});

test('the stand-in for W1 leads on only once the wait is ready', async ({ page }) => {
  await showState(page, 'W1-waiting');
  await expect(button(page, 'Go on')).toHaveCount(0);
  const ready = await showState(page, 'W1-ready');
  await expect(ready).toContainText('The wait is over. Nothing has been deleted yet.');
  await expect(button(page, 'Go on')).toHaveClass(/primary/);
  const used = await showState(page, 'W1-used');
  await expect(used).toContainText('Starting again was already tried.');
  await expect(used).not.toContainText('Nothing has been deleted');
  await expect(await showState(page, 'W1-elsewhere')).toContainText(
    'This was not started in this sign-in.',
  );
});
