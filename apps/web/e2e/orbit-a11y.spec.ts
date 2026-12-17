import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

test('Orbit appearance, keyboard return and source fallback across breakpoints', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const headline =
    'Weekend rail work changes service on three lines. Check the revised schedule before leaving home.';
  await page.route('**/*', async (route) => {
    const request = new URL(route.request().url());
    if (request.pathname === '/alpha/news')
      return route.fulfill({
        json: [
          {
            topic: 'local',
            source: 'Fixture',
            beat: 'Transit',
            entries: [
              {
                title: headline,
                date: Date.now(),
                url: 'https://example.org/story',
                image: 'https://example.org/missing-photo',
              },
            ],
          },
        ],
      });
    if (request.hostname === '127.0.0.1') return route.continue();
    return route.abort();
  });
  await page.goto('/alpha/index.html');
  const root = page.locator('html');
  const lead = page.locator('.lead');
  const menu = page.locator('[data-action="menu"]');
  await expect(root).toHaveAttribute('data-appearance', 'mixed');
  await expect(lead.locator('h1')).toHaveText(headline);
  await expect(lead.locator('.art img')).toHaveCount(0);
  await expect(page.locator('#sphere .orb-media img')).toHaveCount(0);
  await expect(root).toHaveCSS('color-scheme', 'dark');
  await expect(lead).toHaveCSS('color-scheme', 'light');
  for (const width of [320, 390, 760, 761, 1024, 1099, 1100, 1280, 1536]) {
    await page.setViewportSize({ width, height: 840 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    );
  }
  const sphere = page.locator('#sphere');
  await sphere.focus();
  await page.keyboard.press('ArrowRight');
  const selected = await page.locator('.selected-topic').innerText();
  await page.keyboard.press('Enter');
  await expect(page.locator('.spread')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.selected-topic')).toHaveText(selected);
  for (const mode of ['light', 'dark', 'mixed']) {
    await menu.click();
    await page.locator('[data-action="appearance:' + mode + '"]').click();
    await expect(root).toHaveAttribute('data-appearance', mode);
    await expect(menu).toBeFocused();
    await expect(lead).toHaveCSS('color-scheme', mode === 'dark' ? 'dark' : 'light');
    await expect(root).toHaveCSS('color-scheme', mode === 'light' ? 'light' : 'dark');
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(
      results.violations
        .filter((rule) => ['serious', 'critical'].includes(rule.impact ?? ''))
        .map((v) => [v.id, v.nodes[0]?.target]),
    ).toEqual([]);
    await page.reload();
    await expect(root).toHaveAttribute('data-appearance', mode);
  }
  await page.evaluate(() => localStorage.setItem('df-alpha-appearance', 'unknown'));
  await page.reload();
  await expect(root).toHaveAttribute('data-appearance', 'mixed');
  await page.emulateMedia({ forcedColors: 'active' });
  await expect(page.locator('.headline-row.current')).toBeVisible();
});

test('explicit themes override storage and invalid choices fall back to system mode', async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/?view=sentinel');
  const root = page.locator('html');
  await expect(root).toHaveAttribute('data-df-theme', 'emberline-dark');
  await page.getByRole('radio', { name: 'Paper' }).check();
  await page.reload();
  await expect(root).toHaveAttribute('data-df-theme', 'paper-light');
  await page.goto('/?theme=carbon-dark');
  await expect(root).toHaveAttribute('data-df-theme', 'carbon-dark');
  await page.evaluate(() => localStorage.setItem('df-theme', 'unknown'));
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/?theme=invalid');
  await expect(root).toHaveAttribute('data-df-theme', 'emberline-light');
});

test('Full-width layout uses available horizontal space and maximizes Orbit on wide viewports', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.route('**/*', async (route) => {
    const request = new URL(route.request().url());
    if (request.pathname === '/alpha/news') return route.fulfill({ json: [] });
    if (request.hostname === '127.0.0.1') return route.continue();
    return route.abort();
  });
  await page.goto('/alpha/index.html');

  const wrapBox = await page.locator('main.wrap').boundingBox();
  const stage = page.locator('.sat-stage');
  const sphere = page.locator('#sphere');
  expect(wrapBox?.width ?? 0).toBeGreaterThanOrEqual(1520);
  expect((await stage.boundingBox())?.width ?? 0).toBeGreaterThanOrEqual(750);
  expect((await sphere.boundingBox())?.width ?? 0).toBeGreaterThanOrEqual(710);
  await expect(stage.getByRole('link')).toHaveCount(23);
  await page.keyboard.press('p');
  await expect(stage.getByRole('link')).toHaveCount(0);
  expect((await sphere.boundingBox())?.width ?? 0).toBeGreaterThanOrEqual(750);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1600);
});

test('Satellites can be edited from Tune and persist independently of interests', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/alpha/news') return route.fulfill({ json: [] });
    return url.hostname === '127.0.0.1' ? route.continue() : route.abort();
  });
  await page.goto('/alpha/index.html');
  const satellites = page.getByRole('navigation', { name: 'My satellites' });
  const venmo = satellites.getByRole('link', { name: /Venmo/ });
  await expect(venmo).toHaveAttribute('href', 'https://venmo.com/');
  await expect(venmo).toHaveAttribute('target', '_blank');
  await expect(venmo).toHaveAttribute('rel', 'noopener noreferrer');
  const interests = await page.locator('#sphere .orb').count();
  await page.keyboard.press('t');
  await page.getByRole('button', { name: 'My satellites' }).click();
  const dialog = page.getByRole('dialog', { name: 'My satellites' });
  await dialog.getByRole('button', { name: 'Remove Venmo' }).click();
  const chase = dialog.getByRole('button', { name: 'Chase', exact: true });
  await expect(chase).toHaveAttribute('aria-pressed', 'true');
  await chase.click();
  await expect(chase).toHaveAttribute('aria-pressed', 'false');
  await chase.click();
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(results.violations.map((v) => [v.id, v.nodes[0]?.target])).toEqual([]);
  await dialog.getByRole('button', { name: 'Save satellites' }).click();
  await page.reload();
  await expect(satellites.getByRole('link', { name: /Chase/ })).toBeVisible();
  await expect(venmo).toHaveCount(0);
  await expect(page.locator('#sphere .orb')).toHaveCount(interests);
});

