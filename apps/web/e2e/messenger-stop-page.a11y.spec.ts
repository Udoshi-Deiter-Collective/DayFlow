import { expect, type Page, type Route, test } from '@playwright/test';
import { expectCleanAxe } from './fixtures/axe.js';

/** S1: the page behind the link in the email, outside the app. */

const TOKEN = 'k3J9-token_for.the~test-0123456789abcdef';
const LINK = `/stop-start-again.html#${TOKEN}`;
const STOP = '/v1/messenger/reset-waits/stop';

interface Seen {
  /** Every request of the page: method and path with query. */
  readonly all: string[];
  /** The bodies sent to the relay. */
  readonly bodies: string[];
  readonly referers: string[];
}
type Reply = { readonly status: number; readonly body?: unknown } | 'broken' | 'slow';

/** A pretended relay. Without it a request would reach the preview's proxy. */
const watch = async (page: Page, reply: () => Reply): Promise<Seen> => {
  const seen: Seen = { all: [], bodies: [], referers: [] };
  page.on('request', (request) => {
    const { pathname, search } = new URL(request.url());
    seen.all.push(`${request.method()} ${pathname}${search}`);
    seen.referers.push(request.headers()['referer'] ?? '');
  });
  await page.route('**/v1/**', async (route: Route) => {
    seen.bodies.push(route.request().postData() ?? '');
    const answer = reply();
    if (answer === 'broken') return route.abort('connectionreset');
    if (answer === 'slow') {
      await new Promise((resolve) => setTimeout(resolve, 700));
      return route.fulfill({ status: 200, json: { result: 'stopped', used: false } });
    }
    return route.fulfill({ status: answer.status, json: answer.body ?? {} });
  });
  return seen;
};
const stopped = (used?: boolean): Reply => ({
  status: 200,
  body: used === undefined ? { result: 'stopped' } : { result: 'stopped', used },
});
const h1 = (page: Page, name: string) => page.getByRole('heading', { level: 1, name, exact: true });
const stop = (page: Page) => page.getByRole('button', { name: 'Stop it', exact: true });
const toRelay = (seen: Seen): string[] => seen.all.filter((request) => request.includes('/v1/'));

test('opening the page asks the relay nothing, the first time and the tenth', async ({ page }) => {
  const seen = await watch(page, () => stopped(false));
  for (let opening = 0; opening < 10; opening += 1) {
    // A new opening each time: the same address with another fragment would not load again.
    await page.goto('about:blank');
    await page.goto(LINK);
    await expect(h1(page, 'Stop this request?')).toBeVisible();
    await expect(stop(page)).toBeVisible();
  }
  expect(toRelay(seen)).toEqual([]);
  // Its own three files, and nothing from anywhere else.
  expect([...new Set(seen.all)].sort()).toEqual([
    'GET /stop-start-again.css',
    'GET /stop-start-again.html',
    'GET /stop-start-again.js',
  ]);
});

test('the page says what the link is for, names no account, and is not the app', async ({
  page,
}) => {
  await watch(page, () => stopped(false));
  await page.goto(LINK);
  await expect(page).toHaveTitle('Stop this request? - DayFlow');
  const main = page.getByRole('main');
  await expect(main).toContainText('DayFlow');
  await expect(main).toContainText(
    'Someone asked to start the messages of a DayFlow account again. If you got the email and it wasn’t you, stop it here.',
  );
  await expect(main).toContainText(
    'Stopping deletes nothing. If it was you, just close this page.',
  );
  await expect(main).toContainText(
    'You don’t have to sign in. This page never asks for a password, a code or a recovery key.',
  );
  await expect(page.getByRole('heading')).toHaveCount(1);
  await expect(page.locator('#root, input, a')).toHaveCount(0);
  // Nothing takes the focus at the start.
  await expect(page.locator('body')).toBeFocused();
});

