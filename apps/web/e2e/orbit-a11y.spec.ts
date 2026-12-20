import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';

/** Open the top-right dropdown (if needed) and activate one of its items. */
async function navTo(page: Page, action: string) {
  const trigger = page.locator('#nav-menu-trigger');
  if ((await trigger.getAttribute('aria-expanded')) !== 'true') await trigger.click();
  await page.locator(`#nav-menu-panel [data-action="${action}"]`).click();
}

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
  const menu = page.locator('#nav-menu-trigger');
  await expect(root).toHaveAttribute('data-appearance', 'dark');
  await expect(lead.locator('h1')).toHaveText(headline);
  await expect(lead.locator('.art img')).toHaveCount(0);
  await expect(page.locator('#sphere .orb-media img')).toHaveCount(0);
  await expect(root).toHaveCSS('color-scheme', 'dark');
  await expect(lead).toHaveCSS('color-scheme', 'dark');
  for (const width of [320, 390, 760, 761, 1024, 1099, 1100, 1280, 1536]) {
    await page.setViewportSize({ width, height: 840 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    );
  }
  const sphere = page.locator('#sphere');
  await sphere.focus();
  // Enter opens the focused story at its original source in a new tab — no in-app reader.
  await page
    .context()
    .route('https://example.org/**', (route) =>
      route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Source</title>' }),
    );
  const leadLink = lead.locator('a.explore');
  await expect(leadLink).toHaveAttribute('href', 'https://example.org/story');
  await expect(leadLink).toHaveAttribute('target', '_blank');
  await expect(leadLink).toHaveAttribute('rel', /noopener/);
  const selected = await page.locator('.selected-topic').innerText();
  const popupPromise = page.waitForEvent('popup');
  await page.keyboard.press('Enter');
  const popup = await popupPromise;
  await popup.waitForLoadState();
  expect(popup.url()).toBe('https://example.org/story');
  await popup.close();
  await expect(page.locator('.spread')).toHaveCount(0);
  await expect(page.locator('.selected-topic')).toHaveText(selected);
  await expect(sphere).toBeVisible();
  for (const mode of ['light', 'dark']) {
    await navTo(page, 'menu');
    await page.locator('[data-action="appearance:' + mode + '"]').click();
    await expect(root).toHaveAttribute('data-appearance', mode);
    await expect(menu).toBeFocused();
    await expect(lead).toHaveCSS('color-scheme', mode);
    await expect(root).toHaveCSS('color-scheme', mode);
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
  await expect(root).toHaveAttribute('data-appearance', 'dark');
  await page.emulateMedia({ forcedColors: 'active' });
  await expect(page.locator('.headline-row.current')).toBeVisible();
});