test('Tune board Simple and Advanced modes use a wide categorized layout, preserve custom state, and pass WCAG 2.2 AA', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.route('**/*', async (route) => {
    const request = new URL(route.request().url());
    if (request.pathname === '/alpha/news') return route.fulfill({ json: [] });
    if (request.hostname === '127.0.0.1') return route.continue();
    return route.abort();
  });
  await page.goto('/alpha/index.html');

  const tuneTrigger = page.locator('[data-action="tune"]').first();
  await tuneTrigger.click();
  const dialog = page.locator('#sheet');
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveClass(/sheet-tune/);

  // Wide desktop panel with 2-column Simple category grid
  const dialogBox = await dialog.boundingBox();
  expect(dialogBox?.width ?? 0).toBeGreaterThanOrEqual(1200);

  // Defaults to Simple mode with 4 category cards and no raw dials
  const simpleBtn = dialog.locator('.tune-view-switch [data-action="tune-view:simple"]');
  const advancedBtn = dialog.locator('.tune-view-switch [data-action="tune-view:advanced"]');
  await expect(simpleBtn).toHaveAttribute('aria-pressed', 'true');
  await expect(advancedBtn).toHaveAttribute('aria-pressed', 'false');
  await expect(dialog.locator('.tune-preset-lead')).toContainText('Orient (default)');
  await expect(dialog.locator('.tune-cat')).toHaveCount(4);
  await expect(dialog.locator('#tune-halflife')).toHaveCount(0);
  await expect(dialog.locator('#tune-code-out')).toHaveCount(0);

  // Verify 2-column layout on desktop (first two category cards sit side-by-side)
  const readingBox = await dialog.locator('[data-category="reading"]').boundingBox();
  const rankingBox = await dialog.locator('[data-category="ranking"]').boundingBox();
  expect(readingBox && rankingBox && rankingBox.x > readingBox.x + 100).toBe(true);

  // Axe check in Simple mode
  const simpleAxe = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(
    simpleAxe.violations
      .filter((rule) => ['serious', 'critical'].includes(rule.impact ?? ''))
      .map((v) => [v.id, v.nodes[0]?.target]),
  ).toEqual([]);

  // Switching presets in Simple updates the category explanations
  await dialog.locator('[data-action="tune-preset:focus"]').click();
  await expect(dialog.locator('.tune-preset-lead')).toContainText('Focus');
  await expect(dialog.locator('[data-category="reading"]')).toContainText('Headlines only');

  // Switch to Advanced exposes all 6 tuning categories in 3 columns on wide desktop
  await advancedBtn.click();
  await expect(advancedBtn).toHaveAttribute('aria-pressed', 'true');
  await expect(dialog.locator('.tune-cat')).toHaveCount(6);
  const advReading = await dialog.locator('[data-category="reading"]').boundingBox();
  const advRanking = await dialog.locator('[data-category="ranking"]').boundingBox();
  const advProtection = await dialog.locator('[data-category="protection"]').boundingBox();
  expect(
    advReading &&
      advRanking &&
      advProtection &&
      advRanking.x > advReading.x + 100 &&
      advProtection.x > advRanking.x + 100,
  ).toBe(true);
  await expect(dialog.locator('#tune-halflife')).toBeVisible();
  await expect(dialog.locator('#tune-diversity')).toBeVisible();
  await expect(dialog.locator('#tune-code-out')).toBeVisible();

  // Axe check in Advanced mode
  const advancedAxe = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(
    advancedAxe.violations
      .filter((rule) => ['serious', 'critical'].includes(rule.impact ?? ''))
      .map((v) => [v.id, v.nodes[0]?.target]),
  ).toEqual([]);

  // Make a custom change in Advanced, then return to Simple without losing settings
  await dialog.locator('[data-action="tune-depth:deep"]').click();
  await simpleBtn.click();
  await expect(dialog.locator('.tune-preset-lead')).toContainText('Custom settings active');
  await expect(dialog.locator('[data-category="reading"]')).toContainText('10-minute deep read');

  // Responsive single-column collapse on narrow phone without horizontal overflow
  await page.setViewportSize({ width: 390, height: 840 });
  const phoneReading = await dialog.locator('[data-category="reading"]').boundingBox();
  const phoneRanking = await dialog.locator('[data-category="ranking"]').boundingBox();
  expect(phoneReading && phoneRanking && phoneRanking.y > phoneReading.y).toBe(true);
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);

  // Persists chosen view mode across reload and restores compact width for other dialogs
  await page.setViewportSize({ width: 1280, height: 900 });
  await advancedBtn.click();
  await page.reload();
  await page.locator('[data-action="tune"]').first().click();
  await expect(
    dialog.locator('.tune-view-switch [data-action="tune-view:advanced"]'),
  ).toHaveAttribute('aria-pressed', 'true');
  await expect(dialog.locator('[data-action="tune-depth:deep"]')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await dialog.locator('[data-action="close"]').first().click();
  await page.locator('[data-action="menu"]').click();
  await expect(dialog).not.toHaveClass(/sheet-tune/);
  const menuBox = await dialog.boundingBox();
  expect(menuBox?.width ?? 999).toBeLessThanOrEqual(620);
});

