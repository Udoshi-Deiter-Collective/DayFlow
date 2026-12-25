import { expect, type Locator, type Page, test } from '@playwright/test';
import { expectCleanAxe, expectCleanAxeAtRest } from './fixtures/axe.js';
import { installClock } from './fixtures/clock.js';
import { stubNetwork } from './fixtures/routes.js';

/**
 * Phase 5 regression baseline (05-05, R3 default / research R5): the shipped 5.1 React workspace
 * behaviour that every later control-layer plan must keep true, ported from `orbit-a11y.spec.ts`
 * (which drives the legacy alpha DOM) onto the workspace served at `/`. Every test is guest-mode,
 * fully network-stubbed, and ends on a WCAG 2.2 AA axe pass.
 *
 * Alpha-only DOM (`#orbit-hud-callout`, `.bento-orbit-hero`, `#sheet`) is intentionally absent.
 */

const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

async function openWorkspace(page: Page, path = '/'): Promise<void> {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(path, { waitUntil: 'networkidle' });
  await expect(page.getByRole('navigation', { name: 'Workspace views' })).toBeVisible();
}

const tuneDialog = (page: Page): Locator => page.getByRole('dialog', { name: 'Tune board' });
const satellitePill = (page: Page): Locator => page.locator('.df-sat-all-pill').first();
const scenarioBar = (page: Page): Locator =>
  page.getByRole('group', { name: 'Workspace scenarios' });
const scenarioButton = (page: Page, label: string): Locator =>
  scenarioBar(page).getByRole('button', { name: label, exact: true });
const marketPulse = (page: Page): Locator =>
  // The card has no accessible name of its own; scope by its heading inside the bento card class.
  page
    .locator('section.df-bento-card')
    .filter({ has: page.getByRole('heading', { name: 'Market pulse', exact: true }) });

