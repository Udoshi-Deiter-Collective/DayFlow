import { expect, type Page, test } from '@playwright/test';
import { expectCleanAxe } from './fixtures/axe.js';
import { expectFits, messenger, showState } from './fixtures/messenger.js';

/** W0, the screen before a wait, what may be said on it (plan 27), and W1, the wait (plan 28). */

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
  'W1 while it waits': [
    'W1-waiting',
    'W1-lost-passkey',
    'W1-waiting-elsewhere',
    'W1-waiting&said=no-key',
    'W1-waiting&left=0',
    'W1-step1',
    'W1-step2',
    'W1-step2&left=1',
    'W1-starting',
    'W1-stopping',
    'W1-stop-unclear',
    'W1-later-ready',
    'W1-later-ended',
  ],
  'W1 ready and over': [
    'W1-ready',
    'W1-ready&old-store=1',
    'W1-ready&said=refused',
    'W1-app-ready',
    'W1-step1-ready',
    'W1-step1-used',
    'W1-used',
    'W1-used&complete=1',
    'W1-used&said=a2',
    'W1-elsewhere',
    'W1-undone',
    'W1-over-stopped',
    'W1-over-factor',
    'W1-over-expired',
    'W1-over-other',
    'W1-over-used',
    'W1-over-stopped&said=no-key',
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

test('W1 leads on only once the wait is ready', async ({ page }) => {
  const waiting = await showState(page, 'W1-waiting');
  await expect(heading(page, 'You can start again after December 25 at 03:40 PM')).toBeFocused();
  await expect(waiting).toContainText('Come back after that time and before January 1 at 03:40 PM');
  await expect(waiting).toContainText('You will need a code sent to your email.');
  await expect(waiting).toContainText('If you stop, you have to begin again with a new wait.');
  await expect(button(page, 'Go on')).toHaveCount(0);
  await expect(button(page, 'Close')).toHaveClass(/primary/);
  await expect(button(page, 'Stop waiting')).toHaveClass(/danger/);
  // A time is a time: nothing counts down.
  await expect(waiting).not.toContainText(/hours? left|minutes? left|remaining/i);
  await expect(waiting.getByRole('progressbar')).toHaveCount(0);

  const ready = await showState(page, 'W1-ready');
  await expect(ready).toContainText('The wait is over. Nothing has been deleted yet.');
  await expect(ready).toContainText('Only after that are your earlier messages gone for good.');
  await expect(button(page, 'Go on')).toHaveClass(/primary/);
  await expect(await showState(page, 'W1-ready', '&old-store=1')).toContainText(
    'Only after that may your earlier messages be gone for good.',
  );
  const used = await showState(page, 'W1-used');
  await expect(heading(page, 'You can finish starting again')).toBeFocused();
  await expect(used).toContainText('Starting again was already tried.');
  await expect(used).not.toContainText('Nothing has been deleted');
});

test('a used wait offers a key only with a complete setup, and never after "No"', async ({
  page,
}) => {
  const none = await showState(page, 'W1-used');
  await expect(button(page, 'Enter my key')).toHaveCount(0);
  await expect(none).not.toContainText('complete setup');

  const complete = await showState(page, 'W1-used', '&complete=1');
  await expect(button(page, 'Enter my key')).toBeVisible();
  await expect(complete).toContainText(
    'There is a complete setup on the server. If you have its newest recovery key, use it. If you go on, the messages it opens are gone for good.',
  );

  // The complete setup may be the other person's.
  const afterNo = await showState(page, 'W1-used', '&said=a2&complete=1');
  await expect(button(page, 'Enter my key')).toHaveCount(0);
  await expect(afterNo).not.toContainText('complete setup');
});

test('on a device that did not start the wait, "Stop it" comes first', async ({ page }) => {
  for (const state of ['W1-waiting-elsewhere', 'W1-elsewhere']) {
    const shown = await showState(page, state);
    await expect(shown).toContainText(
      'This was not started in this sign-in. If that wasn’t you, stop it now.',
    );
    const buttons = messenger(page).locator('.df-msg__actions button');
    await expect(buttons.first()).toHaveText('Stop it');
    await expect(buttons.first()).toHaveClass(/primary/);
    await expect(messenger(page).locator('.df-msg__actions .df-auth-btn--primary')).toHaveCount(1);
    await expect(button(page, 'Stop waiting')).toHaveCount(0);
    await expect(button(page, 'Stop, change nothing')).toHaveCount(0);
  }
});

test('two steps are named as steps, with the earliest time of all', async ({ page }) => {
  const first = await showState(page, 'W1-step1');
  await expect(heading(page, 'Step 1 of 2: wait until December 25 at 03:40 PM')).toBeFocused();
  await expect(first).toContainText('to start the second wait. It doesn’t start by itself.');
  await expect(first).toContainText('The earliest you can start again is December 26 at 03:40 PM.');
  await expect(first).not.toContainText('24 hours');

  await showState(page, 'W1-step1-ready');
  await expect(heading(page, 'Step 1 of 2 is done')).toBeFocused();
  await expect(button(page, 'I can’t use my authenticator app')).toHaveClass(/primary/);
  await expect(button(page, 'Use my authenticator app')).toBeVisible();

  const second = await showState(page, 'W1-step2');
  await expect(heading(page, 'Step 2 of 2: wait until December 25 at 03:40 PM')).toBeFocused();
  await expect(second).toContainText('If you stop, you begin again with the first wait.');
  await expect(await showState(page, 'W1-step2', '&left=1')).toContainText(
    'If you stop, you may not be able to start again until January 23 at 03:40 PM.',
  );
});

test('a wait that is over says why, and never "nothing was changed" once it was used', async ({
  page,
}) => {
  const stopped = await showState(page, 'W1-over-stopped');
  await expect(heading(page, 'The wait has ended')).toBeFocused();
  await expect(stopped).toContainText('Someone stopped it, on a signed-in device or with the link');
  await expect(stopped).toContainText(
    'Nothing was changed. If that wasn’t you: Change the password',
  );
  await expect(button(page, 'Look for my key')).toHaveClass(/primary/);
  await expect(await showState(page, 'W1-over-factor')).toContainText(
    'For safety, that ends the wait. Nothing was changed in your messages.',
  );
  await expect(await showState(page, 'W1-over-expired')).toContainText(
    'The time to use it ended on January 1 at 03:40 PM.',
  );
  const used = await showState(page, 'W1-over-used');
  await expect(used).toContainText('Starting again was already tried.');
  await expect(used).not.toContainText('Nothing was changed');

  await showState(page, 'W1-over-stopped', '&said=no-key');
  await expect(button(page, 'Look for my key')).toHaveCount(0);
  await expect(button(page, 'Start again')).toHaveClass(/primary/);
});

const toW1 = async (page: Page, more: string): Promise<void> => {
  await showState(page, 'wait-flow', more.includes('way=') ? more : `&way=email${more}`);
  // The line below the buttons belongs to W1 alone.
  await expect(messenger(page).locator('.df-msg__later')).toBeAttached();
  await expect(messenger(page).getByRole('heading', { level: 3 })).toBeFocused();
};
const asked = (page: Page) => page.evaluate(() => Number(document.body.dataset.asked ?? 0));

test('stopping takes one press and leads to L1, which says that nothing was changed', async ({
  page,
}) => {
  await toW1(page, '&wait=waiting');
  await press(page, 'Stop waiting');
  await expect(heading(page, 'Look for your key first')).toBeFocused();
  await expect(messenger(page)).toContainText('The wait was stopped. Nothing was changed.');
  expect(await page.evaluate(() => document.body.dataset.stops)).toBe('1');
});

test('stopped after a use: the routing decides, and nothing claims that nothing was changed', async ({
  page,
}) => {
  await toW1(page, '&wait=used');
  await press(page, 'Stop');
  await expect(messenger(page)).toContainText('Led to back used');
  await toW1(page, '&wait=ready&stop=used');
  await press(page, 'Stop, change nothing');
  await expect(messenger(page)).toContainText('Led to back used');
  // After I1 the person comes back to that screen, with the notice.
  await toW1(page, '&wait=waiting&said=first&interrupted=1');
  await press(page, 'Stop waiting');
  await expect(messenger(page)).toContainText('Led to back unused');
});

test('without a clear answer to "Stop" the screen stays and says so', async ({ page }) => {
  await toW1(page, '&wait=waiting&stop=unclear');
  await press(page, 'Stop waiting');
  await expect(messenger(page).getByRole('status').first()).toHaveText(
    'We don’t know if the wait was stopped. Try again.',
  );
  await expect(heading(page, 'You can start again after December 25 at 03:40 PM')).toBeVisible();
  await press(page, 'Stop waiting');
  await expect(heading(page, 'Look for your key first')).toBeFocused();
});

test('nothing left to stop: W1 shows how the wait ended', async ({ page }) => {
  await toW1(page, '&wait=ready&stop=nothing&then=expired');
  await press(page, 'Stop, change nothing');
  await expect(heading(page, 'The wait has ended')).toBeFocused();
  await expect(messenger(page)).toContainText('The time to use it ended on');
  expect(await page.evaluate(() => document.body.dataset.shown)).toBe('1');
});

test('the wait ends while W1 is open: a line appears, nothing moves, and focus stays', async ({
  page,
}) => {
  await toW1(page, '&wait=waiting&then=ready');
  const title = heading(page, 'You can start again after December 25 at 03:40 PM');
  await button(page, 'Close').focus();
  const before = await button(page, 'Close').boundingBox();
  // The page becomes visible again: that is when the relay is asked.
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  const line = messenger(page).locator('.df-msg__later');
  await expect(line.getByRole('status')).toHaveText('The wait is over.');
  await expect(title).toBeVisible();
  await expect(button(page, 'Close')).toBeFocused();
  expect(await button(page, 'Close').boundingBox()).toEqual(before);
  await expect(button(page, 'Go on')).toHaveCount(0);
  await line.getByRole('button', { name: 'Continue' }).click();
  await expect(heading(page, 'You can start again now')).toBeFocused();
  await expect(button(page, 'Go on')).toHaveClass(/primary/);
});

test('stopped elsewhere while W1 is open: the line says that the wait has ended', async ({
  page,
}) => {
  await toW1(page, '&wait=waiting&then=stopped');
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  const line = messenger(page).locator('.df-msg__later');
  await expect(line.getByRole('status')).toHaveText('The wait has ended.');
  await line.getByRole('button', { name: 'Continue' }).click();
  await expect(heading(page, 'The wait has ended')).toBeFocused();
  await expect(messenger(page)).toContainText('Someone stopped it');
});

test('while the page is hidden the relay is not asked, and a wrong clock decides nothing', async ({
  page,
}) => {
  // A browser clock that is a day ahead: the wait would long be over by it.
  await page.clock.install({ time: new Date('2026-12-27T00:00:00Z') });
  await toW1(page, '&wait=waiting');
  await expect(heading(page, 'You can start again after December 25 at 03:40 PM')).toBeVisible();
  await expect(button(page, 'Go on')).toHaveCount(0);
  const first = await asked(page);
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { get: () => 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.clock.runFor(10 * 60_000);
  expect(await asked(page)).toBe(first);
  // Visible again: asked once more, and the relay still says that it waits.
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', {
      get: () => 'visible',
      configurable: true,
    });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.clock.runFor(1000);
  await expect.poll(() => asked(page)).toBe(first + 1);
  await expect(button(page, 'Go on')).toHaveCount(0);
  await expect(messenger(page).locator('.df-msg__later').getByRole('status')).toHaveText('');
});

