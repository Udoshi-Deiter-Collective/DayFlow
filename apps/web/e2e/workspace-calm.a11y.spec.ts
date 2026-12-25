import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, type Locator, type Page, test } from '@playwright/test';
import { expectCleanAxe } from './fixtures/axe.js';
import { advanceTicks, installClock } from './fixtures/clock.js';
import { FIXED_NOW_MS, stubNetwork } from './fixtures/routes.js';

/**
 * 05-23 calm guarantees (BOARD-08, BOARD-09, BOARD-05 layout undo), guest mode, network-stubbed,
 * on the live engine:
 * - the first engine reorder is narrated in place once per profile, with [Why?] and [Keep it still];
 * - after that, a reorder leaves a quiet "Board updated · Undo" chip, and Undo restores the prior
 *   In-orbit order (and the restored order holds);
 * - "Keep my layout still" caps the board at one move an hour and freezes ambient motion;
 * - under reduced motion nothing transitions on a reorder.
 *
 * Reorders come from the real engine: on a fresh profile the first poll's new NASA items move the
 * Space & science sample within the first ticks, and a "desk spike" (a second /alpha/news payload
 * with a burst of new stories on one desk, served after Refresh) moves that desk to the top.
 */

/** One fake-clock step: at least one engine tick whether the cadence is active (30 s) or idle (60 s). */
const STEP_MS = 60_000;

interface NewsGroup {
  readonly topic: string;
  readonly entries: readonly { title: string; url: string; date: number }[];
}

const BASE_NEWS = JSON.parse(
  readFileSync(fileURLToPath(new URL('./fixtures/news-groups.json', import.meta.url)), 'utf8'),
) as readonly NewsGroup[];

/** The base payload plus `count` brand-new stories on one desk (unique URLs, so they ingest). */
const deskSpike = (topic: string, tag: string, count = 12): readonly NewsGroup[] =>
  BASE_NEWS.map((g) =>
    g.topic !== topic
      ? g
      : {
          ...g,
          entries: [
            ...Array.from({ length: count }, (_, i) => ({
              title: `${topic} burst ${tag} ${i + 1}`,
              url: `https://example.org/${topic}/burst-${tag}-${i + 1}`,
              date: FIXED_NOW_MS + 60_000 - i * 60_000,
            })),
            ...g.entries,
          ],
        },
  );

interface NewsServer {
  serve(payload: readonly NewsGroup[]): void;
}

async function openWorkspace(
  page: Page,
  reducedMotion: 'reduce' | 'no-preference' = 'reduce',
): Promise<NewsServer> {
  let payload: readonly NewsGroup[] = BASE_NEWS;
  await installClock(page);
  await stubNetwork(page);
  // Registered after stubNetwork, so it wins: the payload can change between refreshes.
  await page.route('**/alpha/news**', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(payload) }),
  );
  await page.emulateMedia({ reducedMotion });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/', { waitUntil: 'networkidle' });
  await expectEngineLive(page);
  return {
    serve: (next) => {
      payload = next;
    },
  };
}

async function expectEngineLive(page: Page): Promise<void> {
  await expect(page.locator('main#df-ws-main')).toHaveAttribute(
    'data-engine-status',
    /^(live|follower)$/,
    { timeout: 20_000 },
  );
  await expect(inOrbitRows(page).first()).toBeVisible();
  // The pointer over the board (or focus inside it) holds every reorder (focus lock).
  await page.mouse.move(2, 2);
}

const narration = (page: Page): Locator =>
  page.getByRole('note', { name: 'Your board reordered itself' });
const chip = (page: Page): Locator => page.getByRole('button', { name: 'Board updated · Undo' });
const inOrbitRows = (page: Page): Locator =>
  page.getByRole('complementary', { name: 'In orbit ranked list' }).locator('.df-headline-row');
const stage = (page: Page): Locator => page.locator('.df-orbit-stage');
const spread = (page: Page): Locator => page.locator('dialog.df-spread');

const inOrbitOrder = (page: Page): Promise<string[]> =>
  page.evaluate(() =>
    [
      ...document.querySelectorAll<HTMLElement>(
        '[aria-label="In orbit ranked list"] .df-headline-row strong',
      ),
    ].map((name) => (name.textContent ?? '').replace(/^★\s*/, '').trim()),
  );

const engineVersion = (page: Page): Promise<string | null> =>
  page.locator('main#df-ws-main').getAttribute('data-engine-version');

