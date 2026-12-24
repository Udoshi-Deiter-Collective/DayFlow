import { readFile } from 'node:fs/promises';
import { expect, type Locator, type Page, test } from '@playwright/test';
import { expectCleanAxe } from './fixtures/axe.js';
import { addPage, openNotebook, row, saved, tab, text } from './fixtures/notebook.js';

/** Images and files on notebook pages, against the real worker and private file system. */

/** A 2 by 1 pixel PNG. */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAADUlEQVR4nGNQaDgARAAIZwLByNQeHwAAAABJRU5ErkJggg==',
  'base64',
);
const png = (name: string) => ({ name, mimeType: 'image/png', buffer: PNG });
const pdf = { name: 'labs.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1 test') };

type Upload = { name: string; mimeType: string; buffer: Buffer };
const attach = async (page: Page, ...files: Upload[]): Promise<void> => {
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Add image or file' }).click();
  await (await chooser).setFiles(files);
};
const picture = (page: Page, name: string): Locator => text(page).getByRole('img', { name });
const shown = (image: Locator): Promise<void> =>
  expect
    .poll(() => image.evaluate((el) => (el as HTMLImageElement).naturalWidth))
    .toBeGreaterThan(0);

/** Deliver files the way the browser does for a paste or a drop. */
const deliver = (
  page: Page,
  kind: 'paste' | 'drop',
  data: { readonly text?: string } = {},
): Promise<void> =>
  text(page).evaluate(
    (el, { base64, event, plain }) => {
      const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
      const transfer = new DataTransfer();
      transfer.items.add(new File([bytes], `${event}.png`, { type: 'image/png' }));
      if (plain !== undefined) transfer.setData('text/plain', plain);
      const at = el.getBoundingClientRect();
      const init = { bubbles: true, cancelable: true };
      el.dispatchEvent(
        event === 'paste'
          ? new ClipboardEvent('paste', { ...init, clipboardData: transfer })
          : new DragEvent('drop', {
              ...init,
              dataTransfer: transfer,
              clientX: at.x + 20,
              clientY: at.y + 20,
            }),
      );
    },
    { base64: PNG.toString('base64'), event: kind, plain: data.text },
  );

for (const theme of ['emberline-light', 'emberline-dark']) {
  test(`images and files survive a reload, with a description (${theme})`, async ({ page }) => {
    await openNotebook(page, { query: `?theme=${theme}` });
    await addPage(page, 'Knee');
    await text(page).click();
    await page.keyboard.type('Before');
    await attach(page, png('scan.png'), pdf);
    await shown(picture(page, 'scan.png'));
    await expect(text(page)).toContainText('labs.pdf');
    await text(page)
      .getByLabel(/^Description/)
      .fill('Left knee, side view');
    await text(page)
      .getByLabel(/^Description/)
      .blur();
    await expect(picture(page, 'Left knee, side view')).toBeVisible();
    await saved(page);
    await expectCleanAxe(page, `page with files, ${theme}`);

    await openNotebook(page);
    await shown(picture(page, 'Left knee, side view'));
    await expect(text(page)).toContainText('Before');
    const download = page.waitForEvent('download');
    await text(page).getByRole('button', { name: 'Download labs.pdf' }).click();
    const file = await download;
    expect(file.suggestedFilename()).toBe('labs.pdf');
    expect(await readFile(await file.path(), 'utf8')).toBe('%PDF-1 test');
  });
}

test('files can be added from the command menu, pasted and dropped', async ({ page }) => {
  await openNotebook(page);
  await addPage(page, 'Inbox');
  await text(page).click();
  const chooser = page.waitForEvent('filechooser');
  await page.keyboard.type('/photo');
  await page.keyboard.press('Enter');
  await (await chooser).setFiles([png('menu.png')]);
  await shown(picture(page, 'menu.png'));
  await expect(text(page)).not.toContainText('/photo');
  await deliver(page, 'paste');
  await shown(picture(page, 'paste.png'));
  await deliver(page, 'drop');
  await shown(picture(page, 'drop.png'));
  // Copied cells arrive as text with a picture of themselves; the text is what was meant.
  await page.keyboard.press('Control+End');
  await deliver(page, 'paste', { text: 'cells as text' });
  await expect(text(page)).toContainText('cells as text');
  await expect(text(page).getByRole('img')).toHaveCount(3);
});

