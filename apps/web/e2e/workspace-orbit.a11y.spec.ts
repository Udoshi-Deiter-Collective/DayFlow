import AxeBuilder from '@axe-core/playwright';
import { expect, type Locator, type Page, test } from '@playwright/test';
import { satelliteSlotPeriodMs } from '../src/workspace/orbit/orbitLayout.js';
import { expectCleanAxe } from './fixtures/axe.js';
import { installClock } from './fixtures/clock.js';
import { stubNetwork } from './fixtures/routes.js';

/**
 * 05-15: the Orbit as an honest view of the engine (D-01..D-04, D-16) and the ADR-0014 motion
 * policy. Node DOM order is salience order and precedes the satellites; the hero is docked
 * front-center and focus never moves it; shelved Watches sit on a dimmed outer ring with their
 * reason; ambient motion freezes on reduced motion, Keep-still and pointer within the stage; no
 * infinite animation outside the ADR-0014 allow-list runs on the board.
 */

/** ADR-0014 allow-list: the only CSS keyframes that may loop (LoginSwirl, opt-in ticker, Glance). */
const ALLOWED_INFINITE_ANIMATIONS = new Set([
  'df-ws-swirl-base',
  'df-ws-swirl-silk-a',
  'df-ws-swirl-silk-b',
  'df-ws-ticker-scroll',
  'df-glance-float',
  'df-glance-orbit',
  'df-glance-tilt',
  'df-glance-breathe',
  'df-glance-sleepy',
  'df-glance-pulse-ring',
  'df-glance-listen-lean',
  'df-glance-think',
  'df-glance-dot-bounce',
  'df-glance-speak',
  'df-glance-talk-bob',
]);

/** Names of the looping CSS animations now running. */
const infinite = (page: Page): Promise<string[]> =>
  page.evaluate(() =>
    document
      .getAnimations()
      .filter((a) => a.effect?.getTiming().iterations === Number.POSITIVE_INFINITY)
      .map((a) => (a instanceof CSSAnimation ? a.animationName : `${a.constructor.name}`)),
  );

const nodesGroup = (page: Page): Locator => page.getByRole('group', { name: 'Interests in orbit' });
const orbitNode = (page: Page, id: string): Locator =>
  nodesGroup(page).locator(`button[data-widget-id="${id}"]`);
const dockedNode = (page: Page): Locator => nodesGroup(page).locator('[data-hero="true"]');
const stage = (page: Page): Locator => page.locator('.df-orbit-stage');
const canvas = (page: Page): Locator => page.locator('canvas.df-orbit-earth-canvas');

async function open(page: Page, path: string, reducedMotion: 'reduce' | 'no-preference') {
  await installClock(page);
  await stubNetwork(page);
  await page.emulateMedia({ reducedMotion });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(path, { waitUntil: 'networkidle' });
  await expect(page.getByRole('navigation', { name: 'Workspace views' })).toBeVisible();
  // Engine committed a snapshot for this board, so the order under test is the engine's.
  await expect(page.locator('main#df-ws-main')).toHaveAttribute(
    'data-engine-status',
    /^(live|follower)$/,
    { timeout: 20_000 },
  );
  await expect(dockedNode(page)).toHaveCount(1);
  // Keep the pointer off the stage unless a test puts it there (pointer within = freeze).
  await page.mouse.move(2, 2);
}

/** Orbit node ids and In-orbit row ids, read in ONE evaluate so no snapshot lands in between. */
async function orderSnapshot(page: Page): Promise<{ nodes: string[]; rows: string[] }> {
  return page.evaluate(() => ({
    nodes: [
      ...document.querySelectorAll<HTMLElement>('fieldset.df-orbit-nodes button[data-widget-id]'),
    ].map((b) => b.getAttribute('data-widget-id') ?? ''),
    rows: [
      ...document.querySelectorAll<HTMLElement>(
        '[aria-label="In orbit ranked list"] .df-headline-row[data-watch-id]',
      ),
    ].map((b) => b.getAttribute('data-watch-id') ?? ''),
  }));
}

/** Every satellite transform, every node position and the globe yaw, in one read. */
async function motionSample(page: Page): Promise<string> {
  return page.evaluate(() =>
    JSON.stringify({
      yaw: document.querySelector('canvas.df-orbit-earth-canvas')?.getAttribute('data-yaw'),
      sats: [...document.querySelectorAll<HTMLElement>('.df-sat-link')].map(
        (a) => a.style.transform,
      ),
      nodes: [...document.querySelectorAll<HTMLElement>('.df-orb-node')].map((b) => {
        const r = b.getBoundingClientRect();
        return `${r.x.toFixed(1)},${r.y.toFixed(1)}`;
      }),
    }),
  );
}