test('the token leaves the address and the history, and travels only in the body', async ({
  page,
}) => {
  const seen = await watch(page, () => stopped(false));
  await page.goto(LINK);
  await expect(stop(page)).toBeVisible();
  expect(page.url()).not.toContain(TOKEN);
  expect(new URL(page.url()).hash).toBe('');
  expect(await page.evaluate(() => [location.href, history.length, document.referrer])).toEqual([
    page.url(),
    await page.evaluate(() => history.length),
    '',
  ]);
  await stop(page).click();
  await expect(h1(page, 'It was stopped')).toBeFocused();
  expect(toRelay(seen)).toEqual([`POST ${STOP}`]);
  expect(seen.bodies).toEqual([JSON.stringify({ token: TOKEN })]);
  expect(seen.all.join(' ')).not.toContain(TOKEN);
  expect(seen.referers.join(' ')).not.toContain(TOKEN);
  expect(await page.content()).not.toContain(TOKEN);
  expect(await page.evaluate(() => JSON.stringify([{ ...localStorage }, document.cookie]))).toBe(
    '[{},""]',
  );
});

test('stopped: it says so once, and the button is gone', async ({ page }) => {
  const seen = await watch(page, () => 'slow');
  await page.goto(LINK);
  await page.keyboard.press('Tab');
  await expect(stop(page)).toBeFocused();
  await page.keyboard.press('Enter');
  const working = page.getByRole('button', { name: 'Stopping…' });
  await expect(working).toHaveAttribute('aria-disabled', 'true');
  await expect(working).toBeFocused();
  // A second press while it works asks nothing more.
  await page.keyboard.press('Enter');
  await expect(h1(page, 'It was stopped')).toBeFocused();
  await expect(page).toHaveTitle('It was stopped - DayFlow');
  await expect(page.getByRole('main')).toContainText(
    'Nothing was changed. Someone may have got into the email or the DayFlow account. Change the password of your email. Then sign out every device you don’t know, and remove every passkey or authenticator app you don’t know. You find both in DayFlow under Account & devices. Open DayFlow the way you always do.',
  );
  await expect(page.getByRole('button')).toHaveCount(0);
  await expect(page.getByText('You don’t have to sign in')).toBeHidden();
  expect(toRelay(seen)).toHaveLength(1);
});

test('stopped after a use, or without knowing: nothing claims that nothing was changed', async ({
  page,
}) => {
  for (const used of [true, undefined]) {
    await watch(page, () => stopped(used));
    await page.goto('about:blank');
    await page.goto(LINK);
    await stop(page).click();
    await expect(h1(page, 'It was stopped, but maybe too late')).toBeFocused();
    await expect(page.getByRole('main')).toContainText(
      'It was stopped, but messages may already have been started again. Open DayFlow Messenger to check, the way you always open it. Change the password of your email. Then sign out every device you don’t know, and remove every passkey or authenticator app you don’t know.',
    );
    await expect(page.getByRole('main')).not.toContainText('Nothing was changed');
    await expect(page.getByRole('button')).toHaveCount(0);
    await page.unrouteAll();
  }
});

test('an unknown, an old and a used token get the same answer, and nothing more is shown', async ({
  page,
}) => {
  await watch(page, () => ({
    status: 200,
    body: { result: 'nothing', account: 'someone', reason: 'used' },
  }));
  await page.goto(LINK);
  await stop(page).click();
  await expect(h1(page, 'There is nothing to stop')).toBeFocused();
  await expect(page.getByRole('main')).toContainText(
    'This request was already stopped or has ended, or the link is too old. If there is a newer email, use the link in that one. To be sure, open DayFlow the way you always do and look at DayFlow Messenger.',
  );
  await expect(page.getByRole('main')).not.toContainText(/someone|used/);
  await expect(page.getByRole('button')).toHaveCount(0);
});

test('not reached, or too many tries: it says that it does not know, and can be tried again', async ({
  page,
}) => {
  const answers: Reply[] = [
    { status: 429, body: { error: { code: 'RATE_LIMITED' } } },
    'broken',
    { status: 503 },
    { status: 200, body: { result: 'else' } },
    stopped(false),
  ];
  const seen = await watch(page, () => answers.shift() ?? stopped(false));
  await page.goto(LINK);
  await stop(page).click();
  for (let tries = 0; tries < 4; tries += 1) {
    await expect(h1(page, 'We couldn’t reach DayFlow')).toBeFocused();
    await expect(page.getByRole('alert')).toHaveText(
      'We don’t know if the request was stopped. Try again. You can also stop it in DayFlow: open it on a device where you are signed in and choose “Stop it” above your board.',
    );
    await expect(toRelay(seen)).toHaveLength(tries + 1);
    await page.getByRole('button', { name: 'Try again' }).click();
  }
  await expect(h1(page, 'It was stopped')).toBeFocused();
  await expect(page.locator('#problem')).toBeEmpty();
  expect(seen.bodies).toEqual(Array.from({ length: 5 }, () => JSON.stringify({ token: TOKEN })));
});

