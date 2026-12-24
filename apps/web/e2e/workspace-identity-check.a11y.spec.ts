import AxeBuilder from '@axe-core/playwright';
import { expect, type Locator, type Page, test } from '@playwright/test';
import { startRelay, type TestRelay } from './fixtures/relay.js';
import { stubNetwork } from './fixtures/routes.js';

/**
 * The identity check before a sign-in method changes, in both web clients, against the real relay
 * and a virtual passkey. The session is signed in, but not recently.
 */

// Browsers refuse passkeys on a bare IP address.
const ORIGIN = 'http://localhost:4173';
const EMAIL = 'owner@example.com';
const TOTP = new URL('../../../services/relay/dist/crypto/totp.js', import.meta.url).href;

let relay: TestRelay;
test.beforeEach(async ({ page }) => {
  relay = await startRelay(EMAIL, { origin: ORIGIN, account: true });
  await stubNetwork(page);
  await relay.signIn(page);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  await page.emulateMedia({ reducedMotion: 'reduce' });
});
test.afterEach(async ({ page }) => {
  await page.close();
  await relay.close();
});

const appCode = async (secret: string, stepsAhead = 0): Promise<string> => {
  const totp = (await import(TOTP)) as { computeTotpAtStep(secret: string, step: number): string };
  return totp.computeTotpAtStep(secret, Math.floor(Date.now() / 30_000) + stepsAhead);
};

const expectNoViolations = async (page: Page, selector: string): Promise<void> => {
  const { violations } = await new AxeBuilder({ page })
    .include(selector)
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(violations.map((v) => [v.id, v.nodes[0]?.target])).toEqual([]);
};

const secretIn = async (panel: Locator): Promise<string> =>
  (await panel.getByText('Secret key:').locator('code').innerText()).trim();