const yaw = async (page: Page): Promise<number> =>
  Number(await canvas(page).getAttribute('data-yaw'));

test('Orbit node DOM order equals the In-orbit list and precedes the satellites', async ({
  page,
}) => {
  await open(page, '/orbit', 'reduce');

  const { nodes, rows } = await orderSnapshot(page);
  expect(nodes.length).toBeGreaterThan(1);
  expect(nodes).toEqual(rows);

  const nodesBeforeSatellites = await page.evaluate(() => {
    const fieldset = document.querySelector('fieldset.df-orbit-nodes');
    const sats = document.querySelector('.df-sat-layer');
    if (!fieldset || !sats) return false;
    return (fieldset.compareDocumentPosition(sats) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
  });
  expect(nodesBeforeSatellites).toBe(true);

  // Keyboard order: the first Tab stop inside the stage is the first interest node.
  await orbitNode(page, nodes[0] ?? '').focus();
  await expect(orbitNode(page, nodes[0] ?? '')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(orbitNode(page, nodes[1] ?? '')).toBeFocused();
  await expectCleanAxe(page, '/orbit (orbit order)');
});

/**
 * The middle of the docked node, measured from its stage and at one moment: the notice of a reorder
 * comes in above the stage and moves all of it down.
 */
const placeOnStage = async (page: Page) => {
  const docked = await dockedNode(page).elementHandle();
  const place = await docked?.evaluate((node) => {
    const box = node.getBoundingClientRect();
    const around = node.closest('.df-orbit-stage')?.getBoundingClientRect();
    if (!around) return null;
    return {
      x: Math.round(box.x + box.width / 2 - around.x),
      y: Math.round(box.y + box.height / 2 - around.y),
      stageWidth: Math.round(around.width),
      stageHeight: Math.round(around.height),
    };
  });
  if (!place) throw new Error('no docked node on a stage');
  return place;
};

test('the hero is docked front-center and focusing another node does not move it', async ({
  page,
}) => {
  await open(page, '/', 'reduce');

  const hero = dockedNode(page);
  await expect(hero).toHaveCount(1);
  await expect(hero).toHaveClass(/df-orb--xl/);
  await expect(hero).toHaveAttribute('aria-label', /^1\. .+, hero, \d+ updates?$/);
  const heroId = await hero.getAttribute('data-widget-id');
  const before = await placeOnStage(page);
  // Front-center: horizontally centred, below the globe midline.
  expect(Math.abs(before.x - before.stageWidth / 2)).toBeLessThan(2);
  expect(before.y).toBeGreaterThan(before.stageHeight / 2);

  const other = nodesGroup(page).locator('button[data-hero="false"]:not(.df-orb--dimmed)').first();
  const otherId = await other.getAttribute('data-widget-id');
  await other.click();
  // A click shows the interest in the panel on the right, and opens nothing over the page.
  await expect(page.locator('dialog.df-spread')).toHaveCount(0);
  await expect(orbitNode(page, otherId ?? '')).toHaveAttribute('aria-current', 'true');
  await expect(orbitNode(page, otherId ?? '')).toHaveClass(/is-focused/);
  const chosen = await orbitNode(page, otherId ?? '')
    .locator('.df-orb-node__label')
    .innerText();
  await expect(page.locator('.df-inspector-card')).toContainText(chosen);
  await expect(page.locator('dialog.df-spread')).toHaveCount(0);

  await expect(dockedNode(page)).toHaveAttribute('data-widget-id', heroId ?? '');
  expect(await placeOnStage(page)).toEqual(before);
  await expectCleanAxe(page, '/ (focused non-hero)');
});

test('node size follows engine tier', async ({ page }) => {
  await open(page, '/orbit', 'reduce');

  const tiers = await nodesGroup(page)
    .locator('button[data-widget-id]')
    .evaluateAll((buttons) =>
      buttons.map((b) => ({
        tier: b.getAttribute('data-tier'),
        hero: b.getAttribute('data-hero') === 'true',
        width: b.querySelector('.df-orb-node__disc')?.getBoundingClientRect().width ?? 0,
      })),
    );
  const widthOf = (tier: string): number[] =>
    tiers.filter((t) => !t.hero && t.tier === tier).map((t) => t.width);
  const heroWidth = tiers.find((t) => t.hero)?.width ?? 0;
  const rest = tiers.filter((t) => !t.hero).map((t) => t.width);
  expect(heroWidth).toBeGreaterThan(Math.max(...rest));
  for (const w of [...widthOf('compact'), ...widthOf('shelved')]) {
    expect(w).toBeGreaterThanOrEqual(24);
  }
  for (const w of widthOf('standard'))
    expect(w).toBeGreaterThan(Math.max(0, ...widthOf('compact')));
});

test('a muted Watch moves to the dimmed calm-shelf ring with its reason', async ({ page }) => {
  await open(page, '/orbit', 'reduce');
  const rail = page.getByRole('complementary', { name: 'In orbit ranked list' });

  await rail.locator('.df-headline-row').filter({ hasText: 'Culture' }).first().click();
  // Clicking an In-orbit row focuses it in the Inspector without popping open a modal spread.
  await expect(page.locator('dialog.df-spread')).toHaveCount(0);
  await page.getByRole('button', { name: 'Mute Culture for 24 hours' }).click();

  const culture = orbitNode(page, 'culture');
  await expect(culture).toHaveClass(/df-orb--dimmed/);
  await expect(culture).toHaveAttribute('aria-label', /shelved: Muted$/);
  await expect(culture).toHaveAttribute('data-hero', 'false');

  // Still on the orbit, still focusable, on the outermost ring.
  await culture.focus();
  await expect(culture).toBeFocused();
  const radii = await nodesGroup(page)
    .locator('button[data-widget-id]')
    .evaluateAll((buttons) => {
      const box = buttons[0]?.closest('.df-orbit-stage')?.getBoundingClientRect();
      if (!box) return { shelf: [], board: [] };
      const radius = (b: Element): number => {
        const r = b.getBoundingClientRect();
        const x = (r.x + r.width / 2 - box.x) / box.width - 0.5;
        const y = (r.y + r.height / 2 - box.y) / box.height - 0.5;
        return Math.hypot(x, y);
      };
      return {
        shelf: buttons.filter((b) => b.classList.contains('df-orb--dimmed')).map(radius),
        board: buttons.filter((b) => !b.classList.contains('df-orb--dimmed')).map(radius),
      };
    });
  expect(radii.shelf.length).toBeGreaterThan(0);
  expect(Math.min(...radii.shelf)).toBeGreaterThan(Math.max(...radii.board));

  // The In-orbit list names it under the calm shelf, in Orbit node order.
  await expect(rail.getByRole('heading', { name: /^Calm shelf · \d+$/ })).toBeVisible();
  await expect(
    rail.locator('.df-headline-row--shelved').filter({ hasText: 'Culture' }),
  ).toContainText('Muted');
  const { nodes, rows } = await orderSnapshot(page);
  expect(nodes).toEqual(rows);
  expect(nodes.at(-1)).toBe('culture');
  await expectCleanAxe(page, '/orbit (after mute)');
});

test('reduced motion: node and satellite transforms are identical 500 ms apart', async ({
  page,
}) => {
  await open(page, '/', 'reduce');
  await expect(stage(page)).toHaveAttribute('data-motion', 'frozen');
  await expect(page.locator('.df-sat-link').first()).toBeAttached();

  const first = await motionSample(page);
  await page.waitForTimeout(500);
  const second = await motionSample(page);
  expect(second).toBe(first);
  expect(JSON.parse(first).sats.length).toBeGreaterThan(0);
});

test('no infinite animation outside the ADR-0014 allow-list runs on the board', async ({
  page,
}) => {
  await open(page, '/', 'reduce');
  expect(await infinite(page)).toEqual([]);

  // With motion allowed, whatever loops must be on the ADR-0014 allow-list.
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.waitForTimeout(200);
  for (const name of await infinite(page)) {
    expect(ALLOWED_INFINITE_ANIMATIONS.has(name), `unlisted infinite animation ${name}`).toBe(true);
  }
});

test('Glance idles when nothing holds it, and every ADR-0014 trigger stops it', async ({
  page,
}) => {
  await open(page, '/', 'no-preference');
  await page.mouse.move(2, 2);
  const glance = async (): Promise<string[]> =>
    (await infinite(page)).filter((name) => name.startsWith('df-glance-')).sort();
  const idle = ['df-glance-breathe', 'df-glance-float', 'df-glance-orbit', 'df-glance-tilt'];
  const holds = async (what: string): Promise<void> =>
    expect.poll(glance, { message: `held by ${what}` }).toEqual([]);
  const runs = async (after: string): Promise<void> =>
    expect.poll(glance, { message: `running after ${after}` }).toEqual(idle);
  await runs('load');

  const trigger = page.getByRole('button', { name: /^Ask Glance/ });
  // Not `hover()`: that waits for the button to stop moving, and it stops because of the pointer.
  const box = await trigger.boundingBox();
  if (box === null) throw new Error('Glance is not on screen');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await holds('the pointer on Glance');
  await page.mouse.move(2, 2);
  await runs('the pointer left');
  await trigger.focus();
  await holds('focus on Glance');
  await trigger.blur();
  await runs('focus left');

  await stage(page).hover({ position: { x: 20, y: 20 } });
  await holds('the pointer on the stage');
  await page.mouse.move(2, 2);
  await runs('the pointer left the stage');

  await page.keyboard.press('Control+k');
  await holds('the command palette');
  await page.keyboard.press('Escape');
  await runs('the palette closed');

  await page.keyboard.press('g');
  await expect(page.getByRole('dialog', { name: 'Glance personal assistant' })).toBeVisible();
  await holds('its own panel');
  await page.keyboard.press('Escape');
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await runs('the panel closed');

  // Still motion reaches Glance on the Grid face too, where there is no Orbit stage to report it.
  await page.getByRole('button', { name: 'Grid', exact: true }).first().click();
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.mouse.move(2, 2);
  await runs('switching to Grid');
  await page.keyboard.press('Control+k');
  await page.keyboard.type('still');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: 'Command palette' })).toHaveCount(0);
  await holds('Keep still');
});