test('Onboarding Login and 5-step Simple/Advanced walkthrough applies choices and passes WCAG 2.2 AA', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.route('**/*', async (route) => {
    const request = new URL(route.request().url());
    // This scenario exercises offline onboarding even when a local relay is running.
    if (request.pathname.startsWith('/v1/')) return route.abort();
    if (request.pathname === '/alpha/news') return route.fulfill({ json: [] });
    if (request.hostname === '127.0.0.1') return route.continue();
    return route.abort();
  });
  await page.goto('/alpha/index.html');

  // Open Login / Onboarding from topbar
  await page.locator('[data-action="welcome"]').first().click();
  await expect(page.locator('#welcome-root')).toBeVisible();
  await expect(page.locator('#onb-panel h1')).toHaveText('Welcome to DayFlow');
  await expect(page.locator('#onb-orbit-preview .globe')).toBeVisible();

  const assertZeroA11y = async () => {
    const res = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(
      res.violations
        .filter((rule) => ['serious', 'critical'].includes(rule.impact ?? ''))
        .map((v) => [v.id, v.nodes[0]?.target]),
    ).toEqual([]);
  };

  // Step 1: Simple default + email validation + local-first sign-in
  await expect(page.locator('[data-action="onb-mode:simple"]')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await assertZeroA11y();
  await page.locator('#onb-email').fill('invalid-email');
  await page.locator('#onb-login-form button[type="submit"]').click();
  await expect(page.locator('#onb-email-err')).toContainText('valid email');

  // Switch to Advanced on Step 1, set custom display name, and sign in with email
  await page.locator('[data-action="onb-mode:advanced"]').click();
  await expect(page.locator('#onb-display-name')).toBeVisible();
  await page.locator('#onb-display-name').fill('Maya');
  await page.locator('#onb-email').fill('maya@example.com');
  await page.locator('#onb-login-form button[type="submit"]').click();

  // Step 2: Interests with live 3D Orbit preview
  await expect(page.locator('#onb-panel h1')).toHaveText('What matters to you?');
  await expect(page.locator('#onb-topic-search')).toBeVisible();
  await page.locator('[data-action="onb-bundle:morning"]').click();
  await expect(page.locator('.onb-count')).toContainText('5 topics selected');
  await expect(page.locator('#onb-orbit-preview .orb')).toHaveCount(5);
  await assertZeroA11y();
  await page.locator('[data-action="onb-next"]').click();

  // Step 3: Board mode — verify Advanced dials then switch to Simple preserving state
  await expect(page.locator('#onb-panel h1')).toHaveText('How should your board feel?');
  await expect(page.locator('#onb-halflife')).toBeVisible();
  await page.locator('[data-action="onb-preset:focus"]').click();
  await page.locator('[data-action="onb-mode:simple"]').click();
  await expect(page.locator('#onb-halflife')).toHaveCount(0);
  await expect(page.locator('[data-onb-cat="reading"]')).toContainText('Headlines only');
  await assertZeroA11y();
  await page.locator('[data-action="onb-next"]').click();

  // Step 4: Alerts & city
  await expect(page.locator('#onb-panel h1')).toHaveText('When should DayFlow speak up?');
  await page.locator('[data-action="onb-alert:emergencies"]').click();
  await page.locator('[data-action="onb-city:chicago"]').click();
  await assertZeroA11y();
  await page.locator('[data-action="onb-next"]').click();

  // Step 5: Ready review & launch
  await expect(page.locator('#onb-panel h1')).toHaveText('Your Orbit is ready');
  await expect(page.locator('#onb-panel')).toContainText('Maya');
  await expect(page.locator('#onb-panel')).toContainText('Chicago');
  await expect(page.locator('#onb-panel')).toContainText('Only emergencies');
  await assertZeroA11y();
  await page.locator('[data-action="onb-finish"]').click();

  // Lands back on live Orbit with all choices applied
  await expect(page.locator('#sphere')).toBeVisible();
  await expect(page.locator('#sphere .orb')).toHaveCount(5);
  await expect(page.locator('[data-action="welcome"]')).toContainText('Maya');
  await expect(page.locator('#context')).toContainText('Chicago');
});

