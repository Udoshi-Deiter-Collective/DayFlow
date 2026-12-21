import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, type Locator, type Page, test } from '@playwright/test';
import { expectCleanAxe } from './fixtures/axe.js';
import { advanceTicks, installClock } from './fixtures/clock.js';
import { FIXED_NOW_MS, stubNetwork } from './fixtures/routes.js';

/**
 * 05-26: the L2 Tuning Studio (TUNE-03) and D-17's single History card. Guest mode, network
 * stubbed, clock pinned, live engine:
 * - a chronotype window persists across a reload, and an overlapping one is refused inline;
 * - the Sensory Governor's Still freezes the Orbit's ambient motion and writes core sensory;
 * - History lists a board reorder, a tuning change and a pin together, newest first, and Undo on
 *   the pin unpins it and marks the row "(undone)";
 * - the rapid-triage switch is the single-key preference (J stops and starts working);
 * - the exported code is the core `DF-TUNE-v1:{` format and re-imports cleanly.
 */

const CORE_MIRROR_KEY = 'df_tuning_core_v1';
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

async function start(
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
  await expect(page.getByRole('navigation', { name: 'Workspace views' })).toBeVisible();
  await expect(page.locator('.df-ws-context-chip--engine')).toHaveAttribute(
    'data-engine-status',
    /^(live|follower)$/,
    { timeout: 20_000 },
  );
  await expect(rows(page).first()).toBeVisible();
  // The pointer over the board holds every reorder (focus lock).
  await page.mouse.move(2, 2);
}

const board = (page: Page): Locator => page.getByRole('dialog', { name: 'Tune board' });
const studio = (page: Page): Locator => board(page).locator('[data-tune-panel="studio"]');
const modes = (page: Page): Locator =>
  board(page).getByRole('group', { name: 'Tuning disclosure mode' });
const palette = (page: Page): Locator => page.getByRole('dialog', { name: 'Command palette' });
const history = (page: Page): Locator => board(page).locator('[data-history-count]');
const historyRows = (page: Page): Locator => history(page).locator('li.df-history-row');
const rail = (page: Page): Locator =>
  page.getByRole('complementary', { name: 'In orbit ranked list' });
const rows = (page: Page): Locator => rail(page).locator('.df-headline-row');
const currentRow = (page: Page): Locator => rail(page).locator('.df-headline-row.current');
const stage = (page: Page): Locator => page.locator('.df-orbit-stage');
const narration = (page: Page): Locator =>
  page.getByRole('note', { name: 'Your board reordered itself' });
const toast = (page: Page, text: string): Locator =>
  page.getByRole('list', { name: 'Notifications' }).getByRole('listitem').filter({ hasText: text });

async function rowName(row: Locator): Promise<string> {
  return (await row.locator('strong').innerText()).replace(/^★\s*/, '').trim();
}

async function runFromPalette(page: Page, query: string): Promise<void> {
  await page.keyboard.press('Control+k');
  await expect(palette(page)).toBeVisible();
  await palette(page).getByRole('combobox', { name: 'Search commands' }).fill(query);
  await page.keyboard.press('Enter');
  await expect(palette(page)).toHaveCount(0);
}

/** Open the Tune board from ⌘K (works with single keys off) and switch to Advanced. */
async function openStudio(page: Page): Promise<void> {
  await runFromPalette(page, 'Open Tune board');
  await expect(board(page)).toBeVisible();
  const advanced = modes(page).getByRole('button', { name: 'Advanced', exact: true });
  await advanced.click();
  await expect(advanced).toHaveAttribute('aria-pressed', 'true');
  await expect(studio(page)).toBeVisible();
}

async function closeBoard(page: Page): Promise<void> {
  await page.keyboard.press('Escape');
  await expect(board(page)).toHaveCount(0);
  await page.mouse.move(2, 2);
}

const readCore = async (page: Page): Promise<{ profile: Record<string, unknown> }> =>
  JSON.parse(
    (await page.evaluate((k) => window.localStorage.getItem(k), CORE_MIRROR_KEY)) ?? '{}',
  ) as { profile: Record<string, unknown> };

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