test('Tune: T opens, Simple/Advanced switch keeps custom state, presets apply, Escape closes', async ({
  page,
}) => {
  await stubNetwork(page);
  await openWorkspace(page);

  await page.keyboard.press('t');
  const dialog = tuneDialog(page);
  await expect(dialog).toBeVisible();

  const modes = dialog.getByRole('group', { name: 'Tuning disclosure mode' });
  const simple = modes.getByRole('button', { name: 'Simple', exact: true });
  const advanced = modes.getByRole('button', { name: 'Advanced', exact: true });
  const deep = dialog.getByRole('button', { name: '10m Deep', exact: true });

  // Defaults to Simple: no raw dials.
  await expect(simple).toHaveAttribute('aria-pressed', 'true');
  await expect(advanced).toHaveAttribute('aria-pressed', 'false');
  await expect(deep).toHaveCount(0);
  await expect(dialog.getByRole('slider')).toHaveCount(0);
  await expectCleanAxe(page, 'Tune (Simple)');

  // Presets apply in one click.
  const presets = dialog.getByRole('group', { name: 'Mode presets' });
  await presets.getByRole('button', { name: 'Focus', exact: true }).click();
  await expect(presets.getByRole('button', { name: 'Focus', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(dialog).toContainText('30-second scan');

  // Advanced exposes the dials; a custom change survives switching back to Simple.
  await advanced.click();
  await expect(advanced).toHaveAttribute('aria-pressed', 'true');
  await expect(dialog.getByRole('slider')).toHaveCount(4);
  await deep.click();
  await expect(deep).toHaveAttribute('aria-pressed', 'true');
  await expect(dialog).toContainText('Custom dials active');
  await expectCleanAxe(page, 'Tune (Advanced)');

  await simple.click();
  await expect(simple).toHaveAttribute('aria-pressed', 'true');
  await expect(deep).toHaveCount(0);
  await expect(dialog).toContainText('Custom dials active');

  await advanced.click();
  await expect(deep).toHaveAttribute('aria-pressed', 'true');

  // Escape closes; the disclosure mode and custom dial persist across reload.
  await page.keyboard.press('Escape');
  await expect(tuneDialog(page)).toHaveCount(0);
  await page.reload({ waitUntil: 'networkidle' });
  await page.keyboard.press('t');
  await expect(tuneDialog(page)).toBeVisible();
  await expect(advanced).toHaveAttribute('aria-pressed', 'true');
  await expect(deep).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Escape');
  await expect(tuneDialog(page)).toHaveCount(0);
  await expectCleanAxe(page, '/ after Tune');
});

test('Privacy Curtain: P toggles Market pulse and ticker to •••• and back', async ({ page }) => {
  await stubNetwork(page);
  await openWorkspace(page);

  // The ticker is opt-in; enable it from Tune so its market stream is on screen.
  await page.keyboard.press('t');
  await tuneDialog(page).getByRole('button', { name: 'Ticker: Off' }).click();
  await page.keyboard.press('Escape');
  await expect(tuneDialog(page)).toHaveCount(0);

  const pulse = marketPulse(page);
  const ticker = page.getByRole('region', { name: 'Live ticker' });
  await expect(pulse).toContainText('$3,248.60');
  await expect(pulse).not.toContainText('••••');
  await expect(ticker).toContainText('$3,248.60 (+2.14%)');

  await page.keyboard.press('p');
  await expect(pulse).not.toContainText('$3,248.60');
  await expect(pulse.getByText('••••', { exact: true })).toHaveCount(3);
  await expect(ticker).not.toContainText('$3,248.60');
  await expect(ticker).toContainText('••••');
  await expectCleanAxe(page, '/ with Privacy Curtain');

  await page.keyboard.press('p');
  await expect(pulse).toContainText('$3,248.60');
  await expect(pulse).not.toContainText('••••');
  await expect(ticker).toContainText('$3,248.60 (+2.14%)');
  await expectCleanAxe(page, '/ after Privacy Curtain');
});

test('Scenarios: Work shows 7 satellites, ALL shows 23, choice persists across reload', async ({
  page,
}) => {
  await stubNetwork(page);
  await openWorkspace(page);

  const pill = satellitePill(page);
  await expect(scenarioButton(page, 'ALL')).toHaveAttribute('aria-pressed', 'true');
  await expect(pill).toContainText('Satellites · 23');

  await scenarioButton(page, 'Work').click();
  await expect(scenarioButton(page, 'Work')).toHaveAttribute('aria-pressed', 'true');
  await expect(scenarioButton(page, 'ALL')).toHaveAttribute('aria-pressed', 'false');
  await expect(pill).toContainText('Satellites · 7');

  await page.reload({ waitUntil: 'networkidle' });
  await expect(scenarioButton(page, 'Work')).toHaveAttribute('aria-pressed', 'true');
  await expect(satellitePill(page)).toContainText('Satellites · 7');
  await expectCleanAxe(page, '/ (Work scenario)');

  await scenarioButton(page, 'ALL').click();
  await expect(scenarioButton(page, 'ALL')).toHaveAttribute('aria-pressed', 'true');
  await expect(satellitePill(page)).toContainText('Satellites · 23');
  await expectCleanAxe(page, '/ (ALL scenario)');
});

test('Glance: G opens the drawer and Escape closes it', async ({ page }) => {
  await stubNetwork(page);
  await openWorkspace(page);

  const glance = page.getByRole('dialog', { name: 'Glance personal assistant' });
  await page.keyboard.press('g');
  await expect(glance).toBeVisible();
  await expectCleanAxe(page, '/ with Glance open');

  await page.keyboard.press('Escape');
  await expect(glance).toHaveCount(0);
  await expectCleanAxeAtRest(page, '/ after Glance');
});

test('Theme: ?theme= override beats storage; invalid falls back', async ({ page }) => {
  await stubNetwork(page);
  const root = page.locator('html');

  await page.emulateMedia({ colorScheme: 'light' });
  await openWorkspace(page);
  await expect(root).toHaveAttribute('data-df-theme', 'lumen-dark');

  // A user choice persists to storage and survives reload.
  await page.getByRole('button', { name: 'Menu' }).click();
  await page.getByRole('menuitem', { name: 'Switch to light mode' }).click();
  await expect(root).toHaveAttribute('data-df-theme', 'lumen-light');
  await page.reload({ waitUntil: 'networkidle' });
  await expect(root).toHaveAttribute('data-df-theme', 'lumen-light');

  // An explicit valid ?theme= beats the stored choice.
  await openWorkspace(page, '/?theme=carbon-dark');
  await expect(root).toHaveAttribute('data-df-theme', 'carbon-dark');
  await expectCleanAxe(page, '/?theme=carbon-dark');

  // A tampered stored value and an invalid ?theme= both fall back to the default charcoal theme.
  await page.evaluate(() => {
    localStorage.setItem('df-theme', 'unknown');
    localStorage.removeItem('df-alpha-appearance');
  });
  await page.emulateMedia({ colorScheme: 'light' });
  await openWorkspace(page, '/?theme=invalid');
  await expect(root).toHaveAttribute('data-df-theme', 'lumen-dark');
  await expectCleanAxe(page, '/?theme=invalid');
});

test('Satellites can be edited from Manage scenarios and persist', async ({ page }) => {
  // 5.1 moved satellite editing out of Tune into the scenario editor (per-scenario portals).
  await stubNetwork(page);
  await openWorkspace(page);

  await scenarioButton(page, 'Work').click();
  await expect(satellitePill(page)).toContainText('Satellites · 7');

  await scenarioBar(page).getByRole('button', { name: 'Manage scenarios' }).click();
  const editor = page.getByRole('dialog', { name: 'Manage scenarios' });
  await expect(editor).toBeVisible();
  await editor
    .getByRole('group', { name: 'Select scenario to edit' })
    .getByRole('button', { name: 'Work', exact: true })
    .click();

  const portals = editor
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: /^Orbiting portals/ }) });
  await expect(portals.getByRole('heading')).toHaveText('Orbiting portals (7 / 16)');
  const target = portals.locator('button[aria-pressed="true"]').first();
  const name = (await target.innerText()).trim();
  expect(name.length).toBeGreaterThan(0);

  await target.click();
  await expect(portals.getByRole('button', { name, exact: true })).toHaveAttribute(
    'aria-pressed',
    'false',
  );
  await expect(portals.getByRole('heading')).toHaveText('Orbiting portals (6 / 16)');
  await expectCleanAxe(page, 'Manage scenarios dialog');

  await editor.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(editor).toHaveCount(0);

  const satelliteLink = page.getByRole('link', {
    name: new RegExp(`^${escapeRegExp(name)} · .*\\(opens in new tab\\)$`),
  });
  await expect(satellitePill(page)).toContainText('Satellites · 6');
  await expect(satelliteLink).toHaveCount(0);

  await page.reload({ waitUntil: 'networkidle' });
  await expect(satellitePill(page)).toContainText('Satellites · 6');
  await expect(satelliteLink).toHaveCount(0);
  await expectCleanAxe(page, '/ after satellite edit');
});