test('typing goes on below an added file, and the text around it stays', async ({ page }) => {
  await openNotebook(page);
  await addPage(page, 'Inbox');
  await text(page).click();
  await page.keyboard.type('onetwo');
  for (let i = 0; i < 3; i += 1) await page.keyboard.press('ArrowLeft');
  await attach(page, png('a.png'), png('b.png'));
  await shown(picture(page, 'b.png'));
  await page.keyboard.type('and ');
  await expect(text(page).locator('p', { hasText: /^one$/ })).toBeVisible();
  await expect(text(page).locator('p', { hasText: /^and two$/ })).toBeVisible();
  await page.keyboard.press('Control+End');
  await attach(page, png('c.png'));
  await shown(picture(page, 'c.png'));
  await page.keyboard.type('last line');
  await expect(text(page).locator('p', { hasText: /^last line$/ })).toBeVisible();
  await expect(text(page).getByRole('img')).toHaveCount(3);
});

test('a file lands where it was dropped, though another tab types meanwhile', async ({
  page,
  context,
}) => {
  // Hold the image until the other tab has typed.
  await page.addInitScript(() => {
    const decode = window.createImageBitmap.bind(window) as (file: Blob) => Promise<ImageBitmap>;
    const held = window as unknown as { release?: () => void };
    window.createImageBitmap = (async (file: Blob) => {
      await new Promise<void>((resolve) => {
        held.release = resolve;
      });
      return decode(file);
    }) as typeof window.createImageBitmap;
  });
  await openNotebook(page);
  await addPage(page, 'Shared');
  await text(page).click();
  for (const line of ['first', 'middle', 'last']) {
    await page.keyboard.type(line);
    if (line !== 'last') await page.keyboard.press('Enter');
  }
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('End');
  await saved(page);
  const other = await context.newPage();
  await openNotebook(other);
  await expect(text(other)).toContainText('last');
  await attach(page, png('held.png'));
  await page.waitForFunction(() => 'release' in window);
  await text(other).click();
  await saved(other);
  // The editor settles its cursor shortly after a click, which can undo an early Ctrl+Home.
  await expect(async () => {
    await other.keyboard.press('Control+Home');
    await other.waitForTimeout(100);
    const before = await text(other).evaluate((el) => {
      const cursor = document.getSelection();
      if (cursor?.focusNode == null || !el.contains(cursor.focusNode)) return null;
      const range = document.createRange();
      range.setStart(el, 0);
      range.setEnd(cursor.focusNode, cursor.focusOffset);
      return range.toString();
    });
    expect(before).toBe('');
  }).toPass({ timeout: 10_000 });
  await other.keyboard.type('from the other tab ');
  await expect(text(page)).toContainText('from the other tab');
  await page.evaluate(() => (window as unknown as { release: () => void }).release());
  await shown(picture(page, 'held.png'));
  const order = await text(page).evaluate((el) =>
    [...el.querySelectorAll('p, img')]
      .map((node) => (node instanceof HTMLImageElement ? 'image' : (node.textContent ?? '')))
      .filter((line) => ['image', 'middle', 'last'].includes(line)),
  );
  expect(order).toEqual(['middle', 'image', 'last']);
});

test('a file that is too large is refused and the rest are added', async ({ page }) => {
  await openNotebook(page);
  await addPage(page, 'Big');
  const big = { ...pdf, name: 'big.pdf', buffer: Buffer.alloc(10 * 1024 * 1024 + 1) };
  await attach(page, big, png('small.png'));
  await shown(picture(page, 'small.png'));
  await expect(page.getByText('Files can be up to 10 MB each')).toBeVisible();
  await expect(text(page)).not.toContainText('big.pdf');
});

