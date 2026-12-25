import { expect, type Page, test } from '@playwright/test';
import { expectCleanAxe } from './fixtures/axe.js';
import { expectFits, messenger, showState } from './fixtures/messenger.js';

/** The way without the recovery key: L1, L2, P1 and P2 (plan 24). */

const heading = (page: Page, name: string) =>
  messenger(page).getByRole('heading', { name, level: 3 });
const press = (page: Page, name: string) =>
  messenger(page).getByRole('button', { name, exact: true }).click();
const button = (page: Page, name: string) =>
  messenger(page).getByRole('button', { name, exact: true });

/** In parts, so that each fits into the time of one test. */
const STATES: Readonly<Record<string, readonly string[]>> = {
  'L1 and L2': [
    'L1',
    'L1-devices',
    'L1-row12',
    'L1-row12-alone',
    'L1&checking=1',
    'L2',
    'L2-totp',
    'L2-wait',
    'L2-none',
    'L2-undone',
    'L2-not-first&said=refused',
    'L2&old-store=1',
    'L2&said=no-key',
  ],
  P1: [
    'P1',
    'P1-totp',
    'P1-email',
    'P1-working',
    'P1-opening',
    'P1-passkey-failed',
    'P1-wrong-code',
    'P1-wrong-email',
    'P1-refused',
    'P1&said=first',
    'P1-email&said=first',
    'P1&said=refused',
    'P1&said=used',
  ],
  P2: [
    'P2-settling',
    'P2-sign-in',
    'P2-sign-in&old-store=1',
    'P2-no-next',
    'P2-none',
    'P2-none&said=no-key',
    'P2-none&said=a2',
    'P2-not-first&said=refused',
    'P2-settling&key-saved=1',
  ],
};
/** A problem with the code puts the focus on its field. */
const FOCUS_IN_FIELD = ['P1-wrong-code', 'P1-wrong-email'];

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
          if (!FOCUS_IN_FIELD.includes(state)) {
            await expect(messenger(page).getByRole('heading', { level: 3 })).toBeFocused();
          }
        }
      });
    }
  }
}

test('L1 puts another device first, and from row 12 offers no key', async ({ page }) => {
  const plain = await showState(page, 'L1');
  await expect(button(page, 'Use one of these devices')).toHaveCount(0);
  await expect(plain).toContainText('Search your password manager');

  const devices = await showState(page, 'L1-devices');
  await expect(devices).toContainText('Firefox on Linux. Last used December 24 at 03:40 PM');
  await expect(button(page, 'Enter my key')).toBeVisible();

  const row12 = await showState(page, 'L1-row12');
  await expect(heading(page, 'Use another device first')).toBeFocused();
  await expect(button(page, 'Enter my key')).toHaveCount(0);
  await expect(row12).not.toContainText('Search your password manager');
  await expect(button(page, 'Use one of these devices')).toHaveClass(/primary/);
});

test('L2 names the way, and without an answer nothing can go on', async ({ page }) => {
  const now = await showState(page, 'L2');
  await expect(now).toContainText('To do this, you need your passkey. Never added a passkey?');
  await expect(now).toContainText('Your earlier messages are gone for good. Nobody can get them');
  await expect(now).toContainText('Nothing is deleted until the last step.');
  // The safe button comes first.
  await page.keyboard.press('Tab');
  await expect(button(page, 'Keep looking for my key')).toBeFocused();

  await expect(await showState(page, 'L2-wait')).toContainText(
    'To do this, you need a code sent to your email, and a wait of about 24 hours.',
  );

  const none = await showState(page, 'L2-none');
  await expect(none).toContainText('We can’t check right now how you can confirm that it’s you.');
  const goOn = button(page, 'Continue without them');
  await expect(goOn).toHaveAttribute('aria-disabled', 'true');
  await expect(goOn).toHaveAccessibleDescription(
    'We can’t check right now how you can confirm that it’s you.',
  );
  await goOn.click({ force: true });
  await expect(heading(page, 'Start again without your old messages?')).toBeVisible();

  const old = await showState(page, 'L2', '&old-store=1');
  await expect(old).toContainText('This device still has a copy, but we can’t promise');
  await expect(old).not.toContainText('are gone for good');

  const noKey = await showState(page, 'L2', '&said=no-key');
  await expect(button(page, 'Go back')).toBeVisible();
  await expect(noKey).not.toContainText('looking for my key');
});

