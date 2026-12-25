import { expect, type Locator, type Page, test } from '@playwright/test';
import { expectCleanAxe } from './fixtures/axe.js';
import {
  type AppRelay,
  ok,
  openApp,
  PROFILE,
  packageFiles,
  RENEWED,
  STATES_URL,
} from './fixtures/messenger.js';

/** WN: the notice above the board that someone waits to start the account's messages again. */

const notice = (page: Page): Locator => page.getByRole('region', { name: 'DayFlow Messenger' });
const button = (page: Page, name: string) =>
  notice(page).getByRole('button', { name, exact: true });
const show = async (page: Page, state: string, more = ''): Promise<Locator> => {
  await page.goto(`${STATES_URL}/?state=${state}${more}`);
  await expect(page.getByRole('heading', { name: 'Messenger states' })).toBeVisible();
  return notice(page);
};
const fits = async (page: Page, label: string): Promise<void> => {
  const found = await notice(page).evaluate((el) => ({
    wide: document.documentElement.scrollWidth > innerWidth,
    small: [...el.querySelectorAll('button')]
      .map((b) => [b.textContent, b.getBoundingClientRect().height] as const)
      .filter(([, height]) => height < 43.5),
  }));
  expect(found, label).toEqual({ wide: false, small: [] });
};

const RESULTS = ['stopped', 'used', 'nothing', 'unclear'] as const;

