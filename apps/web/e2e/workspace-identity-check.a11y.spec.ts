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

const openWorkspaceAccount = async (page: Page): Promise<Locator> => {
  await page.goto(`${ORIGIN}/?oauth=ok`);
  await page.getByRole('button', { name: /menu/i }).first().click();
  await page.getByRole('menuitem', { name: 'Account & devices' }).click();
  const account = page.getByRole('dialog', { name: 'Account & devices' });
  await expect(account).toContainText(EMAIL);
  return account;
};
const openAlphaAccount = async (page: Page): Promise<Locator> => {
  await page.addInitScript(() => localStorage.setItem('df_alpha_live_account', '1'));
  const signedIn = page.waitForResponse('**/v1/auth/refresh');
  await page.goto(`${ORIGIN}/alpha/index.html`);
  await signedIn;
  await reopenAlphaAccount(page);
  return page.locator('#sheet');
};
const reopenAlphaAccount = async (page: Page): Promise<void> => {
  await page.locator('#nav-menu-trigger').click();
  await page.locator('#nav-menu-panel [data-action="menu"]').click();
  await page.locator('#sheet [data-action="account"]').click();
  await expect(page.locator('#sheet')).toContainText(EMAIL);
};
/** The check by email, in the workspace dialog or in the Alpha sheet. */
const passByEmail = async (panel: Locator): Promise<void> => {
  await panel.getByRole('button', { name: 'Send code by email' }).click();
  const code = panel.getByLabel('Code from the email');
  await expect(code).toBeFocused();
  await code.fill(relay.lastCode());
  await code.press('Enter');
};
const RECOVERY = 'Save these 8 single-use recovery codes now';
const cancelled = (page: Page) =>
  page.waitForRequest((r) => r.method() === 'DELETE' && r.url().endsWith('/v1/auth/totp/enroll'));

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

test('closing the Alpha sheet or leaving the page ends an open setup', async ({ page }) => {
  const sheet = await openAlphaAccount(page);
  const start = async (): Promise<void> => {
    await sheet.locator('[data-action="acct-totp-enroll"]').click();
    await passByEmail(sheet);
    await expect(sheet).toContainText(RECOVERY);
  };
  await start();
  const secret = await secretIn(sheet);
  const byClosing = cancelled(page);
  await page.keyboard.press('Escape');
  await byClosing;
  expect(await page.content()).not.toContain(secret);
  await reopenAlphaAccount(page);
  await expect(sheet.locator('[data-action="acct-totp-enroll"]')).toBeVisible();
  await expect(sheet).not.toContainText(RECOVERY);

  await start();
  const second = await secretIn(sheet);
  const byLeaving = cancelled(page);
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide')));
  await byLeaving;
  expect(await page.content()).not.toContain(second);
});

test('closing the account dialog or leaving the page ends an open setup', async ({ page }) => {
  const account = await openWorkspaceAccount(page);
  const check = page.getByRole('dialog', { name: 'Confirm it is you' });
  await account.getByRole('button', { name: 'Set up authenticator app' }).click();
  await passByEmail(check);
  await expect(account).toContainText(RECOVERY);
  const byLeaving = cancelled(page);
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide')));
  await byLeaving;
  await expect(account).not.toContainText(RECOVERY);

  // Closed while the relay is still answering: the secret must not wait for the next opening.
  let release = (): void => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/v1/auth/totp/enroll', async (route) => {
    if (route.request().method() === 'POST' && route.request().postData()) await held;
    return route.fallback();
  });
  await account.getByRole('button', { name: 'Set up authenticator app' }).click();
  await passByEmail(check);
  await expect(check).toHaveCount(0);
  await account.getByRole('button', { name: 'Done' }).click();
  await expect(account).toHaveCount(0);
  const late = cancelled(page);
  release();
  await late;
});

for (const answer of ['no answer', '503'] as const) {
  test(`a failing mail server still leaves the field for the code: ${answer}`, async ({ page }) => {
    // The relay sends the email, but the page does not get to know.
    const loseAnswer = (): void =>
      relay.replaceNextAnswer('/v1/auth/step-up/email/start', (route) =>
        answer === 'no answer'
          ? route.abort('timedout')
          : route.fulfill({
              status: 503,
              json: {
                error: { code: 'STEP_UP_EMAIL_FAILED', message: 'The email could not be sent.' },
              },
            }),
      );
    loseAnswer();
    const sheet = await openAlphaAccount(page);
    await sheet.locator('[data-action="acct-totp-enroll"]').click();
    await sheet.getByRole('button', { name: 'Send code by email' }).click();
    await expect(sheet.getByLabel('Code from the email')).toBeFocused();
    await expect(sheet.getByRole('alert')).toContainText('may still arrive');
    await expectNoViolations(page, '#sheet');
    await expect(sheet.getByRole('button', { name: 'Send a new code' })).toBeVisible();

    loseAnswer();
    const account = await openWorkspaceAccount(page);
    const check = page.getByRole('dialog', { name: 'Confirm it is you' });
    await account.getByRole('button', { name: 'Set up authenticator app' }).click();
    await check.getByRole('button', { name: 'Send code by email' }).click();
    await expect(check.getByLabel('Code from the email')).toBeFocused();
    await expect(check.getByRole('alert')).toContainText('may still arrive');
    await expect(check.getByRole('button', { name: 'Send a new code' })).toBeVisible();
    // The first email did go out, and its code counts.
    await check.getByLabel('Code from the email').fill(relay.lastCode());
    await page.keyboard.press('Enter');
    await expect(account).toContainText(RECOVERY);
  });
}

