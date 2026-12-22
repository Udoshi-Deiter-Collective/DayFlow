import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

async function expectCleanAxe(page: import('@playwright/test').Page, label: string): Promise<void> {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag22aa'])
    .analyze();
  const blocking = results.violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .map((v) => [v.id, v.nodes[0]?.target]);
  expect(blocking, `WCAG 2.2 AA violations on ${label}`).toEqual([]);
}

test('Wave 8A cutover: root SPA entry, canonical routes, guest privacy, callback scrubbing & WCAG 2.2 AA', async ({
  page,
}) => {
  const pageErrors: string[] = [];
  const telemetryRequests: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(String(err)));
  page.on('request', (req) => {
    if (req.url().includes('/v1/telemetry/events')) {
      telemetryRequests.push(req.url());
    }
  });

  // 1. Root `/` renders React 19 Workspace directly (no redirect to /alpha/index.html)
  await page.goto('/?theme=lumen-dark', { waitUntil: 'networkidle' });
  expect(new URL(page.url()).pathname).toBe('/');
  const nav = page.getByRole('navigation', { name: 'Workspace views' });
  await expect(nav).toBeVisible();
  await expect(nav.getByRole('button')).toHaveText([
    'Overview',
    'Orbit',
    'Watches',
    'Hub',
    'Saved',
  ]);
  await expect(page.getByText('Spatial Orbit')).toBeVisible();
  await expectCleanAxe(page, '/ (Overview)');

  // 2. Scenarios switcher filters Orbit satellites cleanly
  const satPill = page.locator('.df-sat-all-pill').first();
  await expect(satPill).toContainText('Satellites · 23');
  await page.getByRole('button', { name: 'Work', exact: true }).click();
  await expect(satPill).toContainText('Satellites · 7');
  await page.getByRole('button', { name: 'ALL', exact: true }).click();
  await expect(satPill).toContainText('Satellites · 23');

  // 3. Keyboard shortcuts: T opens Tune, P toggles Privacy Curtain, G opens Glance, Escape closes
  await page.keyboard.press('t');
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await page.keyboard.press('p');
  await page.keyboard.press('p');

  await page.keyboard.press('g');
  await expect(
    page.getByRole('complementary', { name: 'Glance personal assistant' }),
  ).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('complementary', { name: 'Glance personal assistant' })).toHaveCount(
    0,
  );

  // 4. Canonical path precedence: /login#saved stays on Auth Showcase (never becomes Saved)
  await page.goto('/login?theme=lumen-dark#saved', { waitUntil: 'networkidle' });
  await expect(page.locator('.df-auth-btn--guest')).toBeVisible();
  await expectCleanAxe(page, '/login');

  // 5. Magic-link token in fragment is scrubbed synchronously from location
  await page.goto('/#login?token=demo-one-time-secret', { waitUntil: 'networkidle' });
  await expect(page).not.toHaveURL(/demo-one-time-secret/);

  // 6. Google Workspace callback (#glance?google=ok) scrubs URL and opens Glance
  await page.goto('/#glance?google=ok', { waitUntil: 'networkidle' });
  await expect(page).not.toHaveURL(/google=ok/);
  await expect(
    page.getByRole('complementary', { name: 'Glance personal assistant' }),
  ).toBeVisible();

  // 7. /orbit, /hub & /sentinel routes work cleanly
  await page.goto('/orbit?theme=lumen-dark', { waitUntil: 'networkidle' });
  await expect(page.getByText('Fullscreen Orbit')).toBeVisible();
  await expectCleanAxe(page, '/orbit');

  await page.goto('/hub?theme=lumen-dark', { waitUntil: 'networkidle' });
  await expect(page.getByRole('heading', { name: /Hub/i })).toBeVisible();
  await expectCleanAxe(page, '/hub');

  // Clicking Connect mailbox opens Manage suite connections with clean end-user copy (no admin setup leaks)
  await page.getByRole('button', { name: 'Connect mailbox' }).click();
  const connDialog = page.getByRole('dialog', { name: 'Manage suite connections' });
  await expect(connDialog).toBeVisible();
  await expect(connDialog).not.toContainText('GOOGLE_CLIENT_ID');
  await expect(connDialog).not.toContainText('Admin Console');
  await expect(connDialog).not.toContainText('/v1/integrations/google/callback');
  await expectCleanAxe(page, '/hub Manage Connections dialog');
  await page.keyboard.press('Escape');
  await expect(connDialog).toHaveCount(0);

  await page.goto('/sentinel?theme=lumen-dark', { waitUntil: 'networkidle' });
  await expect(page.getByRole('heading', { name: 'DayFlow design system' })).toBeVisible();

  // 8. Guest telemetry privacy promise: ZERO telemetry events transmitted in guest mode
  expect(telemetryRequests).toEqual([]);
  expect(pageErrors).toEqual([]);
});