test('Live relay auth flow, env-gated OAuth, DF-142 manifest, and Account & Devices panel pass WCAG 2.2 AA', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 1440, height: 900 });

  let savedPrefs: Record<string, unknown> | null = null;
  let approvedDeviceId = '';

  await page.route('**/*', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.pathname === '/alpha/news') return route.fulfill({ json: [] });
    if (url.pathname === '/v1/auth/providers') {
      return route.fulfill({
        json: {
          localGuestSupported: true,
          email: true,
          passkey: true,
          totpFallback: true,
          sms2faSupported: false,
          oauth: { google: true, apple: false, github: true },
        },
      });
    }
    if (url.pathname === '/v1/privacy/manifest') {
      return route.fulfill({
        json: {
          version: 1,
          localFirstGuarantee:
            'You can use DayFlow without an account. Without an account, nothing is sent to this server.',
          storedWhenSignedIn: [
            {
              category: 'Account identity',
              what: 'Your email address and passkeys.',
              why: 'So you can sign in safely.',
            },
          ],
          neverStored: ['Your personal signal history.', 'Passwords or SMS phone numbers.'],
        },
      });
    }
    if (url.pathname === '/v1/auth/email/start' && req.method() === 'POST') {
      return route.fulfill({
        status: 202,
        json: { challengeId: '01CHALLENGE000000000000001', expiresInSeconds: 600 },
      });
    }
    if (url.pathname === '/v1/auth/email/verify' && req.method() === 'POST') {
      return route.fulfill({
        json: {
          accessToken: 'fake-ed25519-jwt',
          expiresInSeconds: 900,
          account: {
            id: '01ACCT00000000000000000001',
            email: 'samira@example.com',
            emailVerified: true,
            displayName: 'Samira',
            e2eeEnabled: false,
            deletionRequestedAt: null,
            deletionScheduledFor: null,
            createdAt: '2026-12-16T00:00:00.000Z',
          },
          device: {
            id: '01DEV000000000000000000001',
            label: 'Chrome on Linux',
            platform: 'web',
            approvalStatus: 'approved',
            approvedAt: '2026-12-16T00:00:00.000Z',
            lastSeenAt: '2026-12-16T00:00:00.000Z',
            createdAt: '2026-12-16T00:00:00.000Z',
          },
          deviceStatus: 'approved',
          suggestPasskeyUpgrade: true,
        },
      });
    }
    if (url.pathname === '/v1/preferences' && req.method() === 'GET') {
      return route.fulfill({ json: { preferences: { onboardingDoneAt: null } } });
    }
    if (url.pathname === '/v1/preferences' && req.method() === 'PUT') {
      savedPrefs = req.postDataJSON() as Record<string, unknown>;
      return route.fulfill({ json: { preferences: savedPrefs } });
    }
    if (url.pathname === '/v1/account' && req.method() === 'PATCH') {
      return route.fulfill({ json: { account: { displayName: 'Samira' } } });
    }
    if (url.pathname === '/v1/account' && req.method() === 'GET') {
      return route.fulfill({
        json: {
          account: {
            id: '01ACCT00000000000000000001',
            email: 'samira@example.com',
            emailVerified: true,
            displayName: 'Samira',
            e2eeEnabled: false,
            deletionRequestedAt: null,
            deletionScheduledFor: null,
            createdAt: '2026-12-16T00:00:00.000Z',
          },
          identities: [],
          passkeys: [],
          totpEnabled: false,
          totpRecoveryCodesRemaining: 0,
        },
      });
    }
    if (url.pathname === '/v1/devices' && req.method() === 'GET') {
      return route.fulfill({
        json: {
          devices: [
            {
              id: '01DEV000000000000000000001',
              label: 'Chrome on Linux',
              platform: 'web',
              approvalStatus: 'approved',
              approvedAt: '2026-12-16T00:00:00.000Z',
              lastSeenAt: '2026-12-16T00:00:00.000Z',
              createdAt: '2026-12-16T00:00:00.000Z',
              isCurrent: true,
            },
            {
              id: '01DEV000000000000000000002',
              label: 'Safari on iOS',
              platform: 'ios',
              approvalStatus:
                approvedDeviceId === '01DEV000000000000000000002' ? 'approved' : 'pending',
              approvedAt: null,
              lastSeenAt: '2026-12-16T00:00:00.000Z',
              createdAt: '2026-12-16T00:00:00.000Z',
              isCurrent: false,
            },
          ],
        },
      });
    }
    if (url.pathname === '/v1/devices/approve' && req.method() === 'POST') {
      const body = req.postDataJSON() as { deviceId: string };
      approvedDeviceId = body.deviceId;
      return route.fulfill({ json: { device: { id: body.deviceId, approvalStatus: 'approved' } } });
    }
    if (url.pathname === '/v1/account/audit' && req.method() === 'GET') {
      return route.fulfill({
        json: {
          events: [
            {
              id: '01EV0000000000000000000001',
              deviceId: '01DEV000000000000000000001',
              eventType: 'login.email',
              metadata: {},
              createdAt: '2026-12-16T00:00:00.000Z',
            },
          ],
        },
      });
    }
    if (url.hostname === '127.0.0.1') return route.continue();
    return route.abort();
  });

  await page.goto('/alpha/index.html');
  await page.locator('[data-action="welcome"]').first().click();

  // Relay discovered: shows Relay connected + only Google & GitHub (Apple hidden!)
  await expect(page.locator('#onb-panel')).toContainText('Relay connected');
  await expect(page.locator('[data-action="onb-provider:google"]')).toBeVisible();
  await expect(page.locator('[data-action="onb-provider:github"]')).toBeVisible();
  await expect(page.locator('[data-action="onb-provider:apple"]')).toHaveCount(0);

  // DF-142 unauthenticated manifest dialog
  await page.locator('[data-action="onb-privacy-manifest"]').click();
  await expect(page.locator('#sheet')).toContainText('What DayFlow collects');
  await expect(page.locator('#sheet')).toContainText('Your personal signal history');
  await page.locator('#sheet [data-action="close"]').first().click();

  // Passwordless Email OTP flow
  await page.locator('#onb-email').fill('samira@example.com');
  await page.locator('#onb-login-form button[type="submit"]').click();
  await expect(page.locator('#onb-otp-code')).toBeVisible();
  await page.locator('#onb-otp-code').fill('482-910');
  await page.locator('#onb-otp-form button[type="submit"]').click();

  // Advances to Step 2 with passkey upgrade prompt
  await expect(page.locator('#onb-panel h1')).toHaveText('What matters to you?');
  await expect(page.locator('#onb-panel')).toContainText('Add passkey on this device');

  // Complete onboarding -> syncs preferences to relay
  await page.locator('[data-action="onb-next"]').click();
  await page.locator('[data-action="onb-next"]').click();
  await page.locator('[data-action="onb-next"]').click();
  await page.locator('[data-action="onb-finish"]').click();
  await expect(page.locator('#sphere')).toBeVisible();
  await expect.poll(() => savedPrefs).not.toBeNull();

  // Open Account & Devices from Menu and approve pending 2nd device (DF-141)
  await page.locator('[data-action="menu"]').click();
  await page.locator('[data-action="account"]').click();
  const dialog = page.locator('#sheet');
  await expect(dialog).toContainText('Account & devices');
  await expect(dialog).toContainText('samira@example.com');
  await expect(dialog).toContainText('Safari on iOS');

  const axeRes = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(
    axeRes.violations
      .filter((rule) => ['serious', 'critical'].includes(rule.impact ?? ''))
      .map((v) => [v.id, v.nodes[0]?.target]),
  ).toEqual([]);

  await dialog.locator('[data-approve-device="01DEV000000000000000000002"] input').fill('123-456');
  await dialog.locator('[data-approve-device="01DEV000000000000000000002"] button').click();
  await expect(dialog.locator('[data-approve-device="01DEV000000000000000000002"]')).toHaveCount(0);
});