test('a browser that wants a new click gets a button, not a second check', async ({ page }) => {
  await page.addInitScript(() => {
    const create = navigator.credentials.create.bind(navigator.credentials);
    let refused = false;
    navigator.credentials.create = async (options) => {
      if (refused) return create(options);
      refused = true;
      throw new DOMException('A user gesture is required.', 'NotAllowedError');
    };
  });
  const account = await openWorkspaceAccount(page);
  await account.getByRole('button', { name: 'Add passkey on this device' }).click();
  await passByEmail(page.getByRole('dialog', { name: 'Confirm it is you' }));
  const next = page.getByRole('dialog', { name: 'Create your passkey' });
  await expect(next.getByRole('button', { name: 'Create passkey' })).toBeFocused();
  await expectNoViolations(page, '.df-stepup-dialog');
  await page.keyboard.press('Enter');
  await expect(account.getByRole('button', { name: /^Remove/ })).toHaveCount(1);

  const sheet = await openAlphaAccount(page);
  await sheet.locator('[data-action="acct-add-passkey"]').click();
  // This account now has a passkey, so the relay offers that first.
  await sheet.getByRole('radio', { name: 'Code by email' }).check();
  await passByEmail(sheet);
  await expect(sheet.getByRole('button', { name: 'Create passkey' })).toBeFocused();
  await expectNoViolations(page, '#sheet');
});

test('a late answer does not close the next check', async ({ page }) => {
  const account = await openWorkspaceAccount(page);
  const check = page.getByRole('dialog', { name: 'Confirm it is you' });
  let release = (): void => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/v1/auth/step-up/verify', async (route) => {
    await held;
    return route.fallback();
  });
  const setUp = account.getByRole('button', { name: 'Set up authenticator app' });
  await setUp.click();
  await passByEmail(check);
  await check.getByRole('button', { name: 'Cancel' }).click();
  await setUp.click();
  await expect(check.getByRole('button', { name: 'Send code by email' })).toBeVisible();
  const answered = page.waitForResponse('**/v1/auth/step-up/verify');
  release();
  await answered;
  await page.waitForTimeout(300);
  await expect(check).toBeVisible();
});

test('without any method the page says who can help, and promises nothing else', async ({
  page,
}) => {
  await page.route('**/v1/auth/step-up', (route) =>
    route.fulfill({ json: { checkId: '01J00000000000000000000000', methods: [], email: EMAIL } }),
  );
  const help = 'turn on sign-in by email';
  const account = await openWorkspaceAccount(page);
  await account.getByRole('button', { name: 'Set up authenticator app' }).click();
  const check = page.getByRole('dialog', { name: 'Confirm it is you' });
  await expect(check).toContainText(help);
  await expect(check).not.toContainText(/sign in again/i);
  await expectNoViolations(page, '.df-stepup-dialog');

  const sheet = await openAlphaAccount(page);
  await sheet.locator('[data-action="acct-totp-enroll"]').click();
  await expect(sheet).toContainText(help);
  await expect(sheet).not.toContainText(/sign in again/i);
});

for (const client of ['workspace', 'Alpha'] as const) {
  test(`a wrong code for turning off is sent once and explained: ${client}`, async ({ page }) => {
    const isAlpha = client === 'Alpha';
    const panel = isAlpha ? await openAlphaAccount(page) : await openWorkspaceAccount(page);
    await panel.getByRole('button', { name: 'Set up authenticator app' }).click();
    await passByEmail(isAlpha ? panel : page.getByRole('dialog', { name: 'Confirm it is you' }));
    await expect(panel).toContainText(RECOVERY);
    const code = await appCode(await secretIn(panel));
    await panel.getByLabel('6-digit authenticator code').fill(code);
    await page.keyboard.press('Enter');
    await panel
      .getByRole('button', { name: /^(Disable|Turn off)/ })
      .first()
      .click();

    let sent = 0;
    page.on('request', (r) => {
      if (r.method() === 'DELETE' && r.url().endsWith('/v1/auth/totp')) sent += 1;
    });
    const field = panel.getByLabel(/verification code to disable/i);
    await field.fill('not-a-recovery-code');
    await page.keyboard.press('Enter');
    await expect(page.getByText('That code did not match').first()).toBeVisible();
    expect(sent).toBe(1);
  });
}
