import { expect, type Locator, type Page, test } from '@playwright/test';
import { EMAIL, expectNoViolations, ORIGIN, openAlphaAccount } from './fixtures/account.js';
import { expectCleanAxe } from './fixtures/axe.js';
import { openNotebook, text as pageText } from './fixtures/notebook.js';
import { startRelay } from './fixtures/relay.js';
import { stubNetwork } from './fixtures/routes.js';
import {
  answerId,
  comeBack,
  NEXT_ID,
  passTheGap,
  questions,
  release,
  serveId,
  servePages,
  setVisible,
} from './fixtures/version.js';

/** An open tab learns that a new version is live, in both web clients. */

const SHOTS = process.env['VERSION_SHOTS'];
const NEW = 'A new version of DayFlow is ready.';
const UNSAVED = 'Something you typed may not be saved yet. Reloading would lose it.';

const bar = (page: Page): Locator => page.locator('.df-version');
const button = (page: Page, name: string): Locator => bar(page).getByRole('button', { name });
const ownId = (page: Page): Promise<string | null> =>
  page.locator('meta[name="dayflow-build"]').getAttribute('content');
/** Enough for the page to have handled an answer it already has. */
const settle = (page: Page): Promise<void> => page.waitForTimeout(300);
const reloadWith = async (page: Page, name: string): Promise<void> => {
  const loaded = page.waitForEvent('load');
  await button(page, name).click();
  await loaded;
  await expect.poll(() => ownId(page)).toBe(NEXT_ID);
};