test('the workspace asks for a check, and every method works by keyboard', async ({ page }) => {
  await page.goto(`${ORIGIN}/?oauth=ok`);
  await page.getByRole('button', { name: /menu/i }).first().click();
  await page.getByRole('menuitem', { name: 'Account & devices' }).click();
  const account = page.getByRole('dialog', { name: 'Account & devices' });
  const check = page.getByRole('dialog', { name: 'Confirm it is you' });
  const code = check.getByRole('textbox');

  // First authenticator: only email is left, because this account has nothing stronger.
  const setUp = account.getByRole('button', { name: 'Set up authenticator app' });
  await setUp.focus();
  await page.keyboard.press('Enter');
  await expect(check).toContainText(EMAIL);
  await expect(check.getByRole('button', { name: 'Send code by email' })).toBeFocused();
  await expectNoViolations(page, '.df-stepup-dialog');

  // Escape closes the check alone, and focus goes back to where it was.
  await page.keyboard.press('Escape');
  await expect(check).toHaveCount(0);
  await expect(account).toBeVisible();
  await expect(setUp).toBeFocused();

  await page.keyboard.press('Enter');
  await expect(check.getByRole('button', { name: 'Send code by email' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(code).toBeFocused();
  const sent = relay.lastCode();
  await page.keyboard.type(sent.startsWith('111') ? '222-222' : '111-111');
  await page.keyboard.press('Enter');
  await expect(check.getByRole('alert')).toBeVisible();
  await expect(code).toHaveAttribute('aria-invalid', 'true');
  await expectNoViolations(page, '.df-stepup-dialog');
  await code.fill(sent);
  await page.keyboard.press('Enter');
  await expect(check).toHaveCount(0);
  const first = await secretIn(account);
  await account.getByLabel('6-digit authenticator code').fill(await appCode(first));
  await account.getByRole('button', { name: 'Confirm TOTP' }).click();
  await expect(account).toContainText('Authenticator app active');

  // From now on email is not enough.
  await account.getByRole('button', { name: 'Add passkey on this device' }).click();
  await expect(check.getByRole('radio')).toHaveCount(2);
  await expect(check.getByRole('radio', { name: 'Authenticator app' })).toBeFocused();
  await expect(check).not.toContainText(EMAIL);
  await page.setViewportSize({ width: 320, height: 640 });
  await expectNoViolations(page, '.df-stepup-dialog');
  await page.setViewportSize({ width: 1280, height: 720 });
  await code.fill(await appCode(first, 1));
  await page.keyboard.press('Enter');
  await expect(check).toHaveCount(0);
  const remove = account.getByRole('button', { name: /^Remove/ });
  await expect(remove).toHaveCount(1);

  // Replacing: the new setup can be cancelled, and the old app stays in use.
  await account.getByRole('button', { name: 'Replace' }).click();
  await check.getByRole('button', { name: 'Use passkey' }).click();
  await expect(account).toContainText('Your current app and its recovery codes keep working');
  expect(await secretIn(account)).not.toBe(first);
  await expectNoViolations(page, '.df-ws-dialog');
  await account.getByRole('button', { name: 'Cancel setup' }).click();
  await expect(account).toContainText('Authenticator app active');

  await remove.click();
  await check.getByRole('button', { name: 'Use passkey' }).click();
  await expect(remove).toHaveCount(0);
  await expect(account).toBeVisible();
});

test('the Alpha board asks for the same check', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('df_alpha_live_account', '1'));
  const signedIn = page.waitForResponse('**/v1/auth/refresh');
  await page.goto(`${ORIGIN}/alpha/index.html`);
  await signedIn;
  const trigger = page.locator('#nav-menu-trigger');
  await trigger.click();
  await page.locator('#nav-menu-panel [data-action="menu"]').click();
  const sheet = page.locator('#sheet');
  await sheet.locator('[data-action="account"]').click();
  await expect(sheet).toContainText(EMAIL);

  await sheet.locator('[data-action="acct-add-passkey"]').click();
  await expect(sheet.getByRole('heading', { name: 'Confirm it is you' })).toBeVisible();
  await expect(sheet.getByRole('button', { name: 'Send code by email' })).toBeFocused();
  await expectNoViolations(page, '#sheet');
  await sheet.getByRole('button', { name: 'Cancel' }).click();
  await expect(sheet).toContainText('No passkeys registered yet');

  await sheet.locator('[data-action="acct-add-passkey"]').click();
  await sheet.getByRole('button', { name: 'Send code by email' }).click();
  const code = sheet.getByLabel('Code from the email');
  await expect(code).toBeFocused();
  await code.fill('12');
  await page.keyboard.press('Enter');
  await expect(sheet.getByRole('alert')).toHaveText('Enter the whole code.');
  await expectNoViolations(page, '#sheet');
  await code.fill(relay.lastCode());
  await page.keyboard.press('Enter');
  await expect(sheet.locator('[data-action^="acct-del-passkey"]')).toHaveCount(1);

  await sheet.locator('[data-action="acct-totp-enroll"]').click();
  await expect(sheet.getByRole('radio')).toHaveCount(2);
  await expect(sheet.getByRole('radio', { name: 'Passkey' })).toBeFocused();
  await expectNoViolations(page, '#sheet');
  await page.keyboard.press('Enter');
  await expect(sheet).toContainText('Save these 8 single-use recovery codes now');
  await sheet.locator('#acct-totp-code').fill(await appCode(await secretIn(sheet)));
  await page.keyboard.press('Enter');
  await expect(sheet).toContainText('Authenticator app active');

  await sheet.locator('[data-action^="acct-del-passkey"]').click();
  await expect(sheet.getByRole('radio', { name: 'Authenticator app' })).toBeVisible();
  await expect(sheet.getByRole('radio', { name: 'Code by email' })).toHaveCount(0);
  await sheet.getByRole('button', { name: 'Use passkey' }).click();
  await expect(sheet).toContainText('No passkeys registered yet');
});