/** Serve a desk burst through Refresh, then step past the feed bridge's debounce until a tick. */
async function refreshWith(
  page: Page,
  news: NewsServer,
  payload: readonly NewsGroup[],
): Promise<void> {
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

/** The fresh profile's first engine reorder (narrated), as in the 05-23 calm spec. */
async function firstReorder(page: Page, news: NewsServer): Promise<void> {
  await tick(page);
  if (await narration(page).isVisible()) return;
  await refreshWith(page, news, deskSpike('world', 'studio'));
  for (let i = 0; i < 8 && !(await narration(page).isVisible()); i += 1) await tick(page);
  await expect(narration(page)).toBeVisible();
}

test('chronotype: a 07:00–09:00 Morning window persists; an overlapping window is refused inline', async ({
  page,
}) => {
  await start(page);
  await openStudio(page);
  const schedule = studio(page).locator('.df-tune-schedule');
  await expect(schedule).toContainText('No windows yet.');

  await schedule.getByRole('button', { name: 'Add a window' }).click();
  await schedule.getByRole('textbox', { name: 'Window 1 name' }).fill('Morning');
  await schedule
    .getByRole('combobox', { name: 'Window 1 starts' })
    .selectOption({ label: '07:00' });
  await schedule.getByRole('combobox', { name: 'Window 1 ends' }).selectOption({ label: '09:00' });
  await schedule
    .getByRole('combobox', { name: 'Window 1 preset' })
    .selectOption({ label: 'Focus' });
  await schedule.getByRole('button', { name: 'Save schedule' }).click();
  await expect(schedule.getByRole('status')).toHaveText('Schedule saved');
  await expect(history(page)).toContainText('Updated your daily schedule');
  // The plain-language summary reads the schedule back.
  await expect(studio(page).locator('[data-tune-summary="studio"]')).toContainText(
    'Morning 07:00–09:00 (Focus)',
  );
  await expectCleanAxe(page, 'Tuning Studio');

  // Persisted on the core profile: still there after a reload.
  await page.reload({ waitUntil: 'networkidle' });
  await expectEngineLive(page);
  await openStudio(page);
  const reloaded = studio(page).locator('.df-tune-schedule');
  await expect(reloaded.getByRole('textbox', { name: 'Window 1 name' })).toHaveValue('Morning');
  await expect(reloaded.getByRole('combobox', { name: 'Window 1 starts' })).toHaveValue('7');
  await expect(reloaded.getByRole('combobox', { name: 'Window 1 ends' })).toHaveValue('9');
  await expect(reloaded.getByRole('combobox', { name: 'Window 1 preset' })).toHaveValue('focus');

  // An overlapping window shows an inline error tied to its fields, and Save refuses it.
  await reloaded.getByRole('button', { name: 'Add a window' }).click();
  await reloaded
    .getByRole('combobox', { name: 'Window 2 starts' })
    .selectOption({ label: '08:00' });
  await reloaded.getByRole('combobox', { name: 'Window 2 ends' }).selectOption({ label: '10:00' });
  const start2 = reloaded.getByRole('combobox', { name: 'Window 2 starts' });
  await expect(start2).toHaveAttribute('aria-invalid', 'true');
  await expect(start2).toHaveAccessibleDescription(/Overlaps Morning \(07:00–09:00\)/);
  await reloaded.getByRole('button', { name: 'Save schedule' }).click();
  await expect(reloaded.getByRole('status')).toHaveText(
    'Fix the highlighted windows before saving',
  );
  const core = await readCore(page);
  expect(core.profile['schedule']).toHaveLength(1);
  await expectCleanAxe(page, 'Tuning Studio (schedule error)');
});

test('Sensory Governor: Still writes core sensory and freezes the Orbit; Standard lets it move', async ({
  page,
}) => {
  // Motion allowed, so 'reduced-motion' is not the reason the stage freezes.
  await start(page, 'no-preference');
  await expect(stage(page)).toHaveAttribute('data-motion', 'ambient');
  await openStudio(page);
  const governor = studio(page).getByRole('group', { name: 'Sensory Governor' });
  await expect(governor.getByRole('radio', { name: /^Standard/ })).toBeChecked();
  await governor.getByRole('radio', { name: /^Still/ }).check();
  await expect(governor.getByRole('radio', { name: /^Still/ })).toBeChecked();
  await expect(history(page)).toContainText('Keep my layout still');
  // The Tune chip and the core profile agree.
  await expect(studio(page).getByRole('button', { name: /Still motion: On/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  const attention = (await readCore(page)).profile['attention'] as Record<string, unknown>;
  expect(attention['sensory']).toBe('still');
  await expectCleanAxe(page, 'Tuning Studio (Still)');

  await closeBoard(page);
  await expect(stage(page)).toHaveAttribute('data-motion', 'frozen');

  await openStudio(page);
  await studio(page)
    .getByRole('group', { name: 'Sensory Governor' })
    .getByRole('radio', { name: /^Standard/ })
    .check();
  await expect(history(page)).toContainText('Let my layout move again');
  await closeBoard(page);
  await expect(stage(page)).toHaveAttribute('data-motion', 'ambient');
});

test('History: a reorder, a tuning change and a pin together, newest first; Undo unpins', async ({
  page,
}) => {
  const news = await start(page);
  await firstReorder(page, news);
  await narration(page).getByRole('button', { name: 'Got it' }).click();

  await runFromPalette(page, 'Reading depth: 10 minutes');
  const pinned = await rowName(currentRow(page));
  await runFromPalette(page, 'Pin or unpin focused watch');
  await expect(toast(page, `Pinned ${pinned}`)).toBeVisible();

  // ⌘K "Open tuning and board history" lands on the Studio's History card.
  await runFromPalette(page, 'Open tuning and board history');
  await expect(studio(page)).toBeVisible();
  await expect(board(page).getByRole('heading', { name: 'History', exact: true })).toBeFocused();

  const pinRow = historyRows(page).filter({ hasText: `Pinned ${pinned}` });
  const depthRow = historyRows(page).filter({ hasText: 'Reading depth: 10 minutes' });
  await expect(pinRow).toHaveCount(1, { timeout: 10_000 });
  await expect(depthRow).toHaveCount(1);
  // Newest first: the pin, then the tuning change; the board's reorder is older than both.
  await expect(historyRows(page).first()).toContainText(`Pinned ${pinned}`);
  await expect(historyRows(page).nth(1)).toContainText('Reading depth: 10 minutes');
  await expect(pinRow).toHaveAttribute('data-history-source', 'board');
  await expect(depthRow).toHaveAttribute('data-history-source', 'tuning');
  const sources = await historyRows(page).evaluateAll((els) =>
    els.map((el) => el.getAttribute('data-history-source')),
  );
  const layoutAt = sources.indexOf('layout');
  // The reorder may sit past the first page (mindful paging); page until it shows.
  if (layoutAt === -1) {
    await board(page)
      .getByRole('button', { name: /^Show \d+ more$/ })
      .click();
  }
  const reorder = historyRows(page).filter({ hasText: /^The board moved / });
  await expect(reorder.first()).toBeVisible({ timeout: 10_000 });
  await expect(reorder.first()).toHaveAttribute('data-history-source', 'layout');
  await expectCleanAxe(page, 'Tuning Studio (History)');

  // Undo on the pin unpins the Watch and marks the row undone; the undo is a row of its own.
  await pinRow.getByRole('button', { name: `Undo: Pinned ${pinned}` }).click();
  const undone = historyRows(page).filter({ hasText: `Pinned ${pinned} (undone)` });
  await expect(undone).toHaveCount(1, { timeout: 10_000 });
  await expect(undone).toHaveAttribute('data-history-undone', 'true');
  await expect(undone.getByRole('button')).toHaveCount(0);
  await expect(historyRows(page).first()).toContainText(`Undid: Pinned ${pinned}`);
  await closeBoard(page);
  await expect(
    rail(page).locator('.df-headline-row strong').filter({ hasText: pinned }),
  ).not.toContainText('★');
});

test('rapid keyboard triage: the switch is the single-key preference, and Shift+T opens quick tune', async ({
  page,
}) => {
  await start(page);
  // Shift+T opens the L0 popover; T alone opens the board.
  await page.keyboard.press('Shift+T');
  await expect(page.getByRole('dialog', { name: 'Quick tune' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Quick tune' })).toHaveCount(0);

  await openStudio(page);
  const triage = studio(page).getByRole('switch', { name: 'Rapid keyboard triage' });
  await expect(triage).toHaveAttribute('aria-checked', 'true');
  await triage.click();
  await expect(triage).toHaveAttribute('aria-checked', 'false');
  await expect(toast(page, 'Rapid keyboard triage is off')).toBeVisible();
  await expectCleanAxe(page, 'Tuning Studio (triage off)');
  await closeBoard(page);

  const first = await rowName(currentRow(page));
  await page.keyboard.press('j');
  await expect(currentRow(page)).toContainText(first);

  // ⌘K still works with single keys off; the switch follows the palette action.
  await runFromPalette(page, 'Rapid keyboard triage');
  await expect(toast(page, 'Rapid keyboard triage is on')).toBeVisible();
  const second = await rowName(rows(page).nth(1));
  await page.keyboard.press('j');
  await expect(currentRow(page)).toContainText(second);
  await openStudio(page);
  await expect(studio(page).getByRole('switch', { name: 'Rapid keyboard triage' })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  // The core profile mirrors the preference, with its reason in History.
  await expect(history(page)).toContainText('Rapid keyboard triage: on');
  const attention = (await readCore(page)).profile['attention'] as Record<string, unknown>;
  expect(attention['rapidKeyboardTriage']).toBe(true);
});

test('the portable code is the core DF-TUNE-v1:{ format and re-imports cleanly', async ({
  page,
}) => {
  await start(page);
  await openStudio(page);
  const code = studio(page).locator('code.df-tune-code');
  const original = await code.innerText();
  expect(original.startsWith('DF-TUNE-v1:{')).toBe(true);

  // Change the profile, then paste the earlier code back.
  await studio(page).getByRole('button', { name: '10m Deep', exact: true }).click();
  await expect(code).not.toHaveText(original);
  await studio(page)
    .getByRole('textbox', { name: 'Import DF-TUNE-v1 profile code' })
    .fill(original);
  await studio(page).getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(code).toHaveText(original);
  await expect(historyRows(page).first()).toContainText('Imported a tuning code');
  await expect(
    studio(page).getByRole('textbox', { name: 'Import DF-TUNE-v1 profile code' }),
  ).toHaveValue('');
  await expectCleanAxe(page, 'Tuning Studio (after import)');
});
