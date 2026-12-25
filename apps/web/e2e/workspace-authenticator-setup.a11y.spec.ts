import { readFile } from 'node:fs/promises';
import { expect, type Locator, type Page, test } from '@playwright/test';
import jsQR from 'jsqr';
import {
  appCode,
  cancelled,
  EMAIL,
  expectNoViolations,
  ORIGIN,
  openAlphaAccount,
  openWorkspaceAccount,
  passByEmail,
  SETUP,
  secretIn,
} from './fixtures/account.js';
import { startRelay, type TestRelay } from './fixtures/relay.js';
import { stubNetwork } from './fixtures/routes.js';

/** The three steps to an authenticator app, in both web clients, against the real relay. */

const SHOTS = process.env['SETUP_SHOTS'];
const FIELD = '6-digit code from the app';

let relay: TestRelay;
test.beforeEach(async ({ page }) => {
  relay = await startRelay(EMAIL, { origin: ORIGIN, account: true });
  await stubNetwork(page);
  await relay.signIn(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
});
test.afterEach(async ({ page }) => {
  await page.close();
  await relay.close();
});

const shoot = async (panel: Locator, name: string): Promise<void> => {
  if (!SHOTS) return;
  await panel.screenshot({ path: `${SHOTS}/${name}.png` });
};

/** Read the QR code from a picture of the page, as a camera would. */
const scan = async (page: Page, panel: Locator): Promise<string | undefined> => {
  const png = await panel.getByRole('img', { name: /QR code/ }).screenshot();
  const reader = await page.context().newPage();
  const { data, width, height } = await reader.evaluate(async (base64) => {
    const image = new Image();
    image.src = `data:image/png;base64,${base64}`;
    await image.decode();
    const canvas = new OffscreenCanvas(image.width, image.height);
    const context = canvas.getContext('2d');
    if (!context) throw new Error('No canvas');
    context.drawImage(image, 0, 0);
    const pixels = context.getImageData(0, 0, image.width, image.height).data;
    return { data: Array.from(pixels), width: image.width, height: image.height };
  }, png.toString('base64'));
  await reader.close();
  return jsQR(new Uint8ClampedArray(data), width, height, { inversionAttempts: 'dontInvert' })
    ?.data;
};

const codesIn = (panel: Locator): Promise<string[]> =>
  panel.getByRole('list', { name: 'Recovery codes' }).locator('code').allInnerTexts();

/** The setup itself, without the rest of the account panel. */
const setupIn = (panel: Locator): Locator => panel.locator('.df-setup, .setup');

for (const client of ['workspace', 'Alpha'] as const) {
  const isAlpha = client === 'Alpha';
  const box = isAlpha ? '#sheet' : '.df-ws-dialog';
  const open = (page: Page): Promise<Locator> =>
    isAlpha ? openAlphaAccount(page) : openWorkspaceAccount(page);
  const checkIn = (page: Page, panel: Locator): Locator =>
    isAlpha ? panel : page.getByRole('dialog', { name: 'Confirm it is you' });
  const start = async (page: Page, panel: Locator): Promise<void> => {
    await panel.getByRole('button', { name: 'Set up authenticator app' }).click();
    await passByEmail(checkIn(page, panel), relay);
    await expect(panel).toContainText(SETUP);
  };

  test.describe(client, () => {
    for (const theme of ['light', 'dark'] as const) {
      test(`the QR code as drawn holds the address from the relay: ${theme}`, async ({ page }) => {
        await page.addInitScript((mode) => {
          localStorage.setItem('df-theme', `emberline-${mode}`);
          localStorage.setItem('df-alpha-appearance', mode);
          // The Alpha page keeps the choice for each account.
          const get = Storage.prototype.getItem;
          Storage.prototype.getItem = function (key) {
            return key.startsWith('df-alpha-appearance:') ? mode : get.call(this, key);
          };
        }, theme);
        const panel = await open(page);
        const answer = page.waitForResponse(
          (r) => r.url().endsWith('/v1/auth/totp/enroll') && r.ok(),
        );
        await start(page, panel);
        const { otpauthUri, secret } = (await (await answer).json()) as {
          otpauthUri: string;
          secret: string;
        };
        const setup = setupIn(panel);
        await expect(setup.getByRole('heading', { name: SETUP })).toBeFocused();
        expect(await scan(page, panel)).toBe(otpauthUri);
        expect(await secretIn(panel)).toBe(secret);
        const label = await setup.getByRole('img', { name: /QR code/ }).getAttribute('aria-label');
        expect(label).not.toContain(secret);
        await expect(setup.getByRole('link', { name: 'Open my authenticator app' })).toBeHidden();
        await expectNoViolations(page, box);
        await shoot(panel, `${client}-${theme}-wide`);
        await shoot(setup, `${client}-${theme}-wide-setup`);

        await page.setViewportSize({ width: 320, height: 800 });
        await setup.getByText('Can’t scan it?').click();
        await expect(setup.getByText('choose “time-based”')).toBeVisible();
        expect(await scan(page, panel)).toBe(otpauthUri);
        const overflow = await setup.evaluate((node) => {
          const parents = [];
          const dialog = node.closest('dialog');
          for (let el: Element | null = node; el; el = el === dialog ? null : el.parentElement)
            parents.push(el);
          return parents
            .filter((el) => el.scrollWidth > el.clientWidth + 1)
            .map((el) => el.className);
        });
        expect(overflow).toEqual([]);
        await expectNoViolations(page, box);
        await setup.getByLabel(FIELD).fill('000000');
        await page.keyboard.press('Enter');
        await expect(setup.getByRole('alert')).toContainText('did not match');
        await shoot(panel, `${client}-${theme}-320`);
        await page.setViewportSize({ width: 320, height: 2000 });
        await shoot(setup, `${client}-${theme}-320-setup`);
      });
    }

    test('nothing with the secret leaves the page, and closing clears it', async ({
      page,
      context,
    }) => {
      await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: ORIGIN });
      const left: string[] = [];
      page.on('request', (r) =>
        left.push(`${r.url()} ${JSON.stringify(r.headers())} ${r.postData() ?? ''}`),
      );
      page.on('console', (message) => left.push(message.text()));
      const panel = await open(page);
      const libraries = (): string[] => left.filter((l) => /lean-qr|AuthenticatorSetup/.test(l));
      expect(libraries()).toEqual([]);
      await start(page, panel);
      expect(libraries().length).toBeGreaterThan(0);
      const setup = setupIn(panel);
      const secret = await secretIn(panel);
      const codes = await codesIn(panel);
      expect(codes).toHaveLength(8);

      const clipboard = (): Promise<string> => page.evaluate(() => navigator.clipboard.readText());
      await setup.getByText('Can’t scan it?').click();
      await setup.getByRole('button', { name: 'Copy setup key' }).click();
      await expect(setup.getByText('Setup key copied.')).toBeVisible();
      expect(await clipboard()).toBe(secret);
      await setup.getByRole('button', { name: 'Copy codes' }).click();
      await expect(setup.getByText('Recovery codes copied.')).toBeVisible();
      expect(await clipboard()).toBe(codes.join('\n'));
      const saving = page.waitForEvent('download');
      await setup.getByRole('button', { name: 'Download as text file' }).click();
      const file = await saving;
      expect(file.suggestedFilename()).toBe('dayflow-recovery-codes.txt');
      const text = await readFile(await file.path(), 'utf8');
      for (const code of codes) expect(text).toContain(code);
      expect(text).not.toContain(EMAIL);
      expect(text).not.toContain(secret);

      // Entries that belong elsewhere are explained here and never sent.
      const field = setup.getByLabel(FIELD);
      for (const [entry, message] of [
        [codes[0] ?? '', 'That is a recovery code.'],
        [secret, 'That is the setup key.'],
        ['12', 'Type the 6 digits'],
      ] as const) {
        await field.fill(entry);
        await page.keyboard.press('Enter');
        await expect(setup.getByRole('alert')).toContainText(message);
        await expect(field).toBeFocused();
        await expect(field).toHaveAttribute('aria-invalid', 'true');
      }
      expect(left.filter((l) => l.includes('/v1/auth/totp/verify'))).toEqual([]);

      const ending = cancelled(page);
      await page.keyboard.press('Escape');
      await ending;
      const groups = secret.match(/.{4}/g)?.join(' ') ?? '';
      const html = await page.content();
      for (const value of [secret, groups, 'otpauth', ...codes]) expect(html).not.toContain(value);
      await expect(page.getByRole('img', { name: /QR code/ })).toHaveCount(0);
      const stored = await page.evaluate(() =>
        JSON.stringify([{ ...localStorage }, { ...sessionStorage }, location.href, history.state]),
      );
      for (const value of [secret, groups, 'otpauth', ...codes]) {
        expect(stored).not.toContain(value);
        expect(
          left.filter((l) => l.includes(value) || l.includes(encodeURIComponent(value))),
        ).toEqual([]);
      }
    });

    test('a wrong code gets help, and the next one turns the app on', async ({ page }) => {
      const panel = await open(page);
      await start(page, panel);
      const setup = setupIn(panel);
      const field = setup.getByLabel(FIELD);
      const secret = await secretIn(panel);
      const right = await appCode(secret);
      await field.fill(right === '000000' ? '111111' : '000000');
      await page.keyboard.press('Enter');
      await expect(setup.getByRole('alert')).toContainText('Wait until the app shows a new code');
      await expect(setup.getByRole('alert')).toContainText('clock on your phone');
      await expect(setup.getByRole('alert')).toContainText('Do not enter a recovery code');
      await expect(field).toBeFocused();
      await expectNoViolations(page, box);
      await field.fill(`${right.slice(0, 3)} ${right.slice(3)}`);
      await setup.getByRole('button', { name: 'Turn on authenticator' }).click();
      await expect(panel.getByText('Your authenticator app is turned on.')).toBeVisible();
      await expect(panel).toContainText('8 recovery codes left');
      // The Alpha page draws the panel anew, so focus has to be on the news itself.
      await expect(
        isAlpha
          ? panel.locator('#acct-notice')
          : panel.getByRole('heading', { name: 'Passkeys & authenticator' }),
      ).toBeFocused();
      await expect(panel).toContainText('Turned on authenticator app');
      expect(await panel.innerText()).not.toMatch(/totp/i);

      // A replacement names its own button, and asks with the app in use now.
      await panel.getByRole('button', { name: 'Replace' }).click();
      const check = checkIn(page, panel);
      await expect(check.getByRole('button', { name: 'Confirm' })).toBeVisible();
      expect(await check.innerText()).not.toMatch(/totp/i);
      await check.getByRole('textbox').fill(await appCode(secret, 1));
      await page.keyboard.press('Enter');
      await expect(setup.getByRole('heading', { name: 'Set up your new' })).toBeFocused();
      await expect(setup).toContainText('They replace your old recovery codes');
      await setup.getByLabel(FIELD).fill(await appCode(await secretIn(panel)));
      await setup.getByRole('button', { name: 'Use the new app' }).click();
      await expect(panel.getByText('The old one no longer works.')).toBeVisible();
    });

    test('a setup that ran out says so and starts again in the same place', async ({ page }) => {
      await page.clock.install();
      const panel = await open(page);
      await start(page, panel);
      const setup = setupIn(panel);
      const old = await secretIn(panel);
      await setup.getByLabel(FIELD).fill('123');
      await page.clock.fastForward('15:01');
      const title = setup.getByRole('heading', { name: 'This setup is no longer open' });
      await expect(title).toBeFocused();
      await expect(setup.getByRole('alert')).toContainText('Nothing was changed.');
      expect(await page.content()).not.toContain(old);
      await expectNoViolations(page, box);
      await shoot(setup, `${client}-ended`);

      await setup.getByRole('button', { name: 'Start again' }).click();
      await passByEmail(checkIn(page, panel), relay);
      await expect(setup.getByRole('heading', { name: SETUP })).toBeFocused();
      const next = await secretIn(panel);
      expect(next).not.toBe(old);

      // Forgotten by the relay first, for example because another window started one.
      relay.replaceNextAnswer('/v1/auth/totp/verify', (route) =>
        route.fulfill({
          status: 400,
          json: { error: { code: 'TOTP_NOT_ENROLLED', message: 'Start again.' } },
        }),
      );
      await setup.getByLabel(FIELD).fill('123456');
      await page.keyboard.press('Enter');
      await expect(title).toBeFocused();
      await setup.getByRole('button', { name: 'Close' }).click();
      await expect(panel.getByRole('button', { name: 'Set up authenticator app' })).toBeVisible();
      await expect(panel.getByRole('heading', { name: 'Passkeys & authenticator' })).toBeFocused();
    });

    test('a lost answer never claims that nothing was changed', async ({ page }) => {
      const panel = await open(page);
      await start(page, panel);
      const setup = setupIn(panel);
      relay.replaceNextAnswer('/v1/auth/totp/verify', (route) => route.abort('timedout'));
      await setup.getByLabel(FIELD).fill(await appCode(await secretIn(panel)));
      await page.keyboard.press('Enter');
      await expect(setup.getByRole('alert')).toContainText('DayFlow got no answer');
      await page.keyboard.press('Enter');
      await expect(setup.getByRole('heading', { name: 'Check if the setup worked' })).toBeFocused();
      await expect(setup).not.toContainText('Nothing was changed');
      await setup.getByRole('button', { name: 'Close' }).click();
      await expect(panel).toContainText('Authenticator app active');
    });

    test.describe('on a phone', () => {
      test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
      test('a link opens the app on the same device', async ({ page }) => {
        const panel = await open(page);
        await start(page, panel);
        const link = setupIn(panel).getByRole('link', { name: 'Open my authenticator app' });
        await expect(link).toBeVisible();
        expect(await link.getAttribute('href')).toBe(await scan(page, panel));
        await expectNoViolations(page, box);
        await shoot(setupIn(panel), `${client}-phone`);
      });
    });
  });
}
