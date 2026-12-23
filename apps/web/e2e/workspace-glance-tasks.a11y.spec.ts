import { expect, type Locator, type Page, test } from '@playwright/test';
import { expectCleanAxe } from './fixtures/axe.js';
import { openNotebook, showTab } from './fixtures/notebook.js';

/** Glance and Hub Tasks share one list, and Glance's old private tasks are carried over. */

const drawer = (page: Page): Locator =>
  page.getByRole('dialog', { name: 'Glance personal assistant' });

/** Glance shows each task in its tools and again in its live context panel; either will do. */
const listed = (page: Page, text: string): Locator => drawer(page).getByText(text).first();

const openTools = async (page: Page): Promise<void> => {
  await page.locator(':focus').evaluateAll((els) => {
    for (const el of els) (el as HTMLElement).blur(); // A focused field would take the letter.
  });
  await page.keyboard.press('g');
  await drawer(page)
    .getByRole('button', { name: /^Tools/ })
    .click();
};

test('old Glance tasks appear in Hub Tasks once, and edits go both ways', async ({ page }) => {
  const old = { v: 4, tasks: [{ id: 't1', text: 'Renew passport', done: false, createdAt: 1 }] };
  await page.addInitScript((blob) => {
    const key = 'df_alpha_glance_v1';
    if (localStorage.getItem(key) === null) localStorage.setItem(key, blob);
  }, JSON.stringify(old));
  await openNotebook(page);
  await showTab(page, 'Tasks');
  await openTools(page);
  await expect(listed(page, 'Renew passport')).toBeVisible();
  await drawer(page).getByRole('textbox', { name: 'New task' }).fill('Book a table');
  await page.keyboard.press('Enter');
  await expect(listed(page, 'Book a table')).toBeVisible();
  await expectCleanAxe(page, 'Glance tools with shared tasks');
  await listed(page, 'Renew passport').click();
  await page.reload();

  await showTab(page, 'Tasks');
  await page.getByRole('button', { name: 'All', exact: true }).last().click();
  const hub = page.getByRole('region', { name: 'Tasks', exact: true });
  await expect(hub.getByText('Book a table')).toBeVisible();
  await expect(hub.getByText('Renew passport')).toHaveCount(0);
  const kept = await page.evaluate(() => localStorage.getItem('df_alpha_glance_v1'));
  expect(JSON.parse(kept ?? '{}').tasks).toMatchObject([{ id: 't1', done: false }]);
});

test('the Privacy Curtain hides the shared tasks in Glance', async ({ page }) => {
  await openNotebook(page);
  await openTools(page);
  await drawer(page).getByRole('textbox', { name: 'New task' }).fill('Secret errand');
  await page.keyboard.press('Enter');
  await expect(listed(page, 'Secret errand')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.keyboard.press('p');
  await openTools(page);
  await expect(drawer(page).getByText('Tasks are hidden')).toBeVisible();
  await expect(drawer(page).getByText('Secret errand')).toHaveCount(0);
});

test('sync and the assistant only get tasks added in Glance', async ({ page }) => {
  await openNotebook(page, { email: 'someone@example.com' });
  await showTab(page, 'Tasks');
  await page.getByLabel('Add a task').fill('Hub only errand');
  await page.keyboard.press('Enter');
  const hub = page.getByRole('region', { name: 'Tasks', exact: true });
  await expect(hub.getByText('Hub only errand')).toBeVisible();

  const pushed: string[] = [];
  const asked: string[] = [];
  const phone = { id: 'task-phone', text: 'From my phone', done: false, createdAt: 5 };
  await page.route('**/v1/assistant/**', (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    if (pathname.endsWith('/status')) {
      return route.fulfill({ json: { enabled: true, provider: 'gemini', streaming: true } });
    }
    if (pathname.endsWith('/chat/stream')) {
      asked.push(request.postData() ?? '');
      const done = JSON.stringify({ reply: 'All set.', actions: [] });
      return route.fulfill({
        contentType: 'text/event-stream',
        body: `event: done\ndata: ${done}\n\n`,
      });
    }
    if (request.method() === 'PUT') pushed.push(request.postData() ?? '');
    return route.fulfill({
      json: { memory: { v: 4, tasks: [phone] }, revision: 'r1', updatedAt: null },
    });
  });

  await openTools(page);
  // Another device's task joins the shared list; this device's own list is all on screen.
  await expect(listed(page, 'From my phone')).toBeVisible();
  await expect(listed(page, 'Hub only errand')).toBeVisible();
  await drawer(page).getByRole('textbox', { name: 'New task' }).fill('Added in Glance');
  await page.keyboard.press('Enter');
  await expect(listed(page, 'Added in Glance')).toBeVisible();

  await drawer(page).getByRole('button', { name: 'Memory' }).click();
  await drawer(page).getByRole('button', { name: 'Sync Now' }).click();
  await expect.poll(() => pushed.length).toBe(1);
  const sent = JSON.parse(pushed[0] ?? '{}').memory.tasks as { id: string; text: string }[];
  expect(sent.map((t) => t.text).sort()).toEqual(['Added in Glance', 'From my phone']);
  expect(sent.find((t) => t.text === 'From my phone')?.id).toBe('task-phone');

  await drawer(page).getByRole('button', { name: /^Chat/ }).click();
  await drawer(page).getByRole('textbox', { name: 'Message Glance' }).fill('What is on my list?');
  await page.keyboard.press('Enter');
  await expect.poll(() => asked.length).toBe(1);
  expect(asked[0]).toContain('Added in Glance');
  expect(asked[0]).not.toContain('Hub only errand');
  expect(pushed.join()).not.toContain('Hub only errand');
});