test('Single-row header, matched white panel vertical stretch, no bottom weather panel, and customizable optional ticker pass WCAG 2.2 AA', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.route('**/*', async (route) => {
    const request = new URL(route.request().url());
    if (request.pathname === '/alpha/news') return route.fulfill({ json: [] });
    if (request.hostname === 'api.open-meteo.com') {
      const now = Math.floor(Date.now() / 1000);
      return route.fulfill({
        json: {
          timezone: 'America/New_York',
          current: {
            time: now,
            temperature_2m: 62,
            apparent_temperature: 60,
            weather_code: 1,
            wind_speed_10m: 7,
          },
          hourly: {
            time: Array.from({ length: 8 }, (_, i) => now + i * 3600),
            temperature_2m: [62, 64, 65, 63, 61, 58, 56, 54],
            precipitation_probability: [10, 15, 20, 10, 5, 5, 0, 0],
          },
          daily: {
            time: [now, now + 86400, now + 172800],
            temperature_2m_max: [66, 68, 63],
            temperature_2m_min: [50, 52, 48],
            precipitation_probability_max: [20, 10, 30],
            sunrise: [now - 14400],
            sunset: [now + 28800],
          },
        },
      });
    }
    if (request.hostname === '127.0.0.1') return route.continue();
    return route.abort();
  });

  await page.goto('/alpha/index.html');
  await expect(page.locator('#sphere')).toBeVisible();

  // 1. Single top row by default (no sub-header row, ticker hidden)
  const headerBox = await page.locator('header').boundingBox();
  const brandBox = await page.locator('.mast .brand').boundingBox();
  const contextBox = await page.locator('#context').boundingBox();
  const utilityBox = await page.locator('.mast .utility').boundingBox();
  expect(headerBox?.height ?? 999).toBeLessThanOrEqual(68);
  expect(brandBox && contextBox && utilityBox).toBeTruthy();
  if (brandBox && contextBox && utilityBox) {
    expect(Math.abs(brandBox.y - utilityBox.y)).toBeLessThanOrEqual(16);
    expect(Math.abs(contextBox.y - utilityBox.y)).toBeLessThanOrEqual(16);
  }
  await expect(page.locator('#ticker-slot')).toBeHidden();
  await expect(page.locator('body')).not.toHaveClass(/has-ticker/);

  // 2. No weather panel under the orbit even when live weather is loaded
  await expect(page.locator('#horizon')).toHaveCount(0);
  await expect(page.locator('.horizon')).toHaveCount(0);

  // 3. White content panel (.lead) matches vertical stretch height of black left rail (.interest-list)
  const listBox = await page.locator('.interest-list').boundingBox();
  const leadBox = await page.locator('.lead').boundingBox();
  expect(listBox && leadBox).toBeTruthy();
  if (listBox && leadBox) {
    expect(Math.abs(leadBox.height - listBox.height)).toBeLessThanOrEqual(2);
    expect(Math.abs(leadBox.y - listBox.y)).toBeLessThanOrEqual(2);
    expect(leadBox.height).toBeGreaterThanOrEqual(760);
  }

  // 4. Enable & customize optional slow-moving ticker via Tune
  await page.locator('[data-action="tune"]').first().click();
  const dialog = page.locator('#sheet');
  await expect(dialog.locator('[data-action="tune-ticker"]')).toHaveAttribute(
    'aria-pressed',
    'false',
  );
  await dialog.locator('[data-action="tune-ticker"]').click();
  await expect(dialog.locator('[data-action="tune-ticker"]')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await dialog.locator('[data-action="tune-ticker-speed:gentle"]').click();
  await expect(dialog.locator('[data-action="tune-ticker-speed:gentle"]')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await dialog.locator('[data-action="close"]').first().click();

  await expect(page.locator('body')).toHaveClass(/has-ticker/);
  await expect(page.locator('.ticker-bar')).toBeVisible();
  expect(
    await page.locator('.ticker-group:not(.ticker-clone) .ticker-item').count(),
  ).toBeGreaterThanOrEqual(4);

  // Side panels remain matched in height with ticker enabled
  const listWithTicker = await page.locator('.interest-list').boundingBox();
  const leadWithTicker = await page.locator('.lead').boundingBox();
  expect(listWithTicker && leadWithTicker).toBeTruthy();
  if (listWithTicker && leadWithTicker) {
    expect(Math.abs(leadWithTicker.height - listWithTicker.height)).toBeLessThanOrEqual(2);
  }

  // WCAG 2.2 AA check with ticker active across mixed, light, and dark modes
  for (const mode of ['mixed', 'light', 'dark']) {
    await page.locator('[data-action="menu"]').click();
    await page.locator(`[data-action="appearance:${mode}"]`).click();
    const axeRes = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(
      axeRes.violations
        .filter((rule) => ['serious', 'critical'].includes(rule.impact ?? ''))
        .map((v) => [v.id, v.nodes[0]?.target]),
    ).toEqual([]);
  }

  // Privacy Curtain structurally redacts ticker market values
  await page.keyboard.press('p');
  await expect(page.locator('.ticker-bar')).toContainText('••••');
  await expect(page.locator('.ticker-bar')).not.toContainText('$3,248.60');
  await page.keyboard.press('p');

  // Pause toggle + persistence across reload + Hide returns to single-row header
  await page.locator('[data-action="ticker-pause"]').click();
  await expect(page.locator('.ticker-bar')).toHaveClass(/is-paused/);
  await page.reload();
  await expect(page.locator('.ticker-bar')).toBeVisible();
  await page.locator('.ticker-controls [data-action="tune-ticker"]').click();
  await expect(page.locator('#ticker-slot')).toBeHidden();
  await expect(page.locator('body')).not.toHaveClass(/has-ticker/);
});

test('Global locale picker supports any city or ZIP/postal code with auto units, dynamic local news, persistence, and WCAG 2.2 AA', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 1440, height: 900 });

  const weatherRequests: string[] = [];
  const newsRequests: string[] = [];

  await page.route('**/*', async (route) => {
    const reqUrl = new URL(route.request().url());
    if (reqUrl.pathname === '/alpha/news') {
      newsRequests.push(reqUrl.search);
      const q = reqUrl.searchParams.get('q') || '';
      if (q.includes('Pittsburgh')) {
        return route.fulfill({
          json: [
            {
              topic: 'local',
              source: 'Pittsburgh Local News',
              beat: 'Local headlines · Pittsburgh, Pennsylvania',
              entries: [
                {
                  title: 'Pittsburgh transit authority announces new bus rapid transit stops',
                  url: 'https://example.org/pgh-transit',
                  date: Date.now(),
                },
              ],
            },
          ],
        });
      }
      if (q.includes('Bengaluru')) {
        return route.fulfill({
          json: [
            {
              topic: 'local',
              source: 'Bengaluru Local News',
              beat: 'Local headlines · Bengaluru, Karnataka',
              entries: [
                {
                  title: 'Namma Metro Yellow Line trial runs expand across Bengaluru',
                  url: 'https://example.org/blr-metro',
                  date: Date.now(),
                },
              ],
            },
          ],
        });
      }
      return route.fulfill({ json: [] });
    }
    if (reqUrl.hostname === 'geocoding-api.open-meteo.com') {
      const name = (reqUrl.searchParams.get('name') || '').toLowerCase();
      if (name === 'pittsburgh') {
        return route.fulfill({
          json: {
            results: [
              {
                id: 5206379,
                name: 'Pittsburgh',
                admin1: 'Pennsylvania',
                country: 'United States',
                country_code: 'US',
                latitude: 40.44062,
                longitude: -79.99589,
                timezone: 'America/New_York',
                postcodes: ['15213', '15201'],
              },
            ],
          },
        });
      }
      // Return empty for 560001 so we verify Zippopotam postal-code fallback too
      return route.fulfill({ json: {} });
    }
    if (reqUrl.hostname === 'api.zippopotam.us' && reqUrl.pathname === '/in/560001') {
      return route.fulfill({
        json: {
          'post code': '560001',
          country: 'India',
          'country abbreviation': 'IN',
          places: [
            {
              'place name': 'Bengaluru',
              state: 'Karnataka',
              latitude: '12.9716',
              longitude: '77.5946',
            },
          ],
        },
      });
    }
    if (reqUrl.hostname === 'api.open-meteo.com') {
      weatherRequests.push(reqUrl.search);
      const isMetric = reqUrl.searchParams.get('temperature_unit') === 'celsius';
      const now = Math.floor(Date.now() / 1000);
      return route.fulfill({
        json: {
          timezone: isMetric ? 'Asia/Kolkata' : 'America/New_York',
          current: {
            time: now,
            temperature_2m: isMetric ? 27 : 42,
            apparent_temperature: isMetric ? 28 : 38,
            weather_code: 1,
            wind_speed_10m: isMetric ? 12 : 8,
          },
          hourly: {
            time: Array.from({ length: 6 }, (_, i) => now + i * 3600),
            temperature_2m: isMetric ? [27, 28, 29, 27, 25, 24] : [42, 44, 45, 43, 40, 38],
            precipitation_probability: [10, 15, 20, 10, 5, 5],
          },
          daily: {
            time: [now, now + 86400, now + 172800],
            temperature_2m_max: isMetric ? [30, 31, 29] : [47, 50, 46],
            temperature_2m_min: isMetric ? [20, 21, 19] : [33, 35, 31],
            precipitation_probability_max: [20, 10, 30],
            sunrise: [now - 14400],
            sunset: [now + 28800],
          },
        },
      });
    }
    if (reqUrl.hostname === '127.0.0.1') return route.continue();
    return route.abort();
  });

  await page.goto('/alpha/index.html');
  await expect(page.locator('#context .context-city')).toContainText('New York City');
  await expect(page.locator('#sphere')).toHaveAttribute('data-globe-lat', '40.71');
  await expect(page.locator('#sphere')).toHaveAttribute('data-globe-lon', '-74.01');

  // 1. Open location picker, verify WCAG 2.2 AA, search Pittsburgh by name
  await page.locator('#context .context-city').click();
  const dialog = page.locator('#sheet');
  await expect(dialog).toBeVisible();
  await page.locator('#locale-search').fill('Pittsburgh');
  await page.locator('#locale-search-form button[type="submit"]').click();
  await expect(dialog.locator('.locale-result')).toHaveCount(1);
  await expect(dialog.locator('.locale-result')).toContainText('Pittsburgh');
  await expect(dialog.locator('.locale-result')).toContainText('Pennsylvania');

  const pickerAxe = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(
    pickerAxe.violations
      .filter((rule) => ['serious', 'critical'].includes(rule.impact ?? ''))
      .map((v) => [v.id, v.nodes[0]?.target]),
  ).toEqual([]);

  await dialog.locator('.locale-result').first().click();
  await expect(page.locator('#context .context-city')).toContainText('Pittsburgh');
  await expect(page.locator('#sphere')).toHaveAttribute('data-globe-lat', '40.44');
  await expect(page.locator('#sphere')).toHaveAttribute('data-globe-lon', '-80');
  await expect(page.locator('#context .context-weather')).toContainText('42°F');
  await expect(page.locator('.lead h1')).toContainText('Pittsburgh transit authority');
  expect(weatherRequests.at(-1)).toContain('temperature_unit=fahrenheit');
  expect(weatherRequests.at(-1)).toContain('latitude=40.44');
  expect(newsRequests.at(-1)).toContain('q=Pittsburgh');
  expect(newsRequests.at(-1)).toContain('cc=US');

  // 2. Search Indian postal code 560001 (Bengaluru) -> verifies postal fallback + auto °C metric
  await page.locator('#context .context-city').click();
  await page.locator('#locale-search').fill('560001');
  await page.locator('#locale-search-form button[type="submit"]').click();
  await expect(dialog.locator('.locale-result')).toContainText('Bengaluru');
  await expect(dialog.locator('.locale-result')).toContainText('Karnataka');
  await dialog.locator('.locale-result').first().click();

  await expect(page.locator('#context .context-city')).toContainText('Bengaluru');
  await expect(page.locator('#sphere')).toHaveAttribute('data-globe-lat', '12.97');
  await expect(page.locator('#sphere')).toHaveAttribute('data-globe-lon', '77.59');
  await expect(page.locator('#context .context-weather')).toContainText('27°C');
  await expect(page.locator('.lead h1')).toContainText('Namma Metro Yellow Line');
  expect(weatherRequests.at(-1)).toContain('temperature_unit=celsius');
  expect(weatherRequests.at(-1)).toContain('wind_speed_unit=kmh');
  expect(newsRequests.at(-1)).toContain('cc=IN');

  // 3. Persists across reload + Earth stays locked on Bengaluru while interest orbs scroll in 3D
  await page.reload();
  await expect(page.locator('#context .context-city')).toContainText('Bengaluru');
  await expect(page.locator('#sphere')).toHaveAttribute('data-globe-lat', '12.97');
  await expect(page.locator('#sphere')).toHaveAttribute('data-globe-lon', '77.59');
  const beforeTopic = await page.locator('.selected-topic').innerText();
  await page.locator('[data-action="turn:1"]').click();
  await expect(page.locator('.selected-topic')).not.toHaveText(beforeTopic);
  await expect(page.locator('#sphere')).toHaveAttribute('data-globe-lat', '12.97');
  await expect(page.locator('#sphere')).toHaveAttribute('data-globe-lon', '77.59');
  await page.locator('#context .context-city').click();
  await expect(dialog).toContainText('Recent locations');
  await expect(dialog.locator('[data-action^="recent-locale:"]')).toContainText([
    'Bengaluru',
    'Pittsburgh',
  ]);
  await dialog.locator('[data-action="close"]').first().click();
});

