import { expect, type Locator, type Page, test } from '@playwright/test';
import { expectCleanAxe } from './fixtures/axe.js';
import {
  type Answer,
  type AppRelay,
  expectFits,
  messenger,
  NO_PROFILE,
  ok,
  openApp,
  packageFiles,
  RENEWED,
  refusal,
  STATES_URL,
  showState,
} from './fixtures/messenger.js';

/** A1 and A2: messages were started again on another device, the notice about it, and the way on. */

const heading = (page: Page, name: string) =>
  messenger(page).getByRole('heading', { name, level: 3 });
const button = (page: Page, name: string) =>
  messenger(page).getByRole('button', { name, exact: true });
const press = (page: Page, name: string) => button(page, name).click();
const notice = (page: Page): Locator => page.getByRole('region', { name: 'DayFlow Messenger' });

const STATES = ['A1', 'A1&copy=1', 'A1-saving', 'A1-not-saved', 'A2', 'A2&copy=1', 'A2-not-saved'];

for (const theme of ['light', 'dark'] as const) {
  for (const width of [1280, 320]) {
    test(`A1, A2 and the notice are clean: ${theme}, ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      for (const state of STATES) {
        await showState(page, state, `&theme=${theme}`);
        const label = `${state}, ${theme}, ${width}`;
        await expectCleanAxe(page, label);
        await expectFits(page, label);
        await expect(messenger(page).getByRole('heading', { level: 3 })).toBeFocused();
      }
      await page.goto(`${STATES_URL}/?state=A1-notice&theme=${theme}`);
      await expect(notice(page)).toBeVisible();
      await expectCleanAxe(page, `the notice, ${theme}, ${width}`);
      const found = await notice(page).evaluate((el) => ({
        wide: document.documentElement.scrollWidth > innerWidth,
        small: [...el.querySelectorAll('button')]
          .map((b) => b.getBoundingClientRect().height)
          .filter((height) => height < 43.5),
      }));
      expect(found).toEqual({ wide: false, small: [] });
    });
  }
}

test('A1 says what happened and when, and speaks of the copy only where it is', async ({
  page,
}) => {
  // A browser clock that is wrong by days: the time is the relay's.
  await page.clock.install({ time: new Date('2026-12-30T00:00:00Z') });
  const plain = await showState(page, 'A1');
  await expect(heading(page, 'Your messages were started again')).toBeFocused();
  await expect(plain).toContainText(
    'On December 24 at 02:10 PM, someone passed the identity check on your account and started your messages again. Your old recovery key no longer works.',
  );
  await expect(plain).toContainText('Was that you?');
  await expect(plain).not.toContainText('copy');
  await expect(button(page, 'No, protect my account')).toHaveClass(/primary/);
  await expect(button(page, 'Yes, that was me')).toBeVisible();
  // The safe answer comes first.
  await page.keyboard.press('Tab');
  await expect(button(page, 'No, protect my account')).toBeFocused();

  const copy = await showState(page, 'A1', '&copy=1');
  await expect(copy).toContainText(
    'This device still has its copy of your earlier messages. Nothing is deleted while you decide.',
  );

  await showState(page, 'A1-not-saved');
  await expect(messenger(page).getByRole('status')).toHaveText(
    'We couldn’t save your answer. Nothing was changed. Try again.',
  );
  await showState(page, 'A1-saving');
  await expect(button(page, 'Yes, that was me')).toHaveAttribute('aria-disabled', 'true');
});

test('A2 lists what to do, and its three ways on', async ({ page }) => {
  const plain = await showState(page, 'A2');
  await expect(heading(page, 'Protect your account now')).toBeFocused();
  await expect(plain.getByRole('listitem')).toHaveText([
    'Change the password of your email.',
    'Sign out every device you don’t know.',
    'Remove every passkey or authenticator app you don’t know.',
    'Tell your contacts in another way that messages from you may not be from you.',
    'Come back here and start again. You get a new recovery key that only you have. DayFlow may ask you to wait first.',
  ]);
  await expect(plain).toContainText(
    'Starting again did not show the other person your earlier messages.',
  );
  await expect(messenger(page).locator('.df-msg__actions button')).toHaveText([
    'Open Account & devices',
    'Start again',
    'It was me after all',
  ]);
  await expect(button(page, 'Open Account & devices')).toHaveClass(/primary/);
  // No address to write to is known yet, so no sentence about help stands there.
  await expect(plain).not.toContainText(/Need help/);

  const copy = await showState(page, 'A2', '&copy=1');
  await expect(copy.getByRole('listitem').nth(1)).toHaveText(
    'Sign out every device you don’t know. Stay signed in on this one, because it still has your messages.',
  );

  await press(page, 'Open Account & devices');
  await expect(messenger(page)).toContainText('Opened Account & devices');
  await showState(page, 'A2');
  await press(page, 'It was me after all');
  await expect(messenger(page)).toContainText('Led to R1');
});

test('"Start again" on A2 leads to L2 with "Go back", and on to the new key', async ({ page }) => {
  await showState(page, 'A2', '&way=passkey');
  await press(page, 'Start again');
  await expect(heading(page, 'Start again without your old messages?')).toBeFocused();
  await expect(button(page, 'Go back')).toHaveClass(/primary/);
  await expect(button(page, 'Keep looking for my key')).toHaveCount(0);
  await expect(messenger(page)).toContainText(
    'Your earlier messages are gone for good. Nobody can get them back, not even DayFlow.',
  );
  // Back is A2 again, with the keyboard alone.
  await page.keyboard.press('Tab');
  await expect(button(page, 'Go back')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(heading(page, 'Protect your account now')).toBeFocused();

  await press(page, 'Start again');
  await press(page, 'Continue without them');
  await expect(heading(page, 'Save your recovery key')).toBeFocused();
});

test('with a copy of the earlier messages here, L2 after A2 promises nothing', async ({ page }) => {
  await showState(page, 'A2', '&way=passkey&old-store=1');
  await press(page, 'Start again');
  await expect(messenger(page)).toContainText(
    'Your earlier messages may be gone for good. This device still has a copy, but we can’t promise that it stays.',
  );
  await expect(messenger(page)).not.toContainText('Nobody can get them back');
});

test('after "No" a wait is asked for where one is needed, and W1 shows while one runs', async ({
  page,
}) => {
  await showState(page, 'A2', '&way=email');
  await press(page, 'Start again');
  await press(page, 'Continue without them');
  await expect(messenger(page).getByRole('heading', { level: 3 })).toContainText(/wait/i);
  await expect(button(page, 'Enter my key')).toHaveCount(0);

  await showState(page, 'A2', '&way=email&wait=waiting');
  await press(page, 'Start again');
  await expect(heading(page, 'You can start again after December 25 at 03:40 PM')).toBeFocused();
  await expect(button(page, 'Enter my key')).toHaveCount(0);

  await showState(page, 'A2', '&way=email&wait=used');
  await press(page, 'Start again');
  await expect(heading(page, 'You can finish starting again')).toBeFocused();
  await expect(button(page, 'Enter my key')).toHaveCount(0);
});

test('where no way counts now, P2 after A2 offers "Go back" and no key', async ({ page }) => {
  for (const way of ['settling', 'sign-in', 'no-way']) {
    await showState(page, 'A2', `&way=${way}`);
    await press(page, 'Start again');
    await expect(button(page, 'Go back')).toHaveClass(/primary/);
    await expect(button(page, 'Continue without them')).toHaveCount(0);
    await expect(button(page, 'Enter my key')).toHaveCount(0);
    await press(page, 'Go back');
    await expect(heading(page, 'Protect your account now')).toBeFocused();
  }
});

// ---- The notice of A1 ----

test('the notice asks, takes no focus, and "Later" hides it until DayFlow is next opened', async ({
  page,
}) => {
  await page.goto(`${STATES_URL}/?state=A1-notice`);
  await expect(notice(page).getByRole('status')).toHaveText(
    'Your messages were started again on December 24 at 02:10 PM. Was that you?',
  );
  await expect(page.locator('body')).toBeFocused();
  await expect(notice(page).getByRole('button')).toHaveText(['Check now', 'Later']);
  await notice(page).getByRole('button', { name: 'Check now' }).click();
  await expect(page.getByText('Opened the messenger')).toBeVisible();
  // It stays until it is answered.
  await expect(notice(page)).toBeVisible();
  await notice(page).getByRole('button', { name: 'Later' }).click();
  await expect(notice(page)).toHaveCount(0);
  await page.reload();
  await expect(notice(page)).toBeVisible();
});

// ---- In the app ----

const AT = '2026-12-24T14:10:00.000Z';
const MARK = { id: 'm1', at: AT, byThisDevice: false, answer: null, mustAnswer: true };
const renewed = ok({
  ...(RENEWED.body as Readonly<Record<string, unknown>>),
  startedAgain: { id: 'm1', at: AT },
});
/** A relay that keeps the answer of this device. A person who may not use messages: no package. */
const withMark = (): { answers: Record<string, Answer>; said: () => string | null } => {
  const answer: string | null = null;
  const now = () => ({ ...MARK, answer, mustAnswer: answer === null });
  return {
    said: () => answer,
    answers: {
      'GET /v1/messenger/status': ok({ available: true }),
      'GET /v1/messenger/profile': ok(NO_PROFILE),
      'POST /v1/auth/refresh': renewed,
      'GET /v1/messenger/restart-mark': () => ok({ mark: now() }),
      'PUT /v1/messenger/restart-mark/m1/answer': () => ok({ mark: now() }),
    },
  };
};
const answerOf = (relay: AppRelay): unknown => {
  const at = relay.asked.lastIndexOf('PUT /v1/messenger/restart-mark/m1/answer');
  return at < 0 ? null : JSON.parse(relay.bodies[at] ?? 'null');
};

test('the notice comes with the sign-in, and "Check now" opens A1 without the package', async ({
  page,
}) => {
  const { answers } = withMark();
  const relay = await openApp(page, answers);
  await expect(notice(page).getByRole('status')).toHaveText(
    'Your messages were started again on December 24 at 02:10 PM. Was that you?',
  );
  expect(relay.asked).toEqual([]);
  await expectCleanAxe(page, 'the app with the notice of A1');
  await notice(page).getByRole('button', { name: 'Check now' }).click();
  await expect(heading(page, 'Your messages were started again')).toBeFocused();
  await expect(messenger(page)).toContainText('On December 24 at 02:10 PM, someone passed');
  expect(packageFiles(relay)).toEqual([]);

  // Closing answers nothing: A1 returns at the next opening.
  await page.keyboard.press('Escape');
  await expect(messenger(page)).toBeHidden();
  expect(answerOf(relay)).toBeNull();
  await notice(page).getByRole('button', { name: 'Check now' }).click();
  await expect(heading(page, 'Your messages were started again')).toBeFocused();
});

test('"No" is kept by the relay and leads to A2, which returns at each opening', async ({
  page,
}) => {
  const mark = withMark();
  const relay = await openApp(page, {
    ...mark.answers,
    'PUT /v1/messenger/restart-mark/m1/answer': () => {
      mark.answers['GET /v1/messenger/restart-mark'] = ok({
        mark: { ...MARK, answer: 'not_me', mustAnswer: false },
      });
      relay.answers = mark.answers;
      return ok({ mark: { ...MARK, answer: 'not_me', mustAnswer: false } });
    },
  });
  await notice(page).getByRole('button', { name: 'Check now' }).click();
  await press(page, 'No, protect my account');
  await expect(heading(page, 'Protect your account now')).toBeFocused();
  expect(answerOf(relay)).toEqual({ answer: 'not_me' });
  // The question above the board is answered too.
  await expect(notice(page)).toHaveCount(0);

  await page.keyboard.press('Escape');
  await expect(messenger(page)).toBeHidden();
  await page
    .getByRole('button', { name: /messenger/i })
    .first()
    .click();
  await expect(heading(page, 'Protect your account now')).toBeFocused();
  await press(page, 'Open Account & devices');
  await expect(page.getByRole('dialog', { name: 'Account & devices' })).toBeVisible();
});

test('"Yes" is kept by the relay, and the question is gone', async ({ page }) => {
  const mark = withMark();
  const relay = await openApp(page, {
    ...mark.answers,
    'PUT /v1/messenger/restart-mark/m1/answer': () => {
      mark.answers['GET /v1/messenger/restart-mark'] = ok({
        mark: { ...MARK, answer: 'me', mustAnswer: false },
      });
      relay.answers = mark.answers;
      return ok({ mark: { ...MARK, answer: 'me', mustAnswer: false } });
    },
  });
  await notice(page).getByRole('button', { name: 'Check now' }).click();
  await press(page, 'Yes, that was me');
  await expect(heading(page, 'Your messages were started again')).toHaveCount(0);
  expect(answerOf(relay)).toEqual({ answer: 'me' });
  await expect(notice(page)).toHaveCount(0);
});

test('an answer that does not arrive is said, and nothing moves on', async ({ page }) => {
  const { answers } = withMark();
  await openApp(page, {
    ...answers,
    'PUT /v1/messenger/restart-mark/m1/answer': refusal(503, 'UNAVAILABLE'),
  });
  await notice(page).getByRole('button', { name: 'Check now' }).click();
  await press(page, 'No, protect my account');
  await expect(messenger(page).getByRole('status')).toHaveText(
    'We couldn’t save your answer. Nothing was changed. Try again.',
  );
  await expect(heading(page, 'Your messages were started again')).toBeVisible();
  await expect(notice(page)).toBeVisible();
});

test('a device that is not asked sees neither notice nor A1', async ({ page }) => {
  const relay = await openApp(page, {
    'GET /v1/messenger/status': ok({ available: true }),
    'GET /v1/messenger/profile': ok(NO_PROFILE),
    'GET /v1/messenger/restart-mark': ok({
      mark: { ...MARK, byThisDevice: true, mustAnswer: false },
    }),
  });
  await page.waitForLoadState('networkidle');
  await expect(notice(page)).toHaveCount(0);
  expect(relay.files.filter((path) => /MessengerNotices/.test(path))).toEqual([]);
  await page
    .getByRole('button', { name: /messenger/i })
    .first()
    .click();
  await expect(messenger(page).getByRole('heading', { level: 3 })).toBeFocused();
  await expect(heading(page, 'Your messages were started again')).toHaveCount(0);
});