test('P1 says what the step costs, and after I1 that it costs nothing', async ({ page }) => {
  const normal = await showState(page, 'P1-totp');
  await expect(normal).toContainText('After this step, your earlier messages are gone for good.');
  await expect(normal).toContainText('Never added an authenticator app? Someone else may have.');
  // The field comes first, then the safe button.
  await page.keyboard.press('Tab');
  await expect(messenger(page).getByLabel('Code', { exact: true })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(button(page, 'Stop, change nothing')).toBeFocused();
  // Enter in the field confirms nothing here.
  await messenger(page).getByLabel('Code', { exact: true }).fill('123456');
  await page.keyboard.press('Enter');
  await expect(heading(page, 'Confirm that it’s you')).toBeVisible();
  await expect(page.getByText('Open', { exact: true })).toBeAttached();

  const first = await showState(page, 'P1', '&said=first');
  await expect(first).not.toContainText('gone for good');
  await expect(button(page, 'Stop, change nothing')).toHaveCount(0);
  await page.keyboard.press('Tab');
  await expect(button(page, 'Confirm and set up again')).toBeFocused();
  await expect(button(page, 'Not now')).toBeVisible();

  for (const said of ['refused', 'old-store']) {
    const more = said === 'refused' ? '&said=refused' : '&old-store=1';
    await expect(await showState(page, 'P1', more)).toContainText(
      'After this step, your earlier messages may be gone for good.',
    );
    await expect(button(page, 'Stop, change nothing')).toBeVisible();
  }

  const email = await showState(page, 'P1-email');
  await expect(email).toContainText('We sent a 6-digit code to p•••@example.test.');
  await expect(button(page, 'Send a new code')).toBeVisible();
  await expect(button(page, 'I can’t use this any more')).toHaveCount(0);
  await expect(email).not.toContainText('Never added');
});

test('P1 tells each problem in its own words', async ({ page }) => {
  await expect(await showState(page, 'P1-passkey-failed')).toContainText(
    'The passkey check didn’t finish. Nothing was changed.',
  );
  await showState(page, 'P1-wrong-code');
  await expect(messenger(page).getByRole('alert')).toHaveText(
    'That code didn’t work. Enter the one your app shows now.',
  );
  await expect(messenger(page).getByLabel('Code', { exact: true })).toBeFocused();
  await showState(page, 'P1-wrong-email');
  await expect(messenger(page).getByRole('alert')).toHaveText(
    'That code didn’t work or is too old. Send a new code.',
  );
  await expect(await showState(page, 'P1-refused')).toContainText(
    'DayFlow can’t start again right now. Nothing was changed. Try again later.',
  );
  // After a wait was used, "nothing was changed" would be untrue.
  const used = await showState(page, 'P1-refused', '&said=used');
  await expect(used).toContainText(
    'DayFlow can’t start again right now. This try changed nothing.',
  );
  await expect(used).not.toContainText('Nothing was changed');
});

test('P2 offers the key only where one works, and never a new passkey', async ({ page }) => {
  const settling = await showState(page, 'P2-settling');
  await expect(settling).toContainText('only after December 25 at 03:40 PM');
  await expect(settling).toContainText('If you find your recovery key, it still works.');
  await expect(button(page, 'Enter my key')).toHaveClass(/primary/);

  const signIn = await showState(page, 'P2-sign-in', '&old-store=1');
  await expect(signIn).toContainText(
    'Your authenticator app was added or changed after you signed',
  );
  await expect(signIn).toContainText('Signing out here may cost you messages');
  await expect(button(page, 'Sign out')).toBeVisible();

  const lost = await showState(page, 'P2-no-next');
  await expect(lost).toContainText('DayFlow can only accept your passkey for this step');
  await expect(lost).toContainText('Some passkeys are saved in your Google, Apple or password');

  const noKey = await showState(page, 'P2-none', '&said=no-key');
  await expect(noKey).not.toContainText('recovery key');
  await expect(button(page, 'Enter my key')).toHaveCount(0);
  await expect(button(page, 'Close')).toHaveClass(/primary/);

  await showState(page, 'P2-none', '&said=a2');
  await expect(button(page, 'Go back')).toHaveClass(/primary/);
  await expect(button(page, 'Close')).toBeVisible();

  const saved = await showState(page, 'P2-settling', '&key-saved=1');
  await expect(saved).toContainText('Nothing was changed. Throw away the new key you just saved.');
  for (const state of ['P2-settling', 'P2-sign-in', 'P2-no-next', 'P2-none']) {
    await expect(await showState(page, state)).not.toContainText(/add a passkey/i);
  }
});

/** K1 and K2 with the right answers. */
const saveKey = async (page: Page): Promise<void> => {
  await expect(heading(page, 'Save your recovery key')).toBeFocused();
  await press(page, 'I’ve saved the key');
  await messenger(page).getByLabel('Last two groups').fill('Rt9K mNb4');
  await press(page, 'Continue');
};

test('from L1 to the new key: the key first, the identity check, then the work', async ({
  page,
}) => {
  await showState(page, 'start-again-flow');
  await expect(heading(page, 'Look for your key first')).toBeFocused();
  await press(page, 'I have no key and no device');
  await expect(heading(page, 'Start again without your old messages?')).toBeFocused();
  await press(page, 'Continue without them');
  await saveKey(page);
  await expect(heading(page, 'Confirm that it’s you')).toBeFocused();
  expect(await page.content()).not.toContain('EsT7');
  // A click outside does not end it, and Escape stops it.
  await page.mouse.click(5, 5);
  await expect(heading(page, 'Confirm that it’s you')).toBeVisible();
  await press(page, 'Use passkey and start again');
  await expect(heading(page, 'You have started again')).toBeFocused();
});

test('stopping on P1 closes, and the next screen can say that the key is worthless', async ({
  page,
}) => {
  await showState(page, 'start-again-flow');
  await press(page, 'I have no key and no device');
  await press(page, 'Continue without them');
  await saveKey(page);
  await expect(heading(page, 'Confirm that it’s you')).toBeFocused();
  // Once the check is open. Until the screen has settled, an Escape may still belong to K2.
  await expect(button(page, 'Use passkey and start again')).not.toHaveAttribute('aria-disabled');
  await page.keyboard.press('Escape');
  await expect(page.getByText('Closed')).toBeVisible();
  await expect(page).toHaveTitle('stopped: nothing_changed');
});

test('stopping before the key is confirmed says that nothing has been deleted', async ({
  page,
}) => {
  await showState(page, 'start-again-flow');
  await press(page, 'I have no key and no device');
  await press(page, 'Continue without them');
  await expect(heading(page, 'Save your recovery key')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(heading(page, 'Stop starting again?')).toBeFocused();
  await expect(messenger(page)).toContainText('Nothing has been deleted. The key you just saw');
  await press(page, 'Stop, change nothing');
  await expect(page.getByText('Closed')).toBeVisible();
});

test('a wrong proof keeps the key, and a refusal says that nothing was changed', async ({
  page,
}) => {
  await showState(page, 'start-again-flow', '&way=totp&prove=wrong');
  await press(page, 'I have no key and no device');
  await press(page, 'Continue without them');
  await saveKey(page);
  const code = messenger(page).getByLabel('Code', { exact: true });
  await code.fill('111111');
  await press(page, 'Start again');
  await expect(messenger(page).getByRole('alert')).toContainText('That code didn’t work.');
  await expect(code).toBeFocused();
  await press(page, 'Start again');
  await expect(heading(page, 'You have started again')).toBeFocused();

  await showState(page, 'start-again-flow', '&prove=refused');
  await press(page, 'I have no key and no device');
  await press(page, 'Continue without them');
  await saveKey(page);
  await press(page, 'Use passkey and start again');
  await expect(messenger(page).getByRole('status')).toHaveText(
    'DayFlow can’t start again right now. Nothing was changed. Try again later.',
  );
});

test('without a way that counts, P2 opens before any key is made', async ({ page }) => {
  await showState(page, 'start-again-flow', '&way=settling');
  await press(page, 'I have no key and no device');
  await expect(heading(page, 'You can’t start again yet')).toBeFocused();
  await press(page, 'Enter my key');
  await expect(page.getByText('Led to R1')).toBeVisible();

  await showState(page, 'start-again-flow', '&way=nothing');
  await press(page, 'I have no key and no device');
  await expect(heading(page, 'Start again without your old messages?')).toBeFocused();
  await expect(messenger(page)).toContainText('We can’t check right now');
  await press(page, 'Try again');
  await expect(heading(page, 'Start again without your old messages?')).toBeVisible();
});

test('after I1 the check comes without a warning, and a lost passkey leads to the next way', async ({
  page,
}) => {
  await showState(page, 'start-again-flow-I1', '&interrupted=1&weaker=1');
  await saveKey(page);
  await expect(heading(page, 'Confirm that it’s you')).toBeFocused();
  await expect(messenger(page)).not.toContainText('gone for good');
  await press(page, 'Confirm and set up again');
  await expect(heading(page, 'You have started again')).toBeFocused();
});

test('a refused start leads back to L2, with the key to throw away', async ({ page }) => {
  await showState(page, 'start-again-flow', '&end=refused');
  await press(page, 'I have no key and no device');
  await press(page, 'Continue without them');
  await saveKey(page);
  await press(page, 'Use passkey and start again');
  await expect(heading(page, 'Start again without your old messages?')).toBeFocused();
  await expect(messenger(page)).toContainText(
    'Starting again didn’t go through. Nothing was deleted. Throw away the new key you saved.',
  );
});