test('ambient satellite drift runs while globe stays static until dragged, and freezes on Keep-still and pointer within stage', async ({
  page,
}) => {
  await open(page, '/', 'no-preference');

  // Ambient: satellites drift while the globe stays static unless the user drags it.
  await expect(stage(page)).toHaveAttribute('data-motion', 'ambient');
  const y0 = await yaw(page);
  const initial = await motionSample(page);
  await expect.poll(() => motionSample(page)).not.toBe(initial);
  expect(await yaw(page)).toBe(y0);

  // Pointer within the stage freezes satellite drift (ADR-0014), leaving thaws it.
  const box = await stage(page).boundingBox();
  if (!box) throw new Error('no stage');
  await page.mouse.move(box.x + 8, box.y + box.height - 8);
  await expect(stage(page)).toHaveAttribute('data-motion', 'frozen');
  const held = await motionSample(page);
  await page.waitForTimeout(500);
  expect(await motionSample(page)).toBe(held);

  // Dragging the globe explicitly rotates it under user control.
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.36);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.62, box.y + box.height * 0.36, { steps: 6 });
  await page.mouse.up();
  await expect.poll(() => yaw(page)).not.toBe(y0);

  await page.mouse.move(2, 2);
  await expect(stage(page)).toHaveAttribute('data-motion', 'ambient');

  // Keep-still (Tune → Still motion) freezes it with the pointer elsewhere.
  await page.keyboard.press('t');
  const tune = page.getByRole('dialog');
  await expect(tune).toBeVisible();
  await tune.getByRole('button', { name: 'Still motion: Off' }).click();
  await expect(tune.getByRole('button', { name: 'Still motion: On' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.mouse.move(2, 2);
  await expect(stage(page)).toHaveAttribute('data-motion', 'frozen');

  const still = await motionSample(page);
  await page.waitForTimeout(500);
  expect(await motionSample(page)).toBe(still);
  await expectCleanAxe(page, '/ (keep still)');
});

/** Discs × pills whose boxes intersect right now, as `${widget id}×${pill text}`. */
const satelliteOverlaps = (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    const discs = [...document.querySelectorAll('.df-orb-node')].map((b) => ({
      id: b.getAttribute('data-widget-id'),
      r: b.getBoundingClientRect(),
    }));
    const pills = [...document.querySelectorAll('.df-sat-link')].map((a) => ({
      id: a.textContent,
      r: a.getBoundingClientRect(),
    }));
    const hit = (a: DOMRect, b: DOMRect): boolean =>
      a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
    return discs.flatMap((d) => pills.filter((p) => hit(d.r, p.r)).map((p) => `${d.id}×${p.id}`));
  });

