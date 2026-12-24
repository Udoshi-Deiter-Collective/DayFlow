import { expect, type Locator, type Page, test } from '@playwright/test';
import { expectCleanAxe } from './fixtures/axe.js';
import { stubNetwork } from './fixtures/routes.js';

/**
 * Reminders and due tasks in Command, against the real worker. The page clock is faked from the
 * real present, because the worker that stamps edits keeps real time.
 */

const HOUR = 3_600_000;
const tab = (page: Page): Locator => page.getByRole('region', { name: 'Tasks', exact: true });
const alerts = (page: Page): Locator =>
  page.getByRole('region', { name: 'Reminders', exact: true });
const surface = (page: Page, name: RegExp): Locator =>
  page.getByRole('group', { name: 'Hub workspace surface' }).getByRole('button', { name });

async function visit(page: Page, path = '/hub'): Promise<void> {
  await stubNetwork(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(path);
}

async function openTasks(page: Page): Promise<void> {
  await visit(page);
  await surface(page, /^Tasks/).click();
  await expect(tab(page)).toHaveAttribute('aria-busy', 'false', { timeout: 20_000 });
}

/** Add a task due in two hours that reminds when due. Returns after the reminder is stored. */
async function addWithReminder(page: Page, title: string): Promise<void> {
  const when = new Date(Date.now() + 2 * HOUR);
  const pad = (n: number): string => String(n).padStart(2, '0');
  const date = `${when.getFullYear()}-${pad(when.getMonth() + 1)}-${pad(when.getDate())}`;
  const input = page.getByRole('textbox', { name: 'Add a task' });
  await input.fill(title);
  await input.press('Enter');
  await expect(input).toHaveValue('');
  await tab(page).getByRole('row', { name: title }).click();
  const panel = page.getByRole('complementary', { name: 'Task details' });
  await panel.getByLabel('Due date').fill(date);
  await panel.getByLabel('Time').fill(`${pad(when.getHours())}:${pad(when.getMinutes())}`);
  await panel.getByRole('combobox', { name: 'Reminder' }).selectOption('0');
  await expect(panel.getByRole('combobox', { name: 'Reminder' })).toHaveValue('0');
  await page.keyboard.press('Escape');
}

test.use({ timezoneId: process.env['TZ'] ?? Intl.DateTimeFormat().resolvedOptions().timeZone });

test('a time set straight after the date keeps that date, and the other way round', async ({
  page,
}) => {
  await openTasks(page);
  const input = page.getByRole('textbox', { name: 'Add a task' });
  await input.fill('Call the lab');
  await input.press('Enter');
  await expect(input).toHaveValue('');
  const open = async (): Promise<void> => {
    // Today, the first view, does not list a task due later.
    await tab(page).getByRole('button', { name: /^All/ }).click();
    await tab(page).getByRole('row', { name: 'Call the lab' }).click();
  };
  const panel = page.getByRole('complementary', { name: 'Task details' });
  const inDays = (days: number): string => {
    const d = new Date(Date.now() + days * 24 * HOUR);
    const pad = (n: number): string => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  };
  // Both fields change within one task, before either save can come back.
  const setBoth = (first: readonly [string, string], second: readonly [string, string]) =>
    panel.evaluate(
      (el, edits) => {
        const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
        for (const [type, value] of edits) {
          const field = el.querySelector(`input[type="${type}"]`);
          setValue?.call(field, value);
          field?.dispatchEvent(new Event('input', { bubbles: true }));
        }
      },
      [first, second],
    );
  const expectSaved = async (date: string, time: string): Promise<void> => {
    await page.keyboard.press('Escape');
    await page.reload();
    await surface(page, /^Tasks/).click();
    await open();
    await expect(panel.getByLabel('Due date')).toHaveValue(date);
    await expect(panel.getByLabel('Time')).toHaveValue(time);
  };

  await open();
  await panel.getByLabel('Due date').fill(inDays(1));
  await expect(panel.getByLabel('Time')).toBeVisible();
  await setBoth(['date', inDays(3)], ['time', '14:30']);
  await expectSaved(inDays(3), '14:30');
  await setBoth(['time', '08:15'], ['date', inDays(5)]);
  await expectSaved(inDays(5), '08:15');
});

test('closing the details leaves focus where the user has already moved it', async ({ page }) => {
  await openTasks(page);
  await addWithReminder(page, 'Call the lab');
  // Late in the evening "in two hours" is tomorrow, which Today does not list.
  await tab(page).getByRole('button', { name: /^All/ }).click();
  const input = page.getByRole('textbox', { name: 'Add a task' });
  const row = tab(page).getByRole('row', { name: 'Call the lab' });
  const panel = page.getByRole('complementary', { name: 'Task details' });
  await row.click();
  await expect(panel).toBeVisible();
  // A slow frame, so the user gets to the next field first.
  await page.evaluate(() => {
    window.requestAnimationFrame = (fn) => window.setTimeout(() => fn(performance.now()), 400);
  });
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
  await input.focus();
  await page.waitForTimeout(700);
  await expect(input).toBeFocused();

  // With nowhere else to be, focus goes back to the row.
  await row.click();
  await expect(panel).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(row).toBeFocused();
});

test('a reminder alerts in one tab only, and can be snoozed and completed', async ({ context }) => {
  test.setTimeout(150_000);
  await context.clock.install({ time: Date.now() });
  const a = await context.newPage();
  await openTasks(a);
  await addWithReminder(a, 'Call the lab');
  const b = await context.newPage();
  await visit(b, '/');
  await expect(alerts(b)).toBeAttached({ timeout: 20_000 });

  await context.clock.fastForward(2 * HOUR + 60_000);
  const either = async (): Promise<number> =>
    (await alerts(a).getByText('Call the lab').count()) +
    (await alerts(b).getByText('Call the lab').count());
  await expect.poll(either).toBe(1);
  await context.clock.runFor(10_000);
  expect(await either()).toBe(1);

  const page = (await alerts(a).getByText('Call the lab').count()) === 1 ? a : b;
  await expectCleanAxe(page, 'reminder alert');
  await alerts(page).getByRole('button', { name: 'Snooze 10 min' }).click();
  await expect(alerts(page).getByText('Call the lab')).toHaveCount(0);
  await context.clock.fastForward(11 * 60_000);
  await expect.poll(either).toBe(1);

  const again = (await alerts(a).getByText('Call the lab').count()) === 1 ? a : b;
  await alerts(again).getByRole('button', { name: 'Complete' }).click();
  await expect.poll(either).toBe(0);
});

test('reminders missed while closed show as one summary that opens the task', async ({
  context,
}) => {
  test.setTimeout(150_000);
  await context.clock.install({ time: Date.now() });
  const first = await context.newPage();
  await openTasks(first);
  await addWithReminder(first, 'Refill prescription');
  await addWithReminder(first, 'Send the report');
  await first.close();

  await context.clock.fastForward(5 * HOUR);
  const page = await context.newPage();
  await visit(page, '/');
  const summary = alerts(page).getByText('2 reminders came up while you were away');
  await expect(summary).toBeVisible({ timeout: 20_000 });
  await expect(alerts(page).getByRole('article')).toHaveCount(1);

  await page.keyboard.press('p');
  await expect(alerts(page)).not.toContainText('Refill');
  await page.keyboard.press('p');
  await alerts(page).getByRole('button', { name: 'Send the report' }).click();
  const panel = page.getByRole('complementary', { name: 'Task details' });
  await expect(panel.getByRole('textbox', { name: 'Title' })).toHaveValue('Send the report');
});

test('a guest sees due tasks in Command and can complete one there', async ({ page }) => {
  await openTasks(page);
  const input = page.getByRole('textbox', { name: 'Add a task' });
  await input.fill('Pay rent 11:58pm');
  await input.press('Enter');
  await expect(input).toHaveValue('');
  await surface(page, /^Command/).click();

  const queue = page.getByRole('article', { name: 'Action queue' });
  await expect(page.getByRole('button', { name: /^Task: Pay rent, due at 11:58/ })).toBeVisible();
  await expectCleanAxe(page, 'Command with a task');
  await page.keyboard.press('p');
  await expect(queue).not.toContainText('Pay rent');
  await page.keyboard.press('p');

  await queue.getByRole('button', { name: 'Task: Pay rent' }).click();
  await queue.getByRole('button', { name: 'Open in Tasks' }).click();
  const panel = page.getByRole('complementary', { name: 'Task details' });
  await expect(panel.getByRole('textbox', { name: 'Title' })).toHaveValue('Pay rent');

  await surface(page, /^Command/).click();
  await queue.getByRole('button', { name: 'Task: Pay rent' }).click();
  await queue.getByRole('button', { name: 'Complete' }).click();
  await expect(page.getByRole('article', { name: 'Connect your Hub suites' })).toBeVisible();
  await page.getByRole('button', { name: 'Undo: Task completed' }).click();
  await expect(queue.getByRole('button', { name: 'Task: Pay rent' })).toBeVisible();
});