/** One clock step, then wait for the worker's snapshot (the tick itself is async). */
async function tick(page: Page): Promise<void> {
  const before = await engineVersion(page);
  await advanceTicks(page, STEP_MS);
  await expect
    .poll(() => engineVersion(page), { timeout: 5_000 })
    .not.toBe(before)
    .catch(() => {
      // A step with no tick (the cadence was rescheduled by an ingest); the next step catches up.
    });
}

/**
 * Step the clock until `ready` holds (at most `maxTicks` steps), recording the In-orbit order
 * seen before each step. Returns the order on screen just before the step that made it true.
 */
async function tickUntil(
  page: Page,
  ready: () => Promise<boolean>,
  maxTicks = 16,
): Promise<string[]> {
  const seen: string[] = [];
  for (let i = 0; i < maxTicks; i += 1) {
    const before = await inOrbitOrder(page);
    seen.push(`${await engineVersion(page)}: ${before.join(' | ')}`);
    await tick(page);
    if (await ready()) return before;
  }
  throw new Error(`condition not met within ${maxTicks} engine ticks:\n${seen.join('\n')}`);
}

/** Load the new desk payload through the header's Refresh, keeping the pointer off the board. */
/**
 * Load a new desk payload through the header's Refresh (pointer kept off the board), then step the
 * clock in 1 s increments past the feed bridge's 2 s debounce until the engine ticks on the ingest,
 * so the burst is scored while it is still new.
 */
async function refreshWith(page: Page, news: NewsServer, payload: readonly NewsGroup[]) {
  news.serve(payload);
  const fetched = page.waitForResponse((r) => r.url().includes('/alpha/news'));
  await page.getByRole('button', { name: 'Refresh live feeds' }).click();
  await fetched;
  await page.mouse.move(2, 2);
  const before = await engineVersion(page);
  await expect
    .poll(
      async () => {
        await advanceTicks(page, 1_000);
        return engineVersion(page);
      },
      { timeout: 15_000 },
    )
    .not.toBe(before);
}

/**
 * The fresh profile's first engine reorder: either the first poll's new items move a Watch on
 * their own, or a burst on the World desk does. Resolves once the narration is on screen.
 */
async function firstReorder(page: Page, news: NewsServer): Promise<void> {
  await tick(page);
  if (await narration(page).isVisible()) return;
  await refreshWith(page, news, deskSpike('world', 'first'));
  if (await narration(page).isVisible()) return;
  await tickUntil(page, () => narration(page).isVisible(), 8);
}

/** Record the In-orbit order at every engine version from now on (MutationObserver in-page). */
async function recordOrders(page: Page): Promise<() => Promise<string[][]>> {
  await page.evaluate(() => {
    const w = window as unknown as { __dfOrders: string[][] };
    const read = (): string[] =>
      [
        ...document.querySelectorAll<HTMLElement>(
          '[aria-label="In orbit ranked list"] .df-headline-row strong',
        ),
      ].map((name) => (name.textContent ?? '').replace(/^★\s*/, '').trim());
    w.__dfOrders = [read()];
    const main = document.querySelector('main#df-ws-main');
    if (!main) throw new Error('no board root');
    new MutationObserver(() => w.__dfOrders.push(read())).observe(main, {
      attributes: true,
      attributeFilter: ['data-engine-version'],
    });
  });
  return () => page.evaluate(() => (window as unknown as { __dfOrders: string[][] }).__dfOrders);
}

/** Let two animation frames run, so the stage has placed its nodes for the current layout. */
const nextFrames = (page: Page): Promise<void> =>
  page.evaluate(
    () =>
      new Promise<void>((done) => {
        requestAnimationFrame(() => requestAnimationFrame(() => done()));
      }),
  );

/**
 * axe on a board that holds still. A reorder changes the node sizes and the stage height at once,
 * and the nodes move on the next frame, before it paints; axe can measure the moment in between. So
 * a scan counts only if no engine version landed during it. On a settled board every finding fails.
 */
async function expectCleanAxeAtRest(page: Page, label: string): Promise<void> {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const before = await engineVersion(page);
    await nextFrames(page);
    const failure = await expectCleanAxe(page, label).then(
      () => null,
      (error: unknown) => error,
    );
    if (failure === null) return;
    if ((await engineVersion(page)) === before) throw failure;
  }
  throw new Error(`the board never held still for axe on ${label}`);
}

/** The Watch whose In-orbit position changed most between two orders (ties: the earlier one). */
const biggestMover = (before: readonly string[], after: readonly string[]): string => {
  let best = '';
  let bestDelta = 0;
  after.forEach((name, to) => {
    const delta = Math.abs(before.indexOf(name) - to);
    if (delta > bestDelta) {
      best = name;
      bestDelta = delta;
    }
  });
  return best;
};

