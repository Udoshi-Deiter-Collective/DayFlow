import { expect, type Locator, type Page, test } from '@playwright/test';
import { expectCleanAxe } from './fixtures/axe.js';
import { type FakeLive, fakeLive } from './fixtures/live.js';
import { addPage, openNotebook, row, saved, showTab, text } from './fixtures/notebook.js';

/** Tasks and notes by voice, with a stand-in for the microphone and for Gemini. */

const EMAIL = 'someone@example.com';
const drawer = (page: Page): Locator =>
  page.getByRole('dialog', { name: 'Glance personal assistant' });
const panel = (page: Page, kind: 'task' | 'note'): Locator =>
  drawer(page).getByRole('region', { name: `Dictating a ${kind}` });
const toasts = (page: Page): Locator => page.locator('.df-ws-toast');
const micLive = (page: Page): Promise<boolean> =>
  page.evaluate(() => {
    const stream = (window as { testMicrophone?: MediaStream }).testMicrophone;
    return stream?.getTracks().some((t) => t.readyState === 'live') ?? false;
  });
const call = (live: FakeLive, name: string, args: object): void =>
  live.send({ toolCall: { functionCalls: [{ id: name, name, args }] } });
const answer = (live: FakeLive): unknown =>
  live.sent.flatMap((m) => (m['toolResponse'] ? [m['toolResponse']] : [])).at(-1);

test('a task is dictated from the Tasks tab, shown while it is said, saved, and undone', async ({
  page,
}) => {
  await openNotebook(page, { email: EMAIL });
  const live = await fakeLive(page);
  await showTab(page, 'Tasks');
  await page.getByRole('button', { name: 'All', exact: true }).last().click();
  expect(await micLive(page)).toBe(false);
  await page.getByRole('button', { name: 'Can I help with a task?', exact: true }).click();
  await expect(panel(page, 'task')).toContainText('Say what needs doing');
  await expect.poll(() => micLive(page)).toBe(true);

  const { setup } = live.sent[0] as { setup: { tools: { functionDeclarations: object[] }[] } };
  expect(JSON.stringify(setup.tools)).toContain('save_task');
  expect(live.asked[0]).toContain('DICTATION MODE');
  await expect.poll(() => JSON.stringify(live.sent.at(-1))).toContain('{"realtimeInput":{"audio"');

  live.send({ serverContent: { inputTranscription: { text: 'Call the lab tomorrow at three' } } });
  await expect(panel(page, 'task')).toContainText('Call the lab tomorrow at three');
  await expectCleanAxe(page, 'dictating a task');

  call(live, 'save_task', { title: 'Call the lab', due: '2099-06-19 15:00', priority: 'high' });
  await expect(panel(page, 'task').getByRole('list', { name: 'Saved' })).toContainText(
    'Call the lab',
  );
  const hub = page.getByRole('region', { name: 'Tasks', exact: true });
  await expect(hub.getByText('Call the lab')).toBeVisible();
  expect(answer(live)).toMatchObject({ functionResponses: [{ response: { ok: true } }] });

  // Anything but adding is refused.
  call(live, 'delete_task', { title: 'Call the lab' });
  await expect.poll(() => JSON.stringify(answer(live))).toContain('disallowed_in_voice');

  await toasts(page).getByRole('button', { name: 'Undo: Task saved' }).click();
  await expect(hub.getByText('Call the lab')).toHaveCount(0);
  await expect(panel(page, 'task')).toBeVisible(); // Undo does not hang up.
  await page.keyboard.press('Escape');
  await expect.poll(() => micLive(page)).toBe(false);
});

test('a note is saved as a new page, more is added to it, and only that is undone', async ({
  page,
}) => {
  await openNotebook(page, { email: EMAIL });
  const live = await fakeLive(page);
  await addPage(page, 'Older page');
  await page.getByRole('button', { name: /^Ask Glance/ }).click();
  await expect(panel(page, 'note')).toContainText('Say your note');
  call(live, 'save_note', { title: 'Garden', text: 'New soil, um, before the roses.' });
  await expect(row(page, 'Garden')).toBeVisible();
  await expect(text(page)).toHaveText('New soil, um, before the roses.');
  await saved(page);

  call(live, 'add_to_open_page', { text: 'And a new hose.' });
  await expect(text(page)).toContainText('And a new hose.');
  await saved(page);
  await toasts(page).getByRole('button', { name: 'Undo: Added to the open page' }).click();
  await expect(text(page)).toHaveText('New soil, um, before the roses.');
  await toasts(page).getByRole('button', { name: 'Undo: Note saved' }).click();
  await expect(row(page, 'Garden')).toHaveCount(0);
  await expect(row(page, 'Older page')).toBeVisible();
});

test('without a microphone it says why and leads to typing', async ({ page }) => {
  await openNotebook(page, { email: EMAIL });
  await fakeLive(page, { microphone: 'blocked' });
  await showTab(page, 'Tasks');
  await page.getByRole('button', { name: /^Ask Glance/ }).click();
  await expect(toasts(page).filter({ hasText: 'The microphone is blocked' })).toBeVisible();
  await expect(page.getByLabel('Add a task')).toBeFocused();
  await toasts(page)
    .getByRole('button', { name: /^Open Glance/ })
    .click();
  await expect(drawer(page)).toBeVisible();
});

test('signed out it says so, and at 320 px the offer covers no button for good', async ({
  page,
}) => {
  await openNotebook(page, { width: 320 });
  const live = await fakeLive(page);
  await showTab(page, 'Tasks');
  const offer = page.getByRole('button', { name: 'Can I help with a task?', exact: true });
  await expect(offer).toBeVisible();
  const box = await offer.boundingBox();
  expect(box?.x ?? -1).toBeGreaterThanOrEqual(0);
  await expectCleanAxe(page, 'Tasks with the offer at 320 px');
  await offer.click();
  await expect(toasts(page).filter({ hasText: 'Sign in to dictate' })).toBeVisible();
  await expect(page.getByLabel('Add a task')).toBeFocused();
  expect(live.asked).toEqual([]);
});
