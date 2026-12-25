import AxeBuilder from '@axe-core/playwright';
import { expect, type Locator, type Page } from '@playwright/test';
import type { TestRelay } from './relay.js';
import { WEB_NAMED_URL } from './slot.js';

/** The account panel of both web clients, for tests against the real relay. */

// Browsers refuse passkeys on a bare IP address.
export const ORIGIN = WEB_NAMED_URL;
export const EMAIL = 'owner@example.com';
const TOTP = new URL('../../../../services/relay/dist/crypto/totp.js', import.meta.url).href;

/** A device that makes and uses passkeys without asking. Returns what takes it away again. */
export const addPasskeyDevice = async (page: Page): Promise<() => Promise<void>> => {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  return async () => {
    await cdp.send('WebAuthn.removeVirtualAuthenticator', { authenticatorId });
  };
};

export const appCode = async (secret: string, stepsAhead = 0): Promise<string> => {
  const totp = (await import(TOTP)) as { computeTotpAtStep(secret: string, step: number): string };
  return totp.computeTotpAtStep(secret, Math.floor(Date.now() / 30_000) + stepsAhead);
};

export const expectNoViolations = async (page: Page, selector: string): Promise<void> => {
  const { violations } = await new AxeBuilder({ page })
    .include(selector)
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(violations.map((v) => [v.id, v.nodes[0]?.target])).toEqual([]);
};

export const secretIn = async (panel: Locator): Promise<string> =>
  ((await panel.locator('details code').textContent()) ?? '').replaceAll(' ', '');

export const openWorkspaceAccount = async (page: Page): Promise<Locator> => {
  await page.goto(`${ORIGIN}/?oauth=ok`);
  await page.getByRole('button', { name: /menu/i }).first().click();
  await page.getByRole('menuitem', { name: 'Account & devices' }).click();
  const account = page.getByRole('dialog', { name: 'Account & devices' });
  await expect(account).toContainText(EMAIL);
  return account;
};
export const openAlphaAccount = async (page: Page): Promise<Locator> => {
  await page.addInitScript(() => localStorage.setItem('df_alpha_live_account', '1'));
  const signedIn = page.waitForResponse('**/v1/auth/refresh');
  await page.goto(`${ORIGIN}/alpha/index.html`);
  await signedIn;
  await reopenAlphaAccount(page);
  return page.locator('#sheet');
};
export const reopenAlphaAccount = async (page: Page): Promise<void> => {
  await page.locator('#nav-menu-trigger').click();
  await page.locator('#nav-menu-panel [data-action="menu"]').click();
  await page.locator('#sheet [data-action="account"]').click();
  await expect(page.locator('#sheet')).toContainText(EMAIL);
};
/** The check by email, in the workspace dialog or in the Alpha sheet. */
export const passByEmail = async (panel: Locator, relay: TestRelay): Promise<void> => {
  await panel.getByRole('button', { name: 'Send code by email' }).click();
  const code = panel.getByLabel('Code from the email');
  await expect(code).toBeFocused();
  await code.fill(relay.lastCode());
  await code.press('Enter');
};
/** In the title of an open setup, for a first and for a new app. */
export const SETUP = /Set up your (new )?authenticator app/;
export const cancelled = (page: Page) =>
  page.waitForRequest((r) => r.method() === 'DELETE' && r.url().endsWith('/v1/auth/totp/enroll'));