const countReorders = (orders: readonly string[][]): number =>
  orders.slice(1).filter((o, i) => o.join('|') !== (orders[i] ?? []).join('|')).length;

test('the first engine reorder is narrated in place, and [Why?] opens the moved Watch', async ({
  page,
}) => {
  const news = await openWorkspace(page);
  await firstReorder(page, news);

  const note = narration(page);
  await expect(note).toContainText(/^Your board reordered itself: .+ moved (up|down)/);
  await expect(note.getByRole('button', { name: 'Why?' })).toBeVisible();
  await expect(note.getByRole('button', { name: 'Keep it still' })).toBeVisible();
  await expect(note.getByRole('button', { name: 'Got it' })).toBeVisible();
  // Not a live region (ticks are never announced), and before the stage in DOM/Tab order.
  await expect(note).not.toHaveAttribute('aria-live', /.*/);
  const beforeStage = await page.evaluate(() => {
    const n = document.querySelector('.df-narration');
    const s = document.querySelector('.df-orbit-stage');
    return n !== null && s !== null && (n.compareDocumentPosition(s) & 4) !== 0;
  });
  expect(beforeStage).toBe(true);
  await expectCleanAxeAtRest(page, '/ (first-reflow narration)');

  // The narration names the Watch it is about; [Why?] opens that Watch's spread. A later reorder
  // may rewrite the note at any moment, so take the sentence as it stands when the click lands.
  await page.evaluate(() => {
    const read = (): string => document.querySelector('.df-narration__text')?.textContent ?? '';
    const keep = (): void => document.body.setAttribute('data-e2e-narration', read());
    document.addEventListener('click', keep, { capture: true, once: true });
  });
  await note.getByRole('button', { name: 'Why?' }).click();
  const text = (await page.locator('body').getAttribute('data-e2e-narration')) ?? '';
  const name = /^Your board reordered itself: (.+?) moved (up|down)/.exec(text)?.[1] ?? '';
  expect(name).not.toBe('');
  await expect(spread(page)).toBeVisible();
  await expect(spread(page).getByRole('heading', { level: 2 })).toHaveText(name);
  await expect(spread(page).locator('.df-spread__why')).toBeVisible();
  await expect(narration(page)).toHaveCount(0);
});

test('on a phone the narration has the width of the stage, and covers none of its buttons', async ({
  page,
}) => {
  test.setTimeout(90_000);
  const news = await openWorkspace(page);
  await firstReorder(page, news);
  await page.setViewportSize({ width: 390, height: 844 });
  const note = narration(page);
  await note.scrollIntoViewIfNeeded();
  const box = await note.boundingBox();
  expect(box?.width ?? 0).toBeGreaterThan(280);
  // Nothing lies over it, such as Glance's robot or greeting.
  const covered = await note.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return [0.05, 0.5, 0.95]
      .flatMap((x) =>
        [0.1, 0.5, 0.9].map((y) =>
          document.elementFromPoint(r.x + r.width * x, r.y + r.height * y),
        ),
      )
      .filter((top) => !el.contains(top)).length;
  });
  expect(covered).toBe(0);
  for (const name of ['Why?', 'Keep it still', 'Got it']) {
    await note.getByRole('button', { name }).click({ trial: true });
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
});