test('Scenario switcher (Personal, Work, School, ALL) filters orbits and services, persists active choice, supports dedicated editor and custom portals, and passes WCAG 2.2 AA', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.route('**/*', async (route) => {
    const request = new URL(route.request().url());
    if (request.pathname === '/alpha/news') return route.fulfill({ json: [] });
    if (request.hostname === '127.0.0.1') return route.continue();
    return route.abort();
  });

  await page.goto('/alpha/index.html');
  await expect(page.locator('#sphere')).toBeVisible();

  // 1. Centered in single-row desktop masthead (<= 68px height), defaulting to ALL
  const headerBox = await page.locator('header').boundingBox();
  const leftBox = await page.locator('.mast-left').boundingBox();
  const centerBox = await page.locator('#scenario-slot').boundingBox();
  const utilityBox = await page.locator('.mast .utility').boundingBox();
  expect(headerBox?.height ?? 999).toBeLessThanOrEqual(68);
  expect(leftBox && centerBox && utilityBox).toBeTruthy();
  if (leftBox && centerBox && utilityBox) {
    expect(centerBox.x).toBeGreaterThanOrEqual(leftBox.x + leftBox.width - 2);
    expect(utilityBox.x).toBeGreaterThanOrEqual(centerBox.x + centerBox.width - 2);
    expect(Math.abs(centerBox.y - utilityBox.y)).toBeLessThanOrEqual(16);
  }

  const btnPersonal = page.locator('[data-action="scenario:personal"]');
  const btnWork = page.locator('[data-action="scenario:work"]');
  const btnSchool = page.locator('[data-action="scenario:school"]');
  const btnAll = page.locator('[data-action="scenario:all"]');
  await expect(btnAll).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#sphere .orb')).toHaveCount(15);
  await expect(page.locator('satellite-links a')).toHaveCount(23);

  // 2. From ALL, clicking Work focuses on Work alone
  await btnWork.click();
  await expect(btnWork).toHaveAttribute('aria-pressed', 'true');
  await expect(btnSchool).toHaveAttribute('aria-pressed', 'false');
  await expect(btnAll).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('#sphere .orb')).toHaveCount(8);
  await expect(page.locator('satellite-links a')).toHaveCount(7);
  await expect(page.locator('satellite-links a[href="https://my.adp.com/"]')).toHaveCount(1);
  await expect(page.locator('satellite-links a[href="https://mail.google.com/"]')).toHaveCount(1);
  await expect(page.locator('satellite-links a[href="https://www.instructure.com/"]')).toHaveCount(
    0,
  );

  // 3. Clicking School while Work is active combines Work + School into one view
  await btnSchool.click();
  await expect(btnWork).toHaveAttribute('aria-pressed', 'true');
  await expect(btnSchool).toHaveAttribute('aria-pressed', 'true');
  await expect(btnPersonal).toHaveAttribute('aria-pressed', 'false');
  await expect(btnAll).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('#sphere .orb')).toHaveCount(10);
  await expect(page.locator('satellite-links a')).toHaveCount(12);
  await expect(page.locator('satellite-links a[href="https://my.adp.com/"]')).toHaveCount(1);
  await expect(page.locator('satellite-links a[href="https://www.instructure.com/"]')).toHaveCount(
    1,
  );
  await expect(page.locator('satellite-links a[href="https://scholar.google.com/"]')).toHaveCount(
    1,
  );

  // 4. Remembers multi-scenario combination (Work + School) across reload
  await page.reload();
  await expect(btnWork).toHaveAttribute('aria-pressed', 'true');
  await expect(btnSchool).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#sphere .orb')).toHaveCount(10);
  await expect(page.locator('satellite-links a')).toHaveCount(12);

  // 5. Clicking Work again turns it off, leaving School alone; adding Personal combines Personal + School
  await btnWork.click();
  await expect(btnWork).toHaveAttribute('aria-pressed', 'false');
  await expect(btnSchool).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#sphere .orb')).toHaveCount(6);
  await expect(page.locator('satellite-links a')).toHaveCount(5);
  await expect(page.locator('satellite-links a[href="https://my.adp.com/"]')).toHaveCount(0);

  await btnPersonal.click();
  await expect(btnPersonal).toHaveAttribute('aria-pressed', 'true');
  await expect(btnSchool).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#sphere .orb')).toHaveCount(11);
  await expect(page.locator('satellite-links a')).toHaveCount(16);
  await expect(page.locator('satellite-links a[href="https://venmo.com/"]')).toHaveCount(1);
  await expect(page.locator('satellite-links a[href="https://scholar.google.com/"]')).toHaveCount(
    1,
  );

  // Selecting the 3rd scenario (Work) snaps cleanly to ALL
  await btnWork.click();
  await expect(btnAll).toHaveAttribute('aria-pressed', 'true');
  await expect(btnPersonal).toHaveAttribute('aria-pressed', 'false');
  await expect(btnWork).toHaveAttribute('aria-pressed', 'false');
  await expect(btnSchool).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('#sphere .orb')).toHaveCount(15);
  await expect(page.locator('satellite-links a')).toHaveCount(23);

  // 6. Keyboard shortcuts 1-4 support single, combined, and ALL selection (plus toggling off last -> ALL)
  await page.keyboard.press('1');
  await expect(btnPersonal).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#sphere .orb')).toHaveCount(8);
  await expect(page.locator('satellite-links a')).toHaveCount(11);
  await page.keyboard.press('3');
  await expect(btnPersonal).toHaveAttribute('aria-pressed', 'true');
  await expect(btnSchool).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('4');
  await expect(btnAll).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#sphere .orb')).toHaveCount(15);
  await expect(page.locator('satellite-links a')).toHaveCount(23);
  await page.keyboard.press('2');
  await expect(btnWork).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('2');
  await expect(btnAll).toHaveAttribute('aria-pressed', 'true');

  // 7. Open Dedicated Scenarios editor, customize Work & School, add custom portal, and audit WCAG 2.2 AA
  await page.locator('[data-action="scenarios"]').click();
  const dialog = page.locator('#sheet');
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveClass(/sheet-scenarios/);

  // Switch to Work tab & toggle Gusto on
  await dialog.locator('[data-sc-tab="work"]').click();
  await dialog.locator('[data-sc-toggle-svc="work:gusto"]').click();
  await expect(dialog.locator('[data-sc-toggle-svc="work:gusto"]')).toHaveAttribute(
    'aria-pressed',
    'true',
  );

  // Switch to School tab & add a custom university portal URL
  await dialog.locator('[data-sc-tab="school"]').click();
  await dialog.locator('#sc-custom-form input[name="name"]').fill('Pitt Portal');
  await dialog.locator('#sc-custom-form input[name="url"]').fill('https://my.pitt.edu/');
  await dialog.locator('#sc-custom-form button[type="submit"]').click();
  await expect(dialog.locator('.sc-status')).toContainText('Added "Pitt Portal"');

  // Check ALL overview tab
  await dialog.locator('[data-sc-tab="all"]').click();
  await expect(dialog).toContainText('Combined orbits in ALL');
  await expect(dialog).toContainText('Pitt Portal');
  await expect(dialog).toContainText('Gusto');

  // Axe WCAG 2.2 AA check on Scenarios editor
  const editorAxe = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(
    editorAxe.violations
      .filter((rule) => ['serious', 'critical'].includes(rule.impact ?? ''))
      .map((v) => [v.id, v.nodes[0]?.target]),
  ).toEqual([]);

  // Save scenarios and verify new services appear in their scenario, in Work+School, and in ALL
  await dialog.locator('[data-sc-save]').click();
  await expect(dialog).toBeHidden();
  await expect(page.locator('satellite-links a[href="https://my.pitt.edu/"]')).toHaveCount(1);
  await expect(page.locator('satellite-links a[href="https://app.gusto.com/"]')).toHaveCount(1);

  await btnSchool.click();
  await expect(page.locator('satellite-links a[href="https://my.pitt.edu/"]')).toHaveCount(1);
  await expect(page.locator('satellite-links a[href="https://app.gusto.com/"]')).toHaveCount(0);

  await btnWork.click();
  await expect(btnSchool).toHaveAttribute('aria-pressed', 'true');
  await expect(btnWork).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('satellite-links a[href="https://my.pitt.edu/"]')).toHaveCount(1);
  await expect(page.locator('satellite-links a[href="https://app.gusto.com/"]')).toHaveCount(1);

  // 8. WCAG 2.2 AA check with two active scenario buttons across mixed, light, dark appearances
  for (const mode of ['mixed', 'light', 'dark']) {
    await page.locator('[data-action="menu"]').click();
    await page.locator(`[data-action="appearance:${mode}"]`).click();
    const axeRes = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(
      axeRes.violations
        .filter((rule) => ['serious', 'critical'].includes(rule.impact ?? ''))
        .map((v) => [v.id, v.nodes[0]?.target]),
    ).toEqual([]);
  }
});
