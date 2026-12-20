import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';

/** Interests now lives in the top-right dropdown menu. */
async function openInterests(page: Page) {
  await page.locator('#nav-menu-trigger').click();
  await page.locator('#nav-menu-panel [data-action="choose"]').click();
}

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.startsWith('/v1/')) return route.abort();
    if (url.pathname === '/alpha/news')
      return route.fulfill({
        json: ['BBC News', 'The Guardian'].map((source, i) => ({
          source,
          topic: 'world',
          beat: 'International',
          entries: [
            {
              title: `${source} story`,
              date: Date.now() - 1000 * i,
              url: `https://example.org/${i}`,
            },
          ],
        })),
      });
    return url.hostname === '127.0.0.1' ? route.continue() : route.abort();
  });
  await page.goto('/alpha/index.html');
  await openInterests(page);
});
test('Catalog preview, cancellation, publisher selection and temporary satellite events', async ({
  page,
}) => {
  const tab = (name: string) => page.locator('.cat-tabs').getByText(name, { exact: true }).click();
  const preview = page.locator('#orbit-preview');
  await expect(page.locator('[data-browse]')).toHaveCount(47);
  await expect(page.locator('[data-browse="5"]').locator('..').locator('input')).toHaveCount(0);
  const front = preview.locator('.orb.front');
  const start = await front.getAttribute('data-action');
  await preview.locator('.globe').press('ArrowRight');
  await expect(front).not.toHaveAttribute('data-action', start ?? '');
  await page.getByRole('checkbox', { name: 'Sports', exact: true }).check();
  await page.locator('[data-browse="18"]').click();
  await page.locator('[data-domain="amazon.com"]').click();
  await expect(preview.locator('a')).toHaveCount(13);
  await page.click('[data-action=cancel-choices]');
  await expect(page.locator('#sphere .orb')).toHaveCount(15);
  await expect(page.locator('satellite-links a')).toHaveCount(23);
  await openInterests(page);
  await tab('Satellites');
  await expect(page.locator('[data-domain]')).toHaveCount(287);
  await expect(page.locator('[data-domain="fidelity.com"]')).toHaveCount(0);
  await page.getByRole('searchbox', { name: 'Search websites' }).fill('amazon');
  await page.locator('[data-domain="amazon.com"]').click();
  await page.click('[data-event="amazon.com"]');
  await tab('Sources');
  await page.selectOption('#cat-source', 'world');
  await page.getByRole('checkbox', { name: 'BBC News', exact: true }).uncheck();
  await tab('Preview');
  await page.click('#interests .primary');
  await expect(page.locator('.lead')).toContainText('out for delivery');
  await page.reload();
  await expect(page.locator('[data-action="jump:world"]')).toContainText('The Guardian story');
  await page.click('[data-action="jump:area-23"]');
  await page.getByRole('button', { name: 'Mark complete' }).click();
  await expect(page.locator('[data-action="jump:area-23"]')).toHaveCount(0);
  await expect(page.locator('satellite-links a[href="https://amazon.com"]')).toHaveCount(1);
});
test('Catalog panels remain usable on compact displays', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  for (const tab of ['Interests', 'Satellites', 'Sources', 'Preview']) {
    await page.locator('.cat-tabs').getByText(tab, { exact: true }).click();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      320,
    );
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(
      results.violations.map((v) => [v.id, v.nodes[0]?.target]),
      tab,
    ).toEqual([]);
  }
});

test('A timed watch expires while its satellite and a permanent interest remain', async ({
  page,
}) => {
  await page.locator('[data-event="venmo.com"]').click();
  await page.getByRole('checkbox', { name: 'Sports', exact: true }).check();
  await page.click('#interests .primary');
  await expect(page.locator('[data-action="jump:area-13"]')).toBeVisible();
  await page.clock.setFixedTime(new Date(Date.now() + 25 * 3600000));
  await page.reload();
  await expect(page.locator('[data-action="jump:area-13"]')).toHaveCount(0);
  await expect(page.locator('[data-action="jump:area-42"]')).toBeVisible();
  await expect(page.locator('satellite-links a[href="https://venmo.com/"]')).toHaveCount(1);
});

test('Catalog shortcuts persist through the Tune editor and stay within the limit', async ({
  page,
}) => {
  await page.click('[data-action=cancel-choices]');
  await page.keyboard.press('t');
  await page.click('.sat-edit');
  await page.click('#site-browser summary');
  const sites = page.locator('#site-browser');
  await sites.getByRole('searchbox').fill('github');
  await sites.locator('[data-domain="github.com"]').click();
  await page.click('.sat-save');
  await page.reload();
  await expect(page.locator('satellite-links a[href="https://github.com"]')).toHaveCount(1);
  await openInterests(page);
  await page.click('[data-tab="1"]');
  for (let i = 0; i < 7; i++)
    await page.locator('[data-domain][aria-pressed=false]').first().click();
  await expect(page.locator('[data-domain][aria-pressed=false]').first()).toBeDisabled();
  await expect(page.locator('#orbit-preview a')).toHaveCount(20);
});