test('without a token, with a broken one, or after a reload there is no button', async ({
  page,
}) => {
  const seen = await watch(page, () => stopped(false));
  const incomplete = async (): Promise<void> => {
    await expect(h1(page, 'This link is not complete')).toBeVisible();
    await expect(page.getByRole('alert')).toHaveText(
      'Open the link in the email once more. You can also stop it in DayFlow: open it on a device where you are signed in and choose “Stop it” above your board.',
    );
    await expect(page.getByRole('button')).toHaveCount(0);
  };
  await page.goto('/stop-start-again.html');
  await incomplete();
  await page.goto('about:blank');
  await page.goto('/stop-start-again.html#short');
  await incomplete();
  await page.goto('about:blank');
  await page.goto('/stop-start-again.html#<script>alert(1)</script>-0123456789');
  await incomplete();

  // After a reload the token is gone with the address.
  await page.goto('about:blank');
  await page.goto(LINK);
  await expect(stop(page)).toBeVisible();
  await page.reload();
  await incomplete();
  // A link that the relay calls malformed.
  await page.unrouteAll();
  await watch(page, () => ({ status: 400, body: { error: { code: 'INVALID_REQUEST' } } }));
  await page.goto('about:blank');
  await page.goto(LINK);
  await stop(page).click();
  await incomplete();
  expect(toRelay(seen)).toEqual([`POST ${STOP}`]);
});

test('with scripts switched off the page says so, and shows no button', async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  const seen = await watch(page, () => stopped(false));
  await page.goto(LINK);
  await expect(h1(page, 'This page can’t stop it')).toBeVisible();
  await expect(page.getByRole('main')).toContainText(
    'Scripts are switched off in this browser. Open the link in another browser. You can also stop it in DayFlow: open it on a device where you are signed in and choose “Stop it” above your board.',
  );
  await expect(page.getByRole('button')).toHaveCount(0);
  expect(toRelay(seen)).toEqual([]);
  await context.close();
});

for (const scheme of ['light', 'dark'] as const) {
  for (const width of [1280, 320]) {
    test(`every state is clean: ${scheme}, ${width}px`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await page.setViewportSize({ width, height: 700 });
      const fits = async (label: string): Promise<void> => {
        await expectCleanAxe(page, label);
        const found = await page.evaluate(() => ({
          wide: document.documentElement.scrollWidth > innerWidth,
          column: document.querySelector('main')?.getBoundingClientRect().width ?? 0,
          small: [...document.querySelectorAll('button')]
            .filter((button) => button.getClientRects().length > 0)
            .map((button) => button.getBoundingClientRect().height)
            .filter((height) => height < 43.5),
        }));
        expect(found.wide, label).toBe(false);
        expect(found.column, label).toBeLessThanOrEqual(560);
        expect(found.small, label).toEqual([]);
      };
      const answers: Readonly<Record<string, Reply>> = {
        stopped: stopped(false),
        used: stopped(true),
        nothing: { status: 200, body: { result: 'nothing' } },
        unreached: { status: 503 },
      };
      await watch(page, () => stopped(false));
      await page.goto(LINK);
      await expect(stop(page)).toBeVisible();
      await fits(`before, ${scheme}, ${width}`);
      await page.goto('about:blank');
      await page.goto('/stop-start-again.html');
      await expect(h1(page, 'This link is not complete')).toBeVisible();
      await fits(`incomplete, ${scheme}, ${width}`);
      for (const [name, answer] of Object.entries(answers)) {
        await page.unrouteAll();
        await watch(page, () => answer);
        await page.goto('about:blank');
        await page.goto(LINK);
        await stop(page).click();
        await expect(page.getByRole('heading', { level: 1 })).toBeFocused();
        await fits(`${name}, ${scheme}, ${width}`);
      }
    });
  }
}