/** Sweep step, ms of fake time: the faster ring's pills move ~5 px per step. */
const DRIFT_STEP_MS = 250;
/** Every this many ms of the sweep, axe checks that no pill crowds another target (2.5.8). */
const DRIFT_AXE_EVERY_MS = 3000;

/**
 * Pause the running fake clock just ahead of the page's own time. `pauseAt` refuses a time already
 * passed, and a slow runner can pass it between reading the clock and pausing, so read again and
 * aim further ahead until it holds.
 */
async function pauseClock(page: Page): Promise<void> {
  let pauseLeadMs = DRIFT_STEP_MS;
  await expect(async () => {
    const now = await page.evaluate(() => Date.now());
    const target = now + pauseLeadMs;
    pauseLeadMs *= 2;
    await page.clock.pauseAt(target);
  }).toPass({ intervals: [0], timeout: 15_000 });
}

/**
 * axe target-size at the current phase. axe schedules its own timers, so the fake clock runs while
 * it does and pauses again after.
 */
async function targetSizeViolations(page: Page): Promise<string[]> {
  await page.clock.resume();
  const results = await new AxeBuilder({ page }).withRules(['target-size']).analyze();
  await pauseClock(page);
  return results.violations.flatMap((v) => v.nodes.map((n) => `${v.id} ${n.target.join(' ')}`));
}