for (const theme of ['light', 'dark'] as const) {
  for (const width of [1280, 320]) {
    test(`the notice is clean in every state: ${theme}, ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      for (const state of ['WN', 'WN-ready']) {
        await show(page, state, `&theme=${theme}`);
        await expect(notice(page)).toBeVisible();
        await expectCleanAxe(page, `${state}, ${theme}, ${width}`);
        await fits(page, `${state}, ${theme}, ${width}`);
      }
      for (const stop of RESULTS) {
        await show(page, 'WN', `&theme=${theme}&stop=${stop}`);
        await button(page, 'Stop it').click();
        await expect(button(page, 'Stop it')).toHaveCount(stop === 'unclear' ? 1 : 0);
        await expect(notice(page).getByRole('status')).not.toHaveText(
          /^Someone asked[^?]*stop it\.$/,
        );
        await expectCleanAxe(page, `WN after ${stop}, ${theme}, ${width}`);
        await fits(page, `WN after ${stop}, ${theme}, ${width}`);
      }
    });
  }
}

test('the notice names the time, and "at any time now" once the wait is ready', async ({
  page,
}) => {
  const waiting = await show(page, 'WN');
  await expect(waiting.getByRole('status')).toHaveText(
    'Someone asked to start your messages again. This can happen after December 25 at 03:40 PM. If that wasn’t you, stop it.',
  );
  // It takes no focus, and nothing closes it before an answer.
  await expect(page.locator('body')).toBeFocused();
  await expect(waiting.getByRole('button')).toHaveText(['Stop it', 'It was me']);
  await expect(button(page, 'Stop it')).toHaveClass(/primary/);

  const ready = await show(page, 'WN-ready');
  await expect(ready.getByRole('status')).toHaveText(
    'Someone asked to start your messages again. This can happen at any time now. If that wasn’t you, stop it.',
  );
});

test('a browser clock that is days ahead changes nothing in the notice', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-12-28T00:00:00Z') });
  const waiting = await show(page, 'WN');
  await expect(waiting.getByRole('status')).toContainText('This can happen after December 25');
});

test('at 320px the buttons stand below the text at full width', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await show(page, 'WN');
  const text = await notice(page).getByRole('status').boundingBox();
  const stop = await button(page, 'Stop it').boundingBox();
  const mine = await button(page, 'It was me').boundingBox();
  expect(stop?.y).toBeGreaterThanOrEqual((text?.y ?? 0) + (text?.height ?? 0));
  expect(mine?.y).toBeGreaterThanOrEqual((stop?.y ?? 0) + (stop?.height ?? 0));
  expect(stop?.width).toBe(mine?.width);
  expect(stop?.width).toBeGreaterThan(240);
});

test('"Stop it" takes one press, and focus goes to what happened', async ({ page }) => {
  await show(page, 'WN', '&slow=1');
  await button(page, 'Stop it').focus();
  await page.keyboard.press('Enter');
  const working = button(page, 'Stopping…');
  await expect(working).toHaveAttribute('aria-disabled', 'true');
  await expect(working).toBeFocused();
  // A second press while it works stops nothing twice.
  await page.keyboard.press('Enter');
  const said = notice(page).getByText(/^It was stopped\. Nothing was changed\./);
  await expect(said).toBeFocused();
  await expect(said).toHaveText(
    'It was stopped. Nothing was changed. Change the password of your email. Then sign out every device you don’t know, and remove every passkey or authenticator app you don’t know.',
  );
  await expect(page.getByTestId('stops')).toHaveText('1');
  await expect(notice(page).getByRole('button')).toHaveText(['Open Account & devices', 'Close']);
  await expect(button(page, 'Open Account & devices')).toHaveClass(/primary/);
  await button(page, 'Open Account & devices').click();
  await expect(page.getByText('Opened Account & devices')).toBeVisible();
  // The advice stays until it is closed.
  await button(page, 'Close').click();
  await expect(notice(page)).toHaveCount(0);
});

test('stopped after a use, or without knowing: nothing claims that nothing was changed', async ({
  page,
}) => {
  for (const stop of ['used', 'unknown']) {
    await show(page, 'WN', `&stop=${stop}`);
    await button(page, 'Stop it').click();
    const said = notice(page).getByText(/^It was stopped, but/);
    await expect(said).toBeFocused();
    await expect(said).toHaveText(
      'It was stopped, but messages may already have been started again. Open DayFlow Messenger to check. Change the password of your email. Then sign out every device you don’t know, and remove every passkey or authenticator app you don’t know.',
    );
    await expect(notice(page)).not.toContainText('Nothing was changed');
    await expect(notice(page).getByRole('button')).toHaveText([
      'Open DayFlow Messenger',
      'Open Account & devices',
      'Close',
    ]);
  }
  await button(page, 'Open DayFlow Messenger').click();
  await expect(page.getByText('Opened the messenger')).toBeVisible();
});

test('nothing left to stop: it says so, and the notice about a mark follows', async ({ page }) => {
  await show(page, 'WN', '&stop=nothing');
  await button(page, 'Stop it').click();
  const said = notice(page).getByText(/^There is nothing to stop any more\./);
  await expect(said).toBeFocused();
  await expect(said).toHaveText(
    'There is nothing to stop any more. Messages may have been started again. Open DayFlow Messenger to check.',
  );
  await expect(notice(page).getByRole('button')).toHaveText(['Open DayFlow Messenger', 'Close']);
  await button(page, 'Close').click();
  await expect(notice(page)).toHaveCount(0);

  await show(page, 'WN', '&stop=nothing&mark=1');
  await button(page, 'Stop it').click();
  await expect(notice(page).getByRole('status')).toHaveText(
    'Your messages were started again on December 24 at 02:10 PM. Was that you?',
  );
});

test('without a clear answer both buttons stay, and a second press can work', async ({ page }) => {
  await show(page, 'WN', '&stop=unclear-once');
  await button(page, 'Stop it').click();
  await expect(notice(page).getByRole('status')).toContainText(
    'We don’t know if it was stopped. Try again.',
  );
  await expect(notice(page).getByRole('button')).toHaveText(['Stop it', 'It was me']);
  await button(page, 'Stop it').click();
  await expect(notice(page).getByText(/^It was stopped\. Nothing was changed\./)).toBeFocused();
  await expect(page.getByTestId('stops')).toHaveText('2');
});

test('"It was me" hides this wait on this device, and a new wait shows again', async ({ page }) => {
  await show(page, 'WN');
  await button(page, 'It was me').click();
  await expect(notice(page)).toHaveCount(0);
  await expect(page.getByTestId('stops')).toHaveText('0');
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Messenger states' })).toBeVisible();
  await expect(notice(page)).toHaveCount(0);
  await show(page, 'WN-second');
  await expect(notice(page)).toBeVisible();
});

test('a wait that is over shows nothing', async ({ page }) => {
  await show(page, 'notice-none');
  await expect(notice(page)).toHaveCount(0);
});

// ---- In the app ----

const WAIT = { id: 'w1', endsAt: '2026-12-25T15:40:00.000Z', state: 'waiting', used: false };
const renewedWith = (more: Readonly<Record<string, unknown>>) =>
  ok({ ...(RENEWED.body as Readonly<Record<string, unknown>>), ...more });
const STATUS = { 'GET /v1/messenger/status': ok({ available: true }) };
const noticeFiles = ({ files }: AppRelay): readonly string[] =>
  files.filter((path) => /MessengerNotices|MessengerParts/.test(path));

test('without the field the app shows no notice and loads no part of it', async ({ page }) => {
  const relay = await openApp(page, STATUS);
  await expect(page.locator('.df-ws-shell, main').first()).toBeVisible();
  await page.waitForLoadState('networkidle');
  await expect(notice(page)).toHaveCount(0);
  expect(noticeFiles(relay)).toEqual([]);
});

test('the notice comes with the sign-in, stands above the board, and stops with one request', async ({
  page,
}) => {
  const relay = await openApp(page, {
    ...STATUS,
    'POST /v1/auth/refresh': renewedWith({ startAgainWait: WAIT }),
    'DELETE /v1/messenger/reset-waits/w1': ok({ result: 'stopped', used: false }),
  });
  await expect(notice(page)).toBeVisible();
  await expect(notice(page).getByRole('status')).toContainText(
    'Someone asked to start your messages again. This can happen after December 25',
  );
  // Above the board, and without the package.
  const above = await notice(page).evaluate(
    (el) => el.parentElement?.tagName === 'MAIN' && el.previousElementSibling === null,
  );
  expect(above).toBe(true);
  expect(packageFiles(relay)).toEqual([]);
  expect(relay.asked).toEqual([]);
  await expectCleanAxe(page, 'the app with the notice');

  await button(page, 'Stop it').click();
  await expect(notice(page).getByText(/^It was stopped\. Nothing was changed\./)).toBeFocused();
  expect(relay.asked).toEqual(['DELETE /v1/messenger/reset-waits/w1']);
  expect(packageFiles(relay)).toEqual([]);
  await button(page, 'Open Account & devices').click();
  await expect(page.getByRole('dialog', { name: 'Account & devices' })).toBeVisible();
});

test('a mark and a wait: the mark comes first, and never both', async ({ page }) => {
  await openApp(page, {
    ...STATUS,
    'GET /v1/messenger/profile': ok(PROFILE),
    'POST /v1/auth/refresh': renewedWith({
      startedAgain: { id: 'm1', at: '2026-12-24T14:10:00.000Z' },
      startAgainWait: WAIT,
    }),
  });
  await expect(notice(page)).toHaveCount(1);
  await expect(notice(page).getByRole('status')).toHaveText(
    'Your messages were started again on December 24 at 02:10 PM. Was that you?',
  );
});