test.beforeEach(async ({ page }) => {
  await stubNetwork(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
});

for (const client of ['workspace', 'Alpha'] as const) {
  const isAlpha = client === 'Alpha';
  const open = async (page: Page, theme: 'dark' | 'light' = 'dark'): Promise<void> => {
    await page.addInitScript((value) => localStorage.setItem('df-alpha-appearance', value), theme);
    await page.goto(isAlpha ? '/alpha/index.html' : '/');
    await expect(isAlpha ? page.locator('#sphere') : page.locator('.df-ws-topbar')).toBeVisible();
  };

  test.describe(client, () => {
    test('a new version brings the notice, and a reload clears it', async ({ page }) => {
      await open(page);
      const asked = questions(page);
      await release(page);
      const before = await page.evaluate(() => document.activeElement?.tagName);
      await comeBack(page);
      await expect(bar(page).getByRole('status')).toHaveText(NEW);
      expect(await page.evaluate(() => document.activeElement?.tagName)).toBe(before);
      const headers = (await asked[0]?.allHeaders()) ?? {};
      expect(headers['cookie']).toBeUndefined();
      expect(headers['referer']).toBeUndefined();
      expect(headers['authorization']).toBeUndefined();
      expect(asked[0]?.url()).toMatch(/\/version\.json$/);

      await reloadWith(page, 'Reload');
      await comeBack(page);
      await settle(page);
      await expect(bar(page)).toHaveText('');
    });

    test('the same version shows nothing', async ({ page }) => {
      await open(page);
      await comeBack(page);
      await settle(page);
      await expect(bar(page)).toHaveText('');
    });

    for (const [name, answer] of [
      ['the start page', { status: 200, contentType: 'text/html', body: '<!doctype html><p>Hi' }],
      ['an error', { status: 500, json: { build: NEXT_ID } }],
      ['something else', { status: 200, json: { build: { id: NEXT_ID } } }],
    ] as const) {
      test(`${name} as the answer shows nothing`, async ({ page }) => {
        const errors: Error[] = [];
        page.on('pageerror', (error) => errors.push(error));
        await open(page);
        await servePages(page, NEXT_ID);
        await answerId(page, (route) => route.fulfill(answer));
        await comeBack(page);
        await settle(page);
        await expect(bar(page)).toHaveText('');
        expect(errors).toEqual([]);
      });
    }

    test('in the middle of a deployment nothing is shown yet', async ({ page }) => {
      await open(page);
      await serveId(page, NEXT_ID);
      await comeBack(page);
      await settle(page);
      await expect(bar(page)).toHaveText('');
    });

    test('a hidden tab does not ask, and does once it is visible', async ({ page }) => {
      await open(page);
      await setVisible(page, false);
      await settle(page);
      const asked = questions(page);
      await passTheGap(page);
      await page.evaluate(() => window.dispatchEvent(new Event('online')));
      await settle(page);
      expect(asked).toHaveLength(0);
      await setVisible(page, true);
      await expect.poll(() => asked.length).toBe(1);
      await setVisible(page, false);
      await setVisible(page, true);
      await settle(page);
      expect(asked).toHaveLength(1);
    });

    test('Later hides it until the next sign-in', async ({ page }) => {
      const account = { id: 'acct-e2e', email: EMAIL, displayName: 'Test' };
      const answers: Readonly<Record<string, unknown>> = {
        providers: { email: true },
        start: { challengeId: 'challenge-1' },
        verify: { accessToken: 'e2e', account, device: null, deviceStatus: 'approved' },
      };
      await page.route('**/v1/auth/**', (route) => {
        const answer = answers[new URL(route.request().url()).pathname.split('/').at(-1) ?? ''];
        return route.fulfill({ status: answer ? 200 : 401, json: answer ?? {} });
      });
      await page.goto(isAlpha ? '/alpha/index.html#login' : '/login');
      await page.getByLabel(/^Email/).fill(EMAIL);
      await release(page);
      await comeBack(page);
      await button(page, 'Later').click();
      await expect(bar(page)).toHaveText('');

      await page.getByRole('button', { name: 'Send sign-in code' }).click();
      await page.getByLabel(/6-digit/).fill('123456');
      await page.getByRole('button', { name: 'Verify code' }).click();
      await expect(bar(page).getByRole('status')).toHaveText(NEW);
    });

    test('it waits for an open dialog and is never over its buttons', async ({ page }) => {
      await open(page);
      await release(page);
      const dialog = isAlpha ? page.locator('#sheet') : page.locator('.df-ws-dialog');
      if (isAlpha) {
        await page.locator('#nav-menu-trigger').click();
        await page.locator('#nav-menu-panel [data-action="menu"]').click();
      } else {
        await page.keyboard.press('Control+k');
      }
      await expect(dialog).toBeVisible();
      await comeBack(page);
      await settle(page);
      await expect(bar(page)).toHaveText('');
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
      await expect(bar(page).getByRole('status')).toHaveText(NEW);
    });

    for (const theme of ['dark', 'light'] as const) {
      for (const width of [1440, 320]) {
        test(`fits and is accessible: ${theme}, ${width}px`, async ({ page }) => {
          await page.setViewportSize({ width, height: width === 320 ? 640 : 900 });
          await open(page, theme);
          const wide = () => page.evaluate(() => document.documentElement.scrollWidth);
          const before = await wide();
          await release(page);
          await comeBack(page);
          await expect(bar(page).getByRole('status')).toHaveText(NEW);
          expect(await wide()).toBe(before);
          for (const name of ['Reload', 'Later']) {
            await expect(button(page, name)).toBeInViewport({ ratio: 1 });
            const box = await button(page, name).boundingBox();
            expect(Math.min(box?.width ?? 0, box?.height ?? 0)).toBeGreaterThanOrEqual(44);
          }
          // At 320px the globe has findings of its own.
          if (width === 320) await expectNoViolations(page, '.df-version');
          else await expectCleanAxe(page, `${client} notice, ${theme}`);
          if (SHOTS) {
            await page.screenshot({ path: `${SHOTS}/${client}-${theme}-${width}.png` });
          }
          // Nothing stays behind it: at the end of the page the bar is below the content.
          await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
          const [content, notice] = await Promise.all([
            page.locator(isAlpha ? '#board' : '.df-ws-root').boundingBox(),
            bar(page).boundingBox(),
          ]);
          expect((content?.y ?? 0) + (content?.height ?? 0)).toBeLessThanOrEqual(
            (notice?.y ?? 0) + 1,
          );
        });
      }
    }
  });
}

test('works with the keyboard alone and gives the focus back', async ({ page }) => {
  await page.goto('/');
  const tune = page.getByRole('button', { name: 'Tune', exact: true });
  await tune.focus();
  await release(page);
  await comeBack(page);
  await expect(button(page, 'Later')).toBeVisible();
  await expect(tune).toBeFocused();
  await button(page, 'Later').focus();
  await page.keyboard.press('Enter');
  await expect(bar(page)).toHaveText('');
  await expect(tune).toBeFocused();
});

test.describe('typed text', () => {
  const openTasks = async (page: Page): Promise<void> => {
    await page.goto('/hub');
    await page
      .getByRole('group', { name: 'Hub workspace surface' })
      .getByRole('button', { name: /^Tasks/ })
      .click();
    await expect(page.getByRole('region', { name: 'Tasks', exact: true })).toHaveAttribute(
      'aria-busy',
      'false',
      { timeout: 20_000 },
    );
  };

  test('a half-typed task is asked about and stays', async ({ page }) => {
    await openTasks(page);
    const input = page.getByRole('textbox', { name: 'Add a task' });
    await input.fill('Call the lab');
    await release(page);
    await comeBack(page);
    await button(page, 'Reload').click();
    await expect(bar(page).getByRole('status')).toHaveText(UNSAVED);
    await expect(button(page, 'Keep editing')).toBeFocused();
    await expectCleanAxe(page, 'the question before a reload');
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/workspace-question.png` });
    await button(page, 'Keep editing').click();
    await expect(input).toHaveValue('Call the lab');
    await expect(bar(page).getByRole('status')).toHaveText(NEW);
    await button(page, 'Reload').click();
    await reloadWith(page, 'Reload anyway');
  });

  test('a task field is saved before the reload', async ({ page }) => {
    await openTasks(page);
    const input = page.getByRole('textbox', { name: 'Add a task' });
    await input.fill('Draft report');
    await input.press('Enter');
    await expect(input).toHaveValue('');
    const row = page.getByRole('region', { name: 'Tasks', exact: true }).getByRole('row').first();
    await row.click();
    const details = page.getByRole('complementary', { name: 'Task details' });
    await expect(details).toBeVisible();
    await release(page);
    await comeBack(page);
    await expect(button(page, 'Reload')).toBeVisible();
    await details.getByRole('textbox', { name: 'Notes' }).fill('Ask Sam for figures');
    await reloadWith(page, 'Reload');
    await openTasks(page);
    await row.click();
    await expect(details.getByRole('textbox', { name: 'Notes' })).toHaveValue(
      'Ask Sam for figures',
    );
  });

  test('notebook text is saved before the reload', async ({ page }) => {
    await openNotebook(page);
    await page.getByRole('button', { name: 'New page' }).first().click();
    await release(page);
    await comeBack(page);
    await expect(button(page, 'Reload')).toBeVisible();
    await pageText(page).click();
    await page.keyboard.type('Typed right before the reload');
    await reloadWith(page, 'Reload');
    await openNotebook(page);
    await page.getByRole('treegrid', { name: 'Pages' }).getByRole('row').first().click();
    await expect(pageText(page)).toContainText('Typed right before the reload');
  });

  test('Alpha: unapplied interests are asked about', async ({ page }) => {
    await page.goto('/alpha/index.html');
    await page.locator('#board [data-action="choose"]').first().click();
    await expect(page.locator('#interests')).toBeVisible();
    await release(page);
    await comeBack(page);
    await page.getByRole('checkbox', { name: 'World news' }).first().uncheck();
    await button(page, 'Reload').click();
    await expect(bar(page).getByRole('status')).toHaveText(UNSAVED);
    await button(page, 'Keep editing').click();
    await page.getByRole('checkbox', { name: 'World news' }).first().check();
    await reloadWith(page, 'Reload');
  });

  test('Alpha: an unfinished setup is asked about', async ({ page }) => {
    await page.goto('/alpha/index.html#welcome');
    await page.locator('[data-action="onb-guest"]').click();
    await release(page);
    await comeBack(page);
    await button(page, 'Reload').click();
    await expect(bar(page).getByRole('status')).toHaveText(UNSAVED);
  });
});

test.describe('a part that is gone', () => {
  const gone = (page: Page, part: RegExp): Promise<void> =>
    page.route(part, (route) => route.fulfill({ status: 404, body: 'Not Found' }));

  test('a view says so in its place, and a reload brings it', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('.df-ws-topbar')).toBeVisible();
    await release(page);
    const part = /assets\/chunk-HubView-/;
    await gone(page, part);
    await page.getByRole('button', { name: 'Hub', exact: true }).click();
    const place = page.getByRole('region', { name: 'Not loaded' });
    await expect(place.getByRole('status')).toHaveText(NEW);
    await expect(bar(page)).toBeHidden();
    await expect(page.locator('.df-ws-topbar')).toBeVisible();
    await expectCleanAxe(page, 'a view that did not load');
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/workspace-missing-view.png` });

    await page.unroute(part);
    const loaded = page.waitForEvent('load');
    await place.getByRole('button', { name: 'Reload' }).click();
    await loaded;
    await expect(page.getByRole('group', { name: 'Hub workspace surface' })).toBeVisible();
    await expect(place).toHaveCount(0);
  });

  test('a dialog brings the notice, again after Later, and blocks nothing', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('.df-ws-topbar')).toBeVisible();
    await gone(page, /assets\/chunk-CommandPalette-/);
    // The header is there a moment before the shortcuts are.
    await expect(async () => {
      await page.keyboard.press('Control+k');
      // The same version is live, so the notice does not promise a new one.
      await expect(bar(page).getByRole('status')).toHaveText(
        'Part of DayFlow did not load. Reload to try again.',
        { timeout: 1_000 },
      );
    }).toPass();
    await button(page, 'Later').click();
    await expect(bar(page)).toHaveText('');
    await page.keyboard.press('Control+k');
    await expect(button(page, 'Reload')).toBeVisible();
  });

  test('the whole workspace', async ({ page }) => {
    await gone(page, /assets\/chunk-WorkspaceApp-/);
    await page.goto('/');
    const place = page.getByRole('region', { name: 'Not loaded' });
    await expect(place.getByRole('status')).toContainText('did not load');
    await expect(place.getByRole('button', { name: 'Reload' })).toBeVisible();
  });

  test('Alpha: the authenticator setup', async ({ page }) => {
    const relay = await startRelay(EMAIL, { origin: ORIGIN, account: true });
    await relay.signIn(page);
    const panel = await openAlphaAccount(page);
    await release(page);
    await gone(page, /alpha\/authenticator-setup\.js/);
    await panel.getByRole('button', { name: 'Set up authenticator app' }).click();
    await expect(page.locator('#toast')).toContainText('Could not start the setup');
    await page.keyboard.press('Escape');
    await expect(bar(page).getByRole('status')).toHaveText(NEW);
    await page.close();
    await relay.close();
  });
});