test('Unified Liquid Glass Top Bar: view capsules, utility tools, keyboard menu navigation, focus return, and WCAG 2.2 AA', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.route('**/*', async (route) => {
    const reqUrl = new URL(route.request().url());
    if (reqUrl.pathname === '/alpha/news') return route.fulfill({ json: [] });
    if (reqUrl.pathname.startsWith('/v1/')) return route.abort();
    if (reqUrl.hostname === '127.0.0.1') return route.continue();
    return route.abort();
  });
  await page.goto('/alpha/index.html');

  const viewCapsules = page.locator('.view-capsules .view-pill');
  const utilityIcons = page.locator('.utility-icons button');
  const trigger = page.locator('#nav-menu-trigger');
  const panel = page.locator('#nav-menu-panel');
  const assertAxe = async () => {
    const res = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(
      res.violations
        .filter((rule) => ['serious', 'critical'].includes(rule.impact ?? ''))
        .map((v) => [v.id, v.nodes[0]?.target]),
    ).toEqual([]);
  };

  // 1. Unified single-row Top Glass Bar with View capsules and consolidated Account Menu
  await expect(viewCapsules).toHaveCount(4);
  await expect(viewCapsules.first()).toHaveAttribute('aria-current', 'page');
  await expect(utilityIcons).toHaveCount(0);
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');
  await expect(panel).toBeHidden();
  expect((await page.locator('header').boundingBox())?.height ?? 999).toBeLessThanOrEqual(68);
  await expect(page.locator('#top')).not.toContainText('Choose interests');

  // 2. Opens with grouped items (including moved quick tools + Kiosk mode)
  await trigger.click();
  await expect(trigger).toHaveAttribute('aria-expanded', 'true');
  await expect(panel).toBeVisible();
  await expect(panel.locator('.nav-menu-item')).toHaveText([
    'Interests',
    'Saved',
    'Search',
    'Glance assistant',
    'Privacy curtain: Off',
    'Kiosk mode',
    'Tune board',
    'Set up your board',
    'More settings',
    'Sign in',
  ]);
  await expect(panel).toContainText('Guest');
  for (const mode of ['light', 'dark']) {
    await page.evaluate((m) => window.orbitAppearance.select(m), mode);
    await assertAxe();
  }
  await page.evaluate(() => window.orbitAppearance.select('dark'));

  // 3. Click outside closes it
  await page.locator('.lead').click({ position: { x: 10, y: 10 } });
  await expect(panel).toBeHidden();

  // 4. Keyboard: arrows move within the menu (and never rotate the globe), Escape restores focus
  const topicBefore = await page.locator('.selected-topic').innerText();
  await trigger.focus();
  await page.keyboard.press('ArrowDown');
  await expect(panel).toBeVisible();
  await expect(panel.locator('.nav-menu-item').first()).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(panel.locator('.nav-menu-item').last()).toBeFocused();
  await page.keyboard.press('Home');
  await expect(panel.locator('.nav-menu-item').first()).toBeFocused();
  await page.keyboard.press('End');
  await expect(panel.locator('.nav-menu-item').last()).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(panel.locator('.nav-menu-item').first()).toBeFocused();
  await expect(page.locator('.selected-topic')).toHaveText(topicBefore);
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await expect(trigger).toBeFocused();

  // 5. Interests opens the catalog; leaving it returns focus to the trigger
  await navTo(page, 'choose');
  await expect(panel).toBeHidden();
  await expect(page.locator('#interests')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('#interests')).toHaveCount(0);
  await expect(trigger).toBeFocused();

  // 6. Tune board opens its sheet; closing returns focus to the visible trigger
  await navTo(page, 'tune');
  const sheet = page.locator('#sheet');
  await expect(sheet).toHaveClass(/sheet-tune/);
  await sheet.locator('[data-action="close"]').first().click();
  await expect(sheet).not.toBeVisible();
  await expect(trigger).toBeFocused();

  // 7. "T" shortcut still opens Tune with focus returning to the trigger
  await page.locator('.lead').click({ position: { x: 10, y: 10 } });
  await page.keyboard.press('t');
  await expect(sheet).toHaveClass(/sheet-tune/);
  await page.keyboard.press('Escape');
  await expect(sheet).not.toBeVisible();

  // 8. Phone width: trigger collapses to icon + chevron with no horizontal overflow
  await page.setViewportSize({ width: 390, height: 840 });
  await expect(trigger).toBeVisible();
  await expect(trigger.locator('.nav-menu-label')).toBeHidden();
  await expect(trigger).toHaveAccessibleName('Menu');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await trigger.click();
  const panelBox = await panel.boundingBox();
  expect((panelBox?.x ?? -1) >= 0 && (panelBox?.x ?? 0) + (panelBox?.width ?? 0) <= 390).toBe(true);
});

test('explicit themes override storage and invalid choices fall back to system mode', async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/sentinel');
  const root = page.locator('html');
  await expect(root).toHaveAttribute('data-df-theme', 'emberline-dark');
  await page.getByRole('radio', { name: 'Paper' }).check();
  await page.reload();
  await expect(root).toHaveAttribute('data-df-theme', 'paper-light');
  await page.goto('/sentinel?theme=carbon-dark');
  await expect(root).toHaveAttribute('data-df-theme', 'carbon-dark');
  await page.evaluate(() => localStorage.setItem('df-theme', 'unknown'));
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/sentinel?theme=invalid');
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

  // Landing Overview spans full viewport width with 3-column Bento Control Deck
  const wrapBox = await page.locator('main.wrap').boundingBox();
  expect(wrapBox?.width ?? 0).toBeGreaterThanOrEqual(1520);
  await expect(page.locator('.bento-deck')).toBeVisible();
  await expect(page.locator('#bento-kpis')).toBeVisible();
  await expect(page.locator('#bento-weather')).toBeVisible();
  await expect(page.locator('#bento-feed')).toBeVisible();

  // Expanding to Fullscreen Spatial Orbit maximizes the 3D Orbit stage
  await page.locator('.bento-orbit-hero [data-action="view:Orbit"]').click();
  const stage = page.locator('.sat-stage');
  const sphere = page.locator('#sphere');
  await expect(page.locator('.composition--fullscreen')).toBeVisible();
  expect((await stage.boundingBox())?.width ?? 0).toBeGreaterThanOrEqual(750);
  expect((await sphere.boundingBox())?.width ?? 0).toBeGreaterThanOrEqual(710);
  await expect(stage.getByRole('link')).toHaveCount(23);
  await page.keyboard.press('p');
  await expect(stage.getByRole('link')).toHaveCount(0);
  expect((await sphere.boundingBox())?.width ?? 0).toBeGreaterThanOrEqual(750);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1600);
});