test('Watches and Saved views render, navigate by view capsules, and pass axe', async ({
  page,
}) => {
  await stubNetwork(page);
  await openWorkspace(page);
  const views = page.getByRole('navigation', { name: 'Workspace views' });

  await expect(views.getByRole('button', { name: 'Overview' })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await expectCleanAxe(page, '/ (Overview)');

  // Save one story so Saved has real content and the capsule shows its count.
  const priority = page.getByRole('region', { name: 'Priority updates' });
  await priority.getByRole('button', { name: 'Save bookmark' }).first().click();
  await expect(views.getByRole('button', { name: /^Saved/ })).toContainText('1');

  await views.getByRole('button', { name: 'Watches' }).click();
  await expect(views.getByRole('button', { name: 'Watches' })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Watches & alert rules');
  await expectCleanAxe(page, 'Watches view');

  await views.getByRole('button', { name: /^Saved/ }).click();
  await expect(views.getByRole('button', { name: /^Saved/ })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Saved bookmarks');
  await expect(page.getByRole('heading', { name: 'No bookmarks saved yet' })).toHaveCount(0);
  await expectCleanAxe(page, 'Saved view');

  await views.getByRole('button', { name: 'Overview' }).click();
  await expect(page.getByRole('region', { name: 'Priority updates' })).toBeVisible();
});

test('Menu keyboard: ArrowDown opens, items reachable, Escape returns focus to trigger', async ({
  page,
}) => {
  await stubNetwork(page);
  await openWorkspace(page);

  const trigger = page.getByRole('button', { name: 'Menu' });
  const menu = page.getByRole('menu', { name: 'Workspace menu' });
  const items = menu.locator('[role^="menuitem"]');

  await expect(trigger).toHaveAttribute('aria-expanded', 'false');
  await expect(menu).toHaveCount(0);

  await trigger.focus();
  await page.keyboard.press('ArrowDown');
  await expect(menu).toBeVisible();
  await expect(trigger).toHaveAttribute('aria-expanded', 'true');
  await expect(items.first()).toBeFocused();
  await expect(menu).toContainText('Guest');
  await expect(items).toHaveText([
    'Interests',
    'Business & School Hub',
    'Saved',
    'Search',
    'Glance assistant',
    'Privacy curtain: Off',
    'Kiosk mode',
    'Tune board',
    'Account & devices',
    /^Switch to (dark|light) mode$/,
    'Sign in',
    'Open current Alpha board',
  ]);

  await page.keyboard.press('ArrowDown');
  await expect(items.nth(1)).toBeFocused();
  await page.keyboard.press('End');
  await expect(items.last()).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(items.first()).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(items.last()).toBeFocused();
  await page.keyboard.press('Home');
  await expect(items.first()).toBeFocused();
  await expectCleanAxe(page, 'Workspace menu open');

  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');
  await expectCleanAxe(page, '/ after menu');
});

test('Locale picker opens from the city pill and closes with Escape', async ({ page }) => {
  await stubNetwork(page);
  await openWorkspace(page);

  const cityPill = page.getByRole('button', { name: /^Location: / });
  await expect(cityPill).toHaveAccessibleName('Location: New York City');
  await cityPill.click();

  const picker = page.getByRole('dialog', { name: 'Choose location' });
  await expect(picker).toBeVisible();
  const search = picker.getByRole('searchbox', { name: 'Search city or region' });
  await expect(search).toBeVisible();
  // Geocoding is stubbed to an empty result set: typing must not throw or leave the dialog.
  await search.fill('Atlantis');
  await expect(picker).toBeVisible();
  await expectCleanAxe(page, 'Choose location dialog');

  await page.keyboard.press('Escape');
  await expect(picker).toHaveCount(0);
  await expect(cityPill).toHaveAccessibleName('Location: New York City');
  await expectCleanAxe(page, '/ after locale picker');
});

/**
 * The ranked list and the orbit labels, read in ONE evaluate. Two separate reads could straddle an
 * engine snapshot (stub order first, then engine order) and compare two different commits; both
 * surfaces render from the same entries in one React commit, so one read is the real invariant.
 */
async function rankedAndOrbit(page: Page): Promise<{ ranked: string[]; nodes: string[] }> {
  return page.evaluate(() => ({
    ranked: [
      ...document.querySelectorAll(
        '[aria-label="In orbit ranked list"] .df-headline-row__top strong',
      ),
    ].map((el) => (el.textContent ?? '').replace(/^★\s*/, '').trim()),
    nodes: [
      ...document.querySelectorAll('fieldset[aria-label="Interests in orbit"] .df-orb-node__label'),
    ].map((el) => (el.textContent ?? '').trim()),
  }));
}

test('In-orbit list order equals the Orbit node DOM order', async ({ page }) => {
  await installClock(page);
  await stubNetwork(page);
  await openWorkspace(page);

  const rankedRows = page
    .getByRole('complementary', { name: 'In orbit ranked list' })
    .locator('.df-headline-row__top strong');
  const orbitNodes = page
    .getByRole('group', { name: 'Interests in orbit' })
    .locator('.df-orb-node__label');
  await expect(rankedRows.first()).toBeVisible();
  await expect(orbitNodes.first()).toBeAttached();

  const all = await rankedAndOrbit(page);
  expect(all.ranked.length).toBeGreaterThan(1);
  expect(all.nodes).toEqual(all.ranked);

  // The invariant holds under a scenario filter too (both surfaces read the same scoped entries).
  await scenarioButton(page, 'Work').click();
  await expect(scenarioButton(page, 'Work')).toHaveAttribute('aria-pressed', 'true');
  const work = await rankedAndOrbit(page);
  expect(work.nodes).toEqual(work.ranked);
  await expectCleanAxe(page, '/ (orbit order)');
});