test('"Go on" leads to the new key, and the other ways out lead where they say', async ({
  page,
}) => {
  await toW1(page, '&wait=ready');
  await press(page, 'Go on');
  await expect(heading(page, 'Save your recovery key')).toBeFocused();

  await toW1(page, '&wait=ready');
  await press(page, 'Enter my key');
  await expect(messenger(page)).toContainText('Led to R1 from the wait');

  await toW1(page, '&wait=lost-passkey&way=passkey');
  await press(page, 'Use my passkey after all');
  await expect(heading(page, 'Save your recovery key')).toBeFocused();

  await toW1(page, '&wait=app&way=passkey&weaker=1');
  await press(page, 'I can’t use my authenticator app');
  await expect(heading(page, 'Now the second wait: about 24 hours')).toBeFocused();
  await press(page, 'Go back');
  await expect(heading(page, 'You can start again now')).toBeFocused();

  await toW1(page, '&wait=stopped');
  await press(page, 'Start again');
  await expect(heading(page, 'Start again without your old messages?')).toBeFocused();
  await toW1(page, '&wait=stopped');
  await press(page, 'Look for my key');
  await expect(heading(page, 'Look for your key first')).toBeFocused();
});

test('W1 works with the keyboard alone, and fits at 200% zoom', async ({ page }) => {
  await toW1(page, '&wait=waiting');
  await page.keyboard.press('Tab');
  await expect(button(page, 'Close')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(button(page, 'Enter my key')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(button(page, 'Stop waiting')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(heading(page, 'Look for your key first')).toBeFocused();

  // 200% zoom of 1280px.
  await page.setViewportSize({ width: 640, height: 400 });
  for (const state of ['W1-waiting', 'W1-step1-ready', 'W1-later-ready']) {
    await showState(page, state);
    await expectFits(page, `${state} at 200%`);
    await expectCleanAxe(page, `${state} at 200%`);
  }
});

test('an interrupted try leaves its notice on W1', async ({ page }) => {
  await toW1(page, '&wait=ready&undone=1');
  await expect(messenger(page)).toContainText(
    'Starting again didn’t go through. Nothing was deleted. Throw away the new key you saved.',
  );
});
