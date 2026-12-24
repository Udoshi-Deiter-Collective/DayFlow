import { expect, type Locator, type Page, test } from '@playwright/test';
import {
  addPasskeyDevice,
  EMAIL,
  expectNoViolations,
  ORIGIN,
  openAlphaAccount,
  openWorkspaceAccount,
  passByEmail,
} from './fixtures/account.js';
import { startRelay, type TestRelay } from './fixtures/relay.js';
import { stubNetwork } from './fixtures/routes.js';

/** Adding and removing passkeys in both web clients: what happened stays readable in the panel. */

const SHOTS = process.env['SETUP_SHOTS'];
const VERIFY = '/v1/auth/passkey/register/verify';

let relay: TestRelay;
let takeDeviceAway: () => Promise<void>;
test.beforeEach(async ({ page }) => {
  relay = await startRelay(EMAIL, { origin: ORIGIN, account: true });
  await stubNetwork(page);
  await relay.signIn(page);
  takeDeviceAway = await addPasskeyDevice(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
});
test.afterEach(async ({ page }) => {
  await page.close();
  await relay.close();
});

/** Make the browser refuse, with the error it uses for that. */
const refuseWith = (page: Page, name: string): Promise<void> =>
  page.evaluate((errorName) => {
    navigator.credentials.create = async () => {
      throw new DOMException('Refused by the test.', errorName);
    };
  }, name);

for (const client of ['workspace', 'Alpha'] as const) {
  const isAlpha = client === 'Alpha';
  const box = isAlpha ? '#sheet' : '.df-ws-dialog';
  const open = (page: Page): Promise<Locator> =>
    isAlpha ? openAlphaAccount(page) : openWorkspaceAccount(page);
  const checkIn = (page: Page, panel: Locator): Locator =>
    isAlpha ? panel : page.getByRole('dialog', { name: 'Confirm it is you' });
  /** With a passkey on the account, email is the second choice in the check. */
  const pass = async (page: Page, panel: Locator): Promise<void> => {
    const check = checkIn(page, panel);
    await expect(check.getByRole('button', { name: /Use passkey|Send code/ })).toBeVisible();
    const byEmail = check.getByRole('radio', { name: 'Code by email' });
    if (await byEmail.count()) await byEmail.check();
    await passByEmail(check, relay);
  };
  const add = async (page: Page, panel: Locator): Promise<void> => {
    await panel.getByRole('button', { name: 'Add passkey on this device' }).click();
    await pass(page, panel);
  };
  const removeButtons = (panel: Locator): Locator =>
    panel.getByRole('button', { name: /^Remove / });
  const added = (panel: Locator): Locator => panel.getByText(/Passkey “.*” was added/);

  test.describe(client, () => {
    test('a new passkey is marked, and a second try says that nothing was added', async ({
      page,
    }) => {
      const panel = await open(page);
      await add(page, panel);
      await expect(added(panel)).toBeVisible();
      await expect(added(panel)).toHaveAttribute('role', 'status');
      await expect(panel.getByText('New', { exact: true })).toBeVisible();
      await expect(removeButtons(panel)).toHaveCount(1);
      await expect(panel).toContainText('Not used yet');
      await expect(removeButtons(panel)).toHaveAccessibleName(/Remove .*Added .*20\d\d/);
      await expectNoViolations(page, box);

      await add(page, panel);
      const news = panel.getByText(
        'This device already has a DayFlow passkey. Nothing was added, and there is nothing you need to do.',
      );
      await expect(news).toHaveAttribute('role', 'status');
      await expect(removeButtons(panel)).toHaveCount(1);
      await expect(panel.getByText('New', { exact: true })).toHaveCount(0);
      await expectNoViolations(page, box);
      if (SHOTS) await panel.screenshot({ path: `${SHOTS}/${client}-passkey-exists.png` });
      // Longer than any toast.
      await page.waitForTimeout(5000);
      await expect(news).toBeVisible();
      await removeButtons(panel).click();
      await expect(news).toHaveCount(0);
    });

    test('a stopped request says that nothing was added', async ({ page }) => {
      const panel = await open(page);
      await refuseWith(page, 'NotAllowedError');
      await add(page, panel);
      const next = isAlpha ? panel : page.getByRole('dialog', { name: 'Create your passkey' });
      await expect(next.getByRole('button', { name: 'Create passkey' })).toBeFocused();
      await next.getByRole('button', { name: 'Cancel' }).click();
      await expect(panel.getByRole('alert')).toHaveText(
        'No passkey was added. The request was cancelled or took too long. You can try again.',
      );
      await expect(panel).toContainText('No passkeys registered yet');
    });

    test('any other failure is told apart, from the browser and from the relay', async ({
      page,
    }) => {
      const panel = await open(page);
      relay.replaceNextAnswer(VERIFY, (route) => route.abort('timedout'));
      await add(page, panel);
      // The answer got lost, but the relay has the passkey.
      await expect(added(panel)).toBeVisible();
      await expect(panel.getByText('New', { exact: true })).toBeVisible();

      await refuseWith(page, 'NotSupportedError');
      await add(page, panel);
      const alert = panel.getByRole('alert');
      await expect(alert).toContainText('No passkey was added.');
      await expect(alert).not.toContainText('already has');
      await expect(alert).not.toContainText('cancelled');

      await page.route('**/v1/auth/passkey/register/options', (route) =>
        route.fulfill({
          status: 429,
          json: { error: { code: 'RATE_LIMITED', message: 'Try again in one hour.' } },
        }),
      );
      await panel.getByRole('button', { name: 'Add passkey on this device' }).click();
      await expect(alert).toHaveText('No passkey was added. Try again in one hour.');
      await expect(removeButtons(panel)).toHaveCount(1);
    });

    test('only the last passkey asks before it goes', async ({ page }) => {
      const panel = await open(page);
      await add(page, panel);
      await expect(removeButtons(panel)).toHaveCount(1);
      await takeDeviceAway();
      await addPasskeyDevice(page);
      await add(page, panel);
      await expect(removeButtons(panel)).toHaveCount(2);
      const question = panel.getByRole('heading', { name: 'Remove your last passkey?' });

      await removeButtons(panel).first().click();
      await pass(page, panel);
      await expect(panel.getByText(/Passkey “.*” was removed/)).toBeVisible();
      await expect(removeButtons(panel)).toHaveCount(1);

      let asked = 0;
      page.on('request', (r) => {
        if (r.method() === 'DELETE') asked += 1;
      });
      await removeButtons(panel).click();
      await expect(question).toBeFocused();
      await expect(panel).toContainText(`you sign in with a code sent to ${EMAIL}.`);
      await expectNoViolations(page, box);
      if (SHOTS) await panel.screenshot({ path: `${SHOTS}/${client}-passkey-last.png` });
      await panel.getByRole('button', { name: 'Keep passkey' }).click();
      await expect(question).toHaveCount(0);
      await expect(removeButtons(panel)).toBeFocused();

      // A server without email sign-in leaves no way in.
      await page.route('**/v1/auth/providers', (route) =>
        route.fulfill({ json: { email: false, oauth: { google: true } } }),
      );
      await removeButtons(panel).click();
      await expect(panel).toContainText('Nothing else is left to sign in with');
      await page.unroute('**/v1/auth/providers');

      await page.route('**/v1/auth/providers', (route) => route.abort('timedout'));
      await removeButtons(panel).click();
      await expect(panel.getByRole('alert')).toContainText('It was not removed.');
      await expect(question).toHaveCount(0);
      await page.unroute('**/v1/auth/providers');
      expect(asked).toBe(0);

      await removeButtons(panel).click();
      await panel.getByRole('button', { name: 'Yes, remove it' }).click();
      await pass(page, panel);
      await expect(panel).toContainText('No passkeys registered yet');
      await expect(panel.getByText(/Passkey “.*” was removed/)).toBeVisible();
    });
  });
}