test('narration shows once per profile; later reorders get a chip whose Undo restores the order', async ({
  page,
}) => {
  test.setTimeout(90_000);
  const news = await openWorkspace(page);
  await firstReorder(page, news);
  await narration(page).getByRole('button', { name: 'Got it' }).click();
  await expect(narration(page)).toHaveCount(0);

  // Reload: the flag is in the store (app_kv), so the board never narrates again. The burst goes
  // in straight away, while the fresh engine still has its move budget (3 an hour): the next
  // reorder must come as a quiet chip, not a narration.
  await page.waitForTimeout(750);
  await page.reload({ waitUntil: 'networkidle' });
  await expectEngineLive(page);
  await expect(narration(page)).toHaveCount(0);
  let prior = await inOrbitOrder(page);
  await refreshWith(page, news, deskSpike('social', 'a'));
  await page.waitForTimeout(300);
  if (!(await chip(page).isVisible())) {
    prior = await tickUntil(page, () => chip(page).isVisible());
  }
  await expect(narration(page)).toHaveCount(0);
  const reordered = await inOrbitOrder(page);
  expect(reordered).not.toEqual(prior);
  await expect(chip(page)).toHaveAttribute('data-action', 'board:undo-reflow');
  await expectCleanAxe(page, '/ (Board updated chip)');

  await chip(page).click();
  await expect(chip(page)).toHaveCount(0);
  await expect(page.getByText('Restored the previous board layout')).toBeVisible();
  await expect
    .poll(async () => {
      await advanceTicks(page, 1_000);
      return inOrbitOrder(page);
    })
    .toEqual(prior);
  // The restored order holds although the burst is still there.
  for (let i = 0; i < 4; i += 1) await tick(page);
  expect(await inOrbitOrder(page)).toEqual(prior);

  // Layout history (DF-047): the reorder and its undo are both in the moved Watch's History.
  const movedName = biggestMover(prior, reordered);
  const movedId = await page.evaluate(
    (name) =>
      [...document.querySelectorAll<HTMLElement>('button.df-orb-node[data-widget-id]')]
        // Node names read "3. Culture, …": rank, then the Watch's name.
        .find((b) => (b.getAttribute('aria-label') ?? '').replace(/^\d+\.\s*/, '').startsWith(name))
        ?.getAttribute('data-widget-id') ?? '',
    movedName,
  );
  expect(movedId).not.toBe('');
  await page.locator(`button.df-orb-node[data-widget-id="${movedId}"]`).press('Enter');
  await expect(spread(page).getByRole('heading', { level: 2 })).toHaveText(movedName);
  const history = spread(page).locator('.df-spread__history-row');
  await expect(history.filter({ hasText: 'Layout restored' })).toHaveCount(1, { timeout: 10_000 });
  await expect(history.filter({ hasText: 'Moved by the board' }).first()).toBeVisible();
});

test('Keep it still: one move an hour at most through three bursts, and ambient motion frozen', async ({
  page,
}) => {
  test.setTimeout(150_000);
  const news = await openWorkspace(page, 'no-preference');
  await expect(stage(page)).toHaveAttribute('data-motion', 'ambient');
  await firstReorder(page, news);
  await narration(page).getByRole('button', { name: 'Keep it still' }).click();
  await expect(narration(page)).toHaveCount(0);
  await expect(page.getByText('Layout held still')).toBeVisible();
  await page.mouse.move(2, 2);
  await expect(stage(page)).toHaveAttribute('data-motion', 'frozen');

  // A fresh engine (empty move window); Keep-still is part of the saved profile.
  await page.waitForTimeout(750);
  await page.reload({ waitUntil: 'networkidle' });
  await expectEngineLive(page);
  await expect(stage(page)).toHaveAttribute('data-motion', 'frozen');
  const orders = await recordOrders(page);

  // Three desk bursts inside one hour (3 x 18 one-minute steps, plus the ingest ticks).
  for (const [topic, tag] of [
    ['social', 'k1'],
    ['culture', 'k2'],
    ['tech', 'k3'],
  ] as const) {
    await refreshWith(page, news, deskSpike(topic, tag));
    for (let i = 0; i < 18; i += 1) await tick(page);
  }
  await page.waitForTimeout(300);
  const seen = await orders();
  expect(seen.length).toBeGreaterThan(40);
  expect(countReorders(seen)).toBeLessThanOrEqual(1);
  await expect(stage(page)).toHaveAttribute('data-motion', 'frozen');
});

test('reduced motion: nothing transitions on a reorder, and the narration is axe-clean', async ({
  page,
}) => {
  const news = await openWorkspace(page, 'reduce');
  await page
    .getByRole('group', { name: 'Board view' })
    .getByRole('button', { name: 'Grid' })
    .click();
  await expect(page.locator('.df-tile').first()).toBeVisible();
  await page.mouse.move(2, 2);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());

  await firstReorder(page, news);
  const motion = await page.evaluate(() => {
    const zero = (v: string): boolean => v.split(',').every((d) => Number.parseFloat(d) === 0);
    const tiles = [...document.querySelectorAll<HTMLElement>('.df-tile')];
    const narr = document.querySelector<HTMLElement>('.df-narration');
    return {
      tiles: tiles.length,
      moving: tiles.filter((t) => !zero(getComputedStyle(t).transitionDuration)).length,
      narration: narr === null ? -1 : narr.getAnimations({ subtree: true }).length,
      narrationTransition: narr === null ? '' : getComputedStyle(narr).transitionDuration,
    };
  });
  expect(motion.tiles).toBeGreaterThan(0);
  expect(motion.moving).toBe(0);
  expect(motion.narration).toBe(0);
  expect(Number.parseFloat(motion.narrationTransition)).toBe(0);
  await expectCleanAxe(page, '/ grid (narration, reduced motion)');
});