test('a second tab can add and see files', async ({ page, context }) => {
  await openNotebook(page);
  await addPage(page, 'Shared');
  await saved(page);
  const other = await context.newPage();
  await openNotebook(other);
  await expect(text(other)).toBeVisible();
  await attach(other, { ...png('from-two.png'), buffer: PNG });
  await shown(picture(other, 'from-two.png'));
  await shown(picture(page, 'from-two.png'));
  // The largest allowed file, through the tab that owns the storage.
  await attach(other, { ...pdf, name: 'full.bin', buffer: Buffer.alloc(10 * 1024 * 1024, 7) });
  await expect(text(page)).toContainText('full.bin');
});

test('a removed file comes back with Undo, and is deleted only when asked', async ({ page }) => {
  await openNotebook(page);
  await addPage(page, 'Knee');
  await attach(page, png('keep.png'), png('drop.png'));
  await shown(picture(page, 'drop.png'));
  // Undo groups changes made within half a second of each other.
  await saved(page);
  await text(page).getByRole('button', { name: 'Remove drop.png from this page' }).click();
  await expect(picture(page, 'drop.png')).toHaveCount(0);
  await page.keyboard.press('Control+z');
  await shown(picture(page, 'drop.png'));
  await text(page).getByRole('button', { name: 'Remove drop.png from this page' }).click();
  await saved(page);

  await tab(page).getByRole('button', { name: 'Trash', exact: true }).click();
  await expect(page.getByText('The trash is empty.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Delete unused files' })).toHaveCount(0);
});

test('unused files are offered after a day, and the ones in use stay', async ({ page }) => {
  await openNotebook(page);
  await addPage(page, 'Knee');
  await attach(page, png('keep.png'), png('drop.png'));
  await shown(picture(page, 'drop.png'));
  await text(page).getByRole('button', { name: 'Remove drop.png from this page' }).click();
  await saved(page);
  const stored = (): Promise<number> =>
    page.evaluate(async () => {
      const root = await navigator.storage.getDirectory();
      const folder = await root.getDirectoryHandle('dayflow-attachments');
      let count = 0;
      for await (const _ of (folder as unknown as { keys(): AsyncIterable<string> }).keys()) {
        count += 1;
      }
      return count;
    });
  expect(await stored()).toBe(2);

  // The worker has its own clock, so shift it where the worker starts.
  await page.route(/content-worker.*\.js/, async (route) => {
    const response = await route.fetch();
    const shift = 'const __now = Date.now; Date.now = () => __now() + 2 * 86400000;';
    await route.fulfill({ response, body: `${shift}\n${await response.text()}` });
  });
  await openNotebook(page);
  await tab(page).getByRole('button', { name: 'Trash', exact: true }).click();
  await expect(page.getByText(/^1 file .* no longer on any page/)).toBeVisible();
  await page.getByRole('button', { name: 'Delete unused files' }).click();
  await expect(page.getByRole('button', { name: 'Keep them' })).toBeFocused();
  await expectCleanAxe(page, 'unused files question');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Delete unused files' })).toBeFocused();
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Delete for good' }).click();
  await expect(page.getByText(/^Deleted 1 file/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Back to pages' })).toBeFocused();
  expect(await stored()).toBe(1);
  await tab(page).getByRole('button', { name: 'Back to pages' }).click();
  await row(page, 'Knee').click();
  await shown(picture(page, 'keep.png'));
});

test('a page with files exports as a ZIP, and so does everything', async ({ page }) => {
  await openNotebook(page);
  await addPage(page, 'Knee');
  await attach(page, png('scan.png'));
  await shown(picture(page, 'scan.png'));
  await saved(page);
  for (const [button, name, inside] of [
    ['Export page', /^Knee\.zip$/, 'Knee.md'],
    ['Export all', /^dayflow-.*\.zip$/, 'dayflow-content'],
  ] as const) {
    const download = page.waitForEvent('download');
    await tab(page).getByRole('button', { name: button }).click();
    const file = await download;
    expect(file.suggestedFilename()).toMatch(name);
    const bytes = await readFile(await file.path());
    expect(bytes.includes(PNG)).toBe(true);
    expect(bytes.includes(inside)).toBe(true);
    expect(bytes.includes('-scan.png')).toBe(true);
  }
});