// The drift phase is the stage's accumulated unfrozen time since mount, so real-time sampling only
// saw whatever phases the boot happened to land on. Pause the fake clock and step it through one
// slot period: every pill moves onto its neighbour's starting slot, so between them the pills pass
// over every angle of both ellipses, deterministically. (Every pill at every phase is the
// property test in orbitLayout.test.ts; a full 140 s turn here repaints the globe ~8 400 times.)
for (const path of ['/orbit', '/'] as const) {
  test(`drifting satellites never cover an interest node (${path}, swept drift)`, async ({
    page,
  }) => {
    // Each step repaints the globe in software: about 2.2 minutes on a two-core CI runner.
    test.setTimeout(process.env['CI'] ? 300_000 : 90_000);
    await open(page, path, 'no-preference');
    await expect(stage(page)).toHaveAttribute('data-motion', 'ambient');
    await expect(page.locator('.df-sat-link').first()).toBeAttached();
    const count = await page.locator('.df-sat-link').count();
    const sweepMs = satelliteSlotPeriodMs(count);

    await pauseClock(page);
    const y0 = await yaw(page);
    const satsBefore = await motionSample(page);
    const overlaps: string[] = [];
    const crowded: string[] = [];
    for (let t = 0; t <= sweepMs + DRIFT_STEP_MS; t += DRIFT_STEP_MS) {
      for (const hit of await satelliteOverlaps(page)) overlaps.push(`${t}ms ${hit}`);
      if (t % DRIFT_AXE_EVERY_MS === 0) {
        for (const v of await targetSizeViolations(page)) crowded.push(`${t}ms ${v}`);
      }
      await page.clock.runFor(DRIFT_STEP_MS);
    }
    // The sweep really drove satellite drift while keeping Earth static until dragged.
    await expect(stage(page)).toHaveAttribute('data-motion', 'ambient');
    expect(await motionSample(page)).not.toBe(satsBefore);
    expect(await yaw(page)).toBe(y0);
    expect(overlaps).toEqual([]);
    // Clearing the nodes must not crowd the two satellite rings into each other.
    expect(crowded).toEqual([]);
    // axe schedules its own timers; a paused fake clock would starve it.
    await page.clock.resume();
    await expectCleanAxe(page, `${path} (drifting)`);
  });
}

test('on a short window the stage never slides under the Orbit/Grid switch', async ({ page }) => {
  await open(page, '/', 'reduce');
  for (const viewport of [
    { width: 1280, height: 800 },
    { width: 640, height: 800 },
  ]) {
    await page.setViewportSize(viewport);
    await expect
      .poll(async () => {
        const orbit = await stage(page).boundingBox();
        const toggle = await page.getByRole('group', { name: 'Board view' }).boundingBox();
        return orbit && toggle ? Math.round(toggle.y - (orbit.y + orbit.height)) : -1;
      })
      .toBeGreaterThanOrEqual(0);
  }
});

test('in fullscreen too, a click on an interest only shows it in the panel', async ({ page }) => {
  await stubNetwork(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Expand Orbit fullscreen' }).click();
  await expect(page.locator('.df-orbit-fs-rail.df-inspector-card')).toBeVisible();
  const node = page.locator('button.df-orb-node[data-widget-id="world"]');
  await node.click();
  await expect(node).toHaveAttribute('aria-current', 'true');
  await expect(page.locator('.df-inspector-card')).toContainText('World news');
  await expect(page.locator('dialog.df-spread')).toHaveCount(0);
});