test('Stories open at their original source in a new tab; source-less samples fall back to details', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 1440, height: 900 });
  const now = Date.now();
  await page.route('**/*', async (route) => {
    const reqUrl = new URL(route.request().url());
    if (reqUrl.pathname === '/alpha/news') {
      return route.fulfill({
        json: [
          {
            topic: 'local',
            source: 'Fixture Local',
            beat: 'Transit',
            entries: [
              { title: 'Lead transit story', url: 'https://example.org/lead', date: now },
              {
                title: 'Second local story',
                url: 'https://example.org/second',
                date: now - 60_000,
              },
              { title: 'Third local story', url: 'https://example.org/third', date: now - 120_000 },
            ],
          },
        ],
      });
    }
    if (reqUrl.pathname === '/v1/assistant/status') {
      return route.fulfill({ json: { enabled: false, provider: 'none', model: null } });
    }
    if (reqUrl.hostname === '127.0.0.1') return route.continue();
    return route.abort();
  });
  await page
    .context()
    .route('https://example.org/**', (route) =>
      route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Source</title>' }),
    );
  await page.goto('/alpha/index.html');

  const lead = page.locator('.lead');
  const sheet = page.locator('#sheet');
  await expect(lead.locator('h1')).toHaveText('Lead transit story');

  // 1. Primary action is a real new-tab link to the source — never an in-app reader
  const primary = lead.locator('a.explore');
  await expect(primary).toContainText('Read at');
  await expect(primary).toHaveAttribute('href', 'https://example.org/lead');
  await expect(primary).toHaveAttribute('target', '_blank');
  await expect(primary).toHaveAttribute('rel', 'noopener noreferrer');
  await expect(lead.locator('button[data-action="explore"]')).toHaveCount(0);

  // 2. Related headlines are links too; clicking opens the source and no details sheet appears
  const related = lead.locator('.related a.desk-headline');
  await expect(related.first()).toBeVisible();
  await expect(related.first()).toHaveAttribute('target', '_blank');
  await expect(related.first()).toHaveAttribute('href', /^https:\/\/example\.org\//);
  const relatedHref = await related.first().getAttribute('href');
  const popupPromise = page.waitForEvent('popup');
  await related.first().click();
  const popup = await popupPromise;
  await popup.waitForLoadState();
  expect(popup.url()).toBe(relatedHref);
  await popup.close();
  await expect(sheet).not.toBeVisible();
  await expect(page.locator('.spread')).toHaveCount(0);

  // Links pass WCAG 2.2 AA (name includes visible text + "opens in a new tab")
  const axeRes = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(
    axeRes.violations
      .filter((rule) => ['serious', 'critical'].includes(rule.impact ?? ''))
      .map((v) => [v.id, v.nodes[0]?.target]),
  ).toEqual([]);

  // 3. Glance "open this story" goes straight to the source and leaves a clickable chip
  await page.locator('.glance-trigger').click();
  const input = page.locator('.glance-input');
  const glancePopup = page.waitForEvent('popup');
  await input.fill('open this story');
  await input.press('Enter');
  const gp = await glancePopup;
  await gp.waitForLoadState();
  expect(gp.url()).toBe('https://example.org/lead');
  await gp.close();
  await expect(
    page.locator('.glance-messages a.glance-action-pill[href="https://example.org/lead"]'),
  ).toBeVisible();
  await page.keyboard.press('Escape');

  // 4. A sample with no source keeps a compact details sheet (there is nowhere else to go)
  await page.locator('.headline-row', { hasText: 'Live music' }).click();
  await expect(page.locator('.selected-topic')).toContainText('Live music');
  await expect(lead.locator('a.explore')).toHaveCount(0);
  await expect(lead.locator('button.explore')).toContainText('Details');
  await page.locator('#sphere').focus();
  await page.keyboard.press('Enter');
  await expect(sheet).toBeVisible();
  await expect(sheet).toContainText('Why this appeared');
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

  await navTo(page, 'tune');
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
  await navTo(page, 'tune');
  await expect(
    dialog.locator('.tune-view-switch [data-action="tune-view:advanced"]'),
  ).toHaveAttribute('aria-pressed', 'true');
  await expect(dialog.locator('[data-action="tune-depth:deep"]')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await dialog.locator('[data-action="close"]').first().click();
  await navTo(page, 'menu');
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
  await navTo(page, 'welcome');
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
  await expect(page.locator('#nav-menu-trigger')).toContainText('Maya');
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
  await navTo(page, 'welcome');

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
  await navTo(page, 'menu');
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

  // 2. Bento Weather card renders live reading & spline chart on Overview; Fullscreen Orbit matches side rails
  await expect(page.locator('#horizon')).toHaveCount(0);
  await expect(page.locator('.horizon')).toHaveCount(0);
  await expect(page.locator('#bento-weather')).toContainText('62°F');

  await page.locator('.view-capsules [data-action="view:Orbit"]').click();
  await expect(page.locator('.composition--fullscreen')).toBeVisible();
  const listBox = await page.locator('.interest-list').boundingBox();
  const leadBox = await page.locator('.lead').boundingBox();
  expect(listBox && leadBox).toBeTruthy();
  if (listBox && leadBox) {
    expect(Math.abs(leadBox.height - listBox.height)).toBeLessThanOrEqual(2);
    expect(Math.abs(leadBox.y - listBox.y)).toBeLessThanOrEqual(2);
    expect(leadBox.height).toBeGreaterThanOrEqual(740);
  }

  // 4. Enable & customize optional slow-moving ticker via Tune
  await navTo(page, 'tune');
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

  // WCAG 2.2 AA check with ticker active across light and dark Liquid Glass modes
  for (const mode of ['light', 'dark']) {
    await navTo(page, 'menu');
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

  // 8. WCAG 2.2 AA check with two active scenario buttons across light and dark appearances
  for (const mode of ['light', 'dark']) {
    await navTo(page, 'menu');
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

test('Glance assistant lives in upper-right of Orbit, tracks usage patterns, executes commands, and passes WCAG 2.2 AA', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.route('**/*', async (route) => {
    const reqUrl = new URL(route.request().url());
    if (reqUrl.pathname === '/alpha/news') return route.fulfill({ json: [] });
    if (reqUrl.pathname === '/v1/assistant/status') {
      return route.fulfill({ json: { enabled: false, provider: 'none', model: null } });
    }
    if (reqUrl.hostname === '127.0.0.1') return route.continue();
    return route.abort();
  });
  await page.goto('/alpha/index.html');

  const instrument = page.locator('.instrument');
  const trigger = page.locator('.glance-trigger');
  const bubble = page.locator('#glance-bubble');

  await expect(trigger).toBeVisible();
  await expect(bubble).toBeHidden();

  // Positioned in the upper-right quadrant of the center orbital panel
  const instBox = await instrument.boundingBox();
  const trigBox = await trigger.boundingBox();
  expect(instBox && trigBox).toBeTruthy();
  if (instBox && trigBox) {
    expect(trigBox.x).toBeGreaterThan(instBox.x + instBox.width * 0.65);
    expect(trigBox.y).toBeLessThan(instBox.y + 40);
  }

  // Click opens the chat bubble with greeting
  await trigger.click();
  await expect(bubble).toBeVisible();
  await expect(trigger).toHaveAttribute('aria-expanded', 'true');
  await expect(bubble.locator('.glance-messages')).toContainText('Glance');

  // Execute a command via text input (switch to Work scenario)
  const input = bubble.locator('.glance-input');
  await input.fill('Switch to work');
  await bubble.locator('.glance-send').click();
  await expect(bubble.locator('.glance-messages')).toContainText('Work');
  await expect(page.locator('[data-action="scenario:work"]')).toHaveAttribute(
    'aria-pressed',
    'true',
  );

  // Ask for usage patterns
  await input.fill('What are my patterns?');
  await input.press('Enter');
  await expect(bubble.locator('.glance-messages')).toContainText('session');

  // Open Memory & Patterns panel and verify controls
  await bubble.locator('[data-glance="memory-toggle"]').click();
  await expect(bubble.locator('.glance-memory')).toBeVisible();
  await expect(bubble.locator('.glance-rhythm')).toBeVisible();
  const trackBtn = bubble.locator('[data-glance="pref-tracking"]');
  await expect(trackBtn).toHaveAttribute('aria-pressed', 'true');
  await trackBtn.click();
  await expect(trackBtn).toHaveAttribute('aria-pressed', 'false');
  await trackBtn.click();

  // Return to chat and check WCAG 2.2 AA across light and dark with Glance open
  await bubble.locator('[data-glance="memory-toggle"]').click();
  for (const mode of ['light', 'dark']) {
    await page.evaluate((m) => window.orbitAppearance.select(m), mode);
    const axeRes = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(
      axeRes.violations
        .filter((rule) => ['serious', 'critical'].includes(rule.impact ?? ''))
        .map((v) => [v.id, v.nodes[0]?.target]),
    ).toEqual([]);
  }

  // No horizontal overflow at narrow 320px viewport with Glance open
  await page.setViewportSize({ width: 320, height: 840 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);

  // Escape closes the bubble and restores focus to trigger
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.keyboard.press('Escape');
  await expect(bubble).toBeHidden();
  await expect(trigger).toBeFocused();

  // 'G' shortcut toggles Glance back open
  await page.keyboard.press('g');
  await expect(bubble).toBeVisible();
});

test('Glance power features: slash palette, notes, persistent timers, routines, NL watch creation, docking, persona, and WCAG 2.2 AA', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 1440, height: 900 });
  // Pin a daytime clock so the default 22:00–07:00 quiet hours never mute or dim Glance mid-test.
  await page.clock.install({ time: new Date('2026-12-18T15:00:00Z') });
  await page.route('**/*', async (route) => {
    const reqUrl = new URL(route.request().url());
    if (reqUrl.pathname === '/alpha/news') return route.fulfill({ json: [] });
    if (reqUrl.pathname === '/v1/assistant/status') {
      return route.fulfill({
        json: {
          enabled: false,
          provider: 'none',
          model: null,
          streaming: false,
          tts: { enabled: false, provider: 'none' },
        },
      });
    }
    if (reqUrl.hostname === '127.0.0.1') return route.continue();
    return route.abort();
  });
  await page.goto('/alpha/index.html');

  const trigger = page.locator('.glance-trigger');
  const bubble = page.locator('#glance-bubble');
  const input = bubble.locator('.glance-input');
  const messages = bubble.locator('.glance-messages');
  const assertAxe = async () => {
    const res = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(
      res.violations
        .filter((rule) => ['serious', 'critical'].includes(rule.impact ?? ''))
        .map((v) => [v.id, v.nodes[0]?.target]),
    ).toEqual([]);
  };

  await trigger.click();
  await expect(bubble).toBeVisible();

  // 1. Slash command palette: filter, keyboard-select, and execute
  await input.fill('/wo');
  const menu = bubble.locator('.glance-cmd-menu');
  await expect(menu).toBeVisible();
  await expect(menu.locator('.glance-cmd-item')).toHaveCount(1);
  await expect(menu.locator('.glance-cmd-item').first()).toContainText('/work');
  await input.press('Enter');
  await expect(menu).toBeHidden();
  await expect(page.locator('[data-action="scenario:work"]')).toHaveAttribute(
    'aria-pressed',
    'true',
  );

  // 2. Voice-style note capture persists into the Notes panel
  await input.fill('remember to call Alex at 3');
  await input.press('Enter');
  await expect(messages).toContainText('call Alex at 3');

  // 3. Persistent timer shows a live countdown chip on the avatar
  await input.fill('/timer 10m tea');
  await input.press('Enter');
  await expect(messages).toContainText('Timer set');
  const timerPill = page.locator('.glance-timer-pill');
  await expect(timerPill).toBeVisible();
  await expect(timerPill).toHaveText(/^\d{2}:\d{2}$/);

  // 4. Natural-language watch creation adds a live orbit
  const orbsBefore = await page.locator('#sphere .orb').count();
  await input.fill('watch for Tokyo flight deals daily');
  await input.press('Enter');
  await expect(messages).toContainText('Tokyo flight deals');
  await expect(page.locator('#sphere .orb')).toHaveCount(orbsBefore + 1);
  const savedWatch = await page.evaluate(() => {
    const raw = Object.entries(localStorage).find(([k]) => k.includes('df-alpha-v1'));
    const board = raw ? JSON.parse(raw[1]) : null;
    return board?.w?.find((w: { name: string }) => w.name === 'Tokyo flight deals') ?? null;
  });
  expect(savedWatch).toMatchObject({ name: 'Tokyo flight deals', mode: 'Daily brief' });

  // 5. Tools panel lists timers, routines and notes; passes axe
  await bubble.locator('[data-glance="tools-toggle"]').click();
  const tools = bubble.locator('.glance-tools');
  await expect(tools).toBeVisible();
  await expect(tools).toContainText('tea');
  await expect(tools).toContainText('Start my workday');
  await expect(tools).toContainText('call Alex at 3');
  await assertAxe();

  // Toggle note done, then run a routine from the panel
  await tools.locator('[data-glance="toggle-note"]').first().click();
  await expect(tools.locator('[data-glance="toggle-note"]').first()).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await tools.locator('[data-glance="run-routine"][data-id="Wind down"]').click();
  await expect(page.locator('html')).toHaveAttribute('data-appearance', 'dark');
  await expect(page.locator('[data-action="scenario:personal"]')).toHaveAttribute(
    'aria-pressed',
    'true',
  );

  // 6. Memory & settings: persona, larger text, quiet hours inputs; passes axe
  await bubble.locator('[data-glance="memory-toggle"]').click();
  const mem = bubble.locator('.glance-memory');
  await expect(mem).toBeVisible();
  await mem.locator('[data-glance="persona"][data-val="crisp"]').click();
  await expect(mem.locator('[data-glance="persona"][data-val="crisp"]')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await mem.locator('[data-glance="pref-largetext"]').click();
  await expect(page.locator('.glance-anchor')).toHaveAttribute('data-text-size', 'large');
  await expect(mem.locator('#glance-q-start')).toHaveValue('22:00');
  await assertAxe();

  // 7. Expand to fill the center Orbit panel — never covering the right reading panel
  const anchor = page.locator('.glance-anchor');
  const expandBtn = bubble.locator('[data-glance="dock-toggle"]');
  await expect(expandBtn).toHaveAttribute('aria-label', 'Expand to center panel');
  await expandBtn.click();
  await expect(anchor).toHaveAttribute('data-expanded', 'true');
  await expect(expandBtn).toHaveAttribute('aria-label', 'Collapse to chat bubble');
  await expect(trigger).toBeHidden();
  const instBox = await page.locator('.instrument').boundingBox();
  const expandedBox = await bubble.boundingBox();
  const leadBox = await page.locator('.lead').boundingBox();
  expect(instBox && expandedBox && leadBox).toBeTruthy();
  if (instBox && expandedBox && leadBox) {
    expect(Math.abs(expandedBox.x - instBox.x)).toBeLessThanOrEqual(2);
    expect(Math.abs(expandedBox.width - instBox.width)).toBeLessThanOrEqual(2);
    expect(expandedBox.height).toBeGreaterThanOrEqual(600);
    expect(expandedBox.x + expandedBox.width).toBeLessThanOrEqual(leadBox.x + 1);
  }
  await assertAxe();
  // Stacked phone layout: expanded panel gets real height and never overflows horizontally
  await page.setViewportSize({ width: 390, height: 840 });
  const phoneBox = await bubble.boundingBox();
  expect(phoneBox?.height ?? 0).toBeGreaterThanOrEqual(480);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.setViewportSize({ width: 1440, height: 900 });
  // Closing restores the avatar launcher with focus; reopening keeps the expanded layout
  await page.keyboard.press('Escape');
  await expect(trigger).toBeVisible();
  await expect(trigger).toBeFocused();
  await trigger.click();
  await expect(anchor).toHaveAttribute('data-expanded', 'true');
  await expandBtn.click();
  await expect(anchor).toHaveAttribute('data-expanded', 'false');
  await expect(trigger).toBeVisible();
  // Collapsed bubble is the larger floating size
  const bubbleBox = await bubble.boundingBox();
  expect(bubbleBox?.width ?? 0).toBeGreaterThanOrEqual(430);

  // 8. Reload: timers, notes, routines and prefs all persist
  await page.reload();
  await expect(page.locator('.glance-timer-pill')).toBeVisible();
  await page.locator('.glance-trigger').click();
  await expect(page.locator('.glance-anchor')).toHaveAttribute('data-text-size', 'large');
  await page.locator('[data-glance="tools-toggle"]').click();
  await expect(page.locator('.glance-tools')).toContainText('tea');
  await expect(page.locator('.glance-tools')).toContainText('call Alex at 3');

  // 9. Cancel the timer from the panel; countdown chip disappears
  await page.locator('[data-glance="cancel-timer"]').first().click();
  await expect(page.locator('.glance-timer-pill')).toBeHidden();

  // 10. Timer fires after the clock advances, even after reload
  await page.locator('[data-glance="tools-toggle"]').click();
  await page.locator('.glance-input').fill('/timer 2m stretch');
  await page.locator('.glance-input').press('Enter');
  await page.clock.runFor(2 * 60_000 + 1500);
  await expect(page.locator('.glance-messages')).toContainText("Time's up: stretch");
  await expect(page.locator('.glance-timer-pill')).toBeHidden();
});

test('Split Glass Auth Showcase (#login / #request-account) and Bento Watches/Saved views pass WCAG 2.2 AA', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.route('**/*', async (route) => {
    const reqUrl = new URL(route.request().url());
    if (reqUrl.pathname === '/alpha/news') return route.fulfill({ json: [] });
    if (reqUrl.pathname.startsWith('/v1/')) return route.abort();
    if (reqUrl.hostname === '127.0.0.1') return route.continue();
    return route.abort();
  });

  const assertAxe = async () => {
    const res = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(
      res.violations
        .filter((rule) => ['serious', 'critical'].includes(rule.impact ?? ''))
        .map((v) => [v.id, v.nodes[0]?.target]),
    ).toEqual([]);
  };

  // 1. Split Glass Auth Showcase (#login) with Sign Up / Sign In segmented toggle + hero logo showcase
  await page.goto('/alpha/index.html#login');
  await expect(page.locator('.glass-auth-card h1')).toHaveText('Welcome back!');
  await expect(page.locator('.auth-mode-capsule .auth-mode-pill')).toHaveText([
    'Sign Up',
    'Sign In',
  ]);
  await expect(page.locator('.showcase-wordmark')).toBeVisible();
  await expect(page.locator('.showcase-logo-hero .showcase-logo-img')).toBeVisible();
  await assertAxe();

  // Toggle to Sign Up (#request-account)
  await page.locator('.auth-mode-capsule a[href="#request-account"]').click();
  await expect(page.locator('.glass-auth-card h1')).toHaveText('Create workspace');
  await expect(page.locator('#onb-first-name')).toBeVisible();
  await assertAxe();

  // Explore as Guest -> lands on 3-Column Bento Control Deck Overview
  await page.locator('.guest-pill').click();
  await expect(page.locator('.bento-deck')).toBeVisible();
  await expect(page.locator('#bento-kpis')).toBeVisible();
  await assertAxe();

  // Interactive Weather 6H/24H toggle + tick scrubbing
  await page.locator('#bento-weather [data-action="weather-horizon:24h"]').click();
  await expect(page.locator('#bento-weather [data-action="weather-horizon:24h"]')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  const thirdTick = page.locator('#bento-weather .weather-tick').nth(2);
  await thirdTick.click();
  await expect(thirdTick).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#weather-scrub-pill')).toContainText('+8h');

  // Interactive Market Pulse 24H/7D toggle
  await page.locator('#bento-markets [data-action="market-range:7d"]').click();
  await expect(page.locator('#bento-markets [data-action="market-range:7d"]')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page.locator('#bento-markets')).toContainText('+5.82%');
  await assertAxe();

  // Fullscreen Orbit omits the old floating HUD callout, keeps a single All interests pill,
  // advances focus via Next, and passes axe
  await page.locator('.view-capsules [data-action="view:Orbit"]').click();
  await expect(page.locator('#orbit-hud-callout')).toHaveCount(0);
  await expect(page.locator('.bento-orbit-fullscreen [data-action="index"]')).toHaveCount(1);
  const initialFocus = await page.locator('.composition--fullscreen .lead').innerText();
  await page.locator('.bento-orbit-fullscreen [data-action="turn:1"]').click();
  await expect(page.locator('.composition--fullscreen .lead')).not.toHaveText(initialFocus);
  await assertAxe();

  // Switch to Watches and Saved Bento views from Top Glass Bar capsules
  await page.locator('.view-capsules [data-action="view:Watches"]').click();
  await expect(page.locator('.bento-subview h1')).toHaveText('Watches & alert rules');
  await assertAxe();

  await page.locator('.view-capsules [data-action="view:Saved"]').click();
  await expect(page.locator('.bento-subview h1')).toHaveText('Saved bookmarks');
  await assertAxe();
});

test('Glance Gemini Personal Assistant: SSE streaming, citations, drafts, undo, tasks, agenda, memory facts, threads, and WCAG 2.2 AA', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.clock.install({ time: new Date('2026-12-20T15:00:00Z') });

  let capturedStreamBody: Record<string, unknown> | null = null;
  await page.route('**/*', async (route) => {
    const reqUrl = new URL(route.request().url());
    if (reqUrl.pathname === '/alpha/news') return route.fulfill({ json: [] });
    if (reqUrl.pathname === '/v1/integrations/google/status') {
      return route.fulfill({
        json: { configured: true, connected: false, email: null, calendar: false, gmail: false },
      });
    }
    if (reqUrl.pathname === '/v1/assistant/status') {
      return route.fulfill({
        json: {
          enabled: true,
          provider: 'gemini',
          model: 'gemini-2.5-flash',
          proModel: 'gemini-2.5-pro',
          streaming: true,
          localSetupAllowed: true,
          localOverrideActive: false,
          capabilities: {
            liveVoice: true,
            stt: true,
            vision: true,
            searchGrounding: true,
            deepMode: true,
            functionCalling: true,
          },
          tts: {
            enabled: true,
            provider: 'gemini',
            voice: 'Kore',
            voices: [
              { id: 'Kore', label: 'Kore · Firm & clear (FRIDAY)' },
              { id: 'Aoede', label: 'Aoede · Warm & conversational' },
            ],
          },
        },
      });
    }
    if (reqUrl.pathname === '/v1/assistant/chat/stream') {
      capturedStreamBody = JSON.parse(route.request().postData() ?? '{}');
      const sse = [
        `event: delta\ndata: ${JSON.stringify({ text: '### Executive Plan\n- Added **Renew passport**\n' })}\n\n`,
        `event: done\ndata: ${JSON.stringify({
          reply:
            '### Executive Plan\n- Added **Renew passport** to Tasks\n- Scheduled **Deep Work** on your Agenda\n- Remembered your preference',
          spoken: 'Added your task and scheduled Deep Work.',
          provider: 'gemini',
          model: 'gemini-2.5-pro',
          grounded: true,
          actions: [
            { type: 'add_task', target: 'Renew passport | tomorrow 9am | high | Travel | none' },
            { type: 'add_agenda_event', target: 'Deep Work | tomorrow 2pm | 90 | Home office' },
            { type: 'save_fact', target: 'Travel | Prefers aisle seats on flights' },
          ],
          citations: [
            {
              title: 'U.S. Passport Renewal Guide',
              url: 'https://travel.state.gov/passport',
              domain: 'travel.state.gov',
            },
          ],
          drafts: [
            {
              kind: 'email',
              subject: 'Passport & Travel Prep',
              body: 'Hi Alex,\n\nI am renewing my passport tomorrow morning.',
            },
          ],
          followUps: ['Review my agenda', 'Check high priority tasks'],
        })}\n\n`,
      ].join('');
      return route.fulfill({
        status: 200,
        contentType: 'text/event-stream; charset=utf-8',
        body: sse,
      });
    }
    if (reqUrl.pathname === '/v1/assistant/tts') {
      return route.fulfill({ status: 503, json: { error: { code: 'TEST_SKIP' } } });
    }
    if (reqUrl.hostname === '127.0.0.1') return route.continue();
    return route.abort();
  });

  await page.goto('/alpha/index.html');
  const assertAxe = async () => {
    const res = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(
      res.violations
        .filter((rule) => ['serious', 'critical'].includes(rule.impact ?? ''))
        .map((v) => [v.id, v.nodes[0]?.target]),
    ).toEqual([]);
  };

  await page.locator('.glance-trigger').click();
  const bubble = page.locator('#glance-bubble');
  await expect(bubble).toBeVisible();

  // 1. Toggle Gemini Pro (deep) mode + Web Search On
  const modeBtn = bubble.locator('[data-glance="toggle-mode"]');
  const searchBtn = bubble.locator('[data-glance="cycle-search"]');
  await expect(modeBtn).toBeEnabled();
  await modeBtn.click();
  await expect(modeBtn).toHaveAttribute('aria-pressed', 'true');
  await searchBtn.click();
  await expect(searchBtn).toContainText('Web On');

  // 2. Send a complex personal assistant request -> verify Markdown, Draft card, Citations, Follow-ups, Undo pill
  const input = bubble.locator('.glance-input');
  await input.fill('Plan my Tokyo trip prep');
  await input.press('Enter');

  const messages = bubble.locator('.glance-messages');
  await expect(messages.locator('.glance-md-h')).toContainText('Executive Plan');
  await expect(messages.locator('.glance-cite-pill')).toContainText('travel.state.gov');
  await expect(messages.locator('.glance-draft-card')).toContainText('Passport & Travel Prep');
  await expect(bubble.locator('.glance-chips')).toContainText('Review my agenda');
  expect(capturedStreamBody).toMatchObject({ mode: 'deep', webSearch: 'on' });
  await assertAxe();

  // 3. Verify Tasks tab shows the created high-priority task
  await bubble.locator('[data-glance="tools-toggle"]').click();
  await bubble.locator('[data-glance="tools-tab"][data-tab="tasks"]').click();
  const tools = bubble.locator('.glance-tools');
  await expect(tools).toContainText('Renew passport');
  await expect(tools).toContainText('high');
  await assertAxe();

  // 4. Verify Agenda tab shows the scheduled event
  await bubble.locator('[data-glance="tools-tab"][data-tab="agenda"]').click();
  await expect(tools).toContainText('Deep Work');
  await expect(tools).toContainText('Home office');
  await assertAxe();

  // 5. Verify Memory panel shows Personal Memory Facts, Gemini HD Voice selector, & Localhost Setup Helper
  await bubble.locator('[data-glance="memory-toggle"]').click();
  const mem = bubble.locator('.glance-memory');
  await expect(mem).toContainText('Prefers aisle seats on flights');
  await expect(mem.locator('#glance-gemini-voice')).toBeVisible();
  await expect(mem.locator('[data-glance-form="local-gemini"]')).toBeVisible();
  await assertAxe();

  // 6. Verify Multi-thread drawer: create new thread, search, switch back
  await bubble.locator('[data-glance="threads-toggle"]').click();
  const threads = bubble.locator('.glance-threads');
  await expect(threads).toContainText('Plan my Tokyo trip prep');
  await threads.locator('[data-glance="new-thread"]').click();
  await expect(bubble.locator('.glance-body')).toBeVisible();
  await bubble.locator('[data-glance="threads-toggle"]').click();
  await expect(threads.locator('.glance-thread-pick')).toHaveCount(2);
  await assertAxe();

  // 7. Check Dark mode WCAG 2.2 AA & 320px zero-overflow
  await bubble.locator('[data-glance="threads-toggle"]').click();
  await page.evaluate(() => window.orbitAppearance.select('dark'));
  await assertAxe();
  await page.setViewportSize({ width: 320, height: 840 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});
