import { readFile } from 'node:fs/promises';
import type { Locator, Page, Request } from '@playwright/test';
import { expect, it } from 'vitest';
import { pathOf, useBrowsers } from './browser.js';
import { dialogOf, pressIn, seesHeading } from './browser-app.js';
import {
  chat,
  chatOfTwo,
  choose,
  isSent,
  LONG,
  meetByLink,
  message,
  setUpPerson,
} from './browser-app-people.js';
import { synapseSql, useRealRelay } from './real-relay.js';
import { object, text } from './support.js';

/** Files in the app as built: with the keyboard, never shown as a page, and reported by name. */

const relay = useRealRelay();
const { newDevice } = useBrowsers(relay, 'app');

const ANN = 'Ann Kestrel';
const BEN = 'Ben Harrier';
/** One red pixel. */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==',
  'base64',
);
const PDF = Buffer.from('%PDF-1.4\n% the wagtail plan, as a document\n%%EOF\n');
/** Each would change the title and ask the relay if it ever ran. */
const RAN = 'document.title = "ran"; fetch("/v1/ran")';
const HTML = Buffer.from(`<!doctype html><title>page</title><script>${RAN}</script>`);
const SVG = Buffer.from(
  `<svg xmlns="http://www.w3.org/2000/svg" onload='${RAN}'><script>${RAN}</script></svg>`,
);
const UPLOAD = '**/_matrix/media/v3/upload';
const isUpload = (r: Request): boolean => pathOf(r) === '/_matrix/media/v3/upload';

interface Chosen {
  readonly name: string;
  readonly mimeType: string;
  readonly buffer: Buffer;
}
const field = (page: Page): Locator => page.getByRole('textbox');
const focused = (page: Page): Promise<string | null> =>
  page.locator('*:focus').getAttribute('aria-label');
/** From the writing field, without the mouse. */
async function attach(page: Page, file: Chosen): Promise<void> {
  await field(page).focus();
  const choosing = page.waitForEvent('filechooser');
  await page.keyboard.press('Shift+Tab');
  if ((await focused(page)) !== 'Attach file') await page.keyboard.press('Shift+Tab');
  expect(await focused(page)).toBe('Attach file');
  await page.keyboard.press('Enter');
  await (await choosing).setFiles(file);
  await chat(page).locator('.df-file--draft', { hasText: file.name }).waitFor();
}
const send = async (page: Page, file: Chosen, words = ''): Promise<void> => {
  await attach(page, file);
  await field(page).fill(words);
  await field(page).press('Enter');
  await message(page, file.name).waitFor({ timeout: LONG });
};
/** What "Download" hands to the person. */
async function saved(page: Page, name: string): Promise<Buffer> {
  const saving = page.waitForEvent('download');
  await message(page, name).getByRole('button', { name: 'Download', exact: true }).press('Enter');
  const download = await saving;
  expect(download.suggestedFilename()).toBe(name);
  expect(download.url()).toMatch(/^blob:/);
  return readFile(await download.path());
}

it('files in the app: sent with the keyboard, never shown as a page, and reported by name', async () => {
  const [ann, ben] = await Promise.all([setUpPerson(newDevice, ANN), setUpPerson(newDevice, BEN)]);
  const [a, b] = [ann.page, ben.page];
  await meetByLink(a, b, BEN);
  await chatOfTwo([a, ANN], [b, BEN]);

  // ---- A picture and a document ----
  await send(a, { name: 'pond.png', mimeType: 'image/png', buffer: PNG }, 'The pond at nine');
  const picture = message(b, 'pond.png');
  await picture.waitFor({ timeout: LONG });
  await picture.getByText('The pond at nine').waitFor();
  // Nothing is fetched before a press.
  expect(await chat(b).locator('img').count()).toBe(0);
  const asked = (): number =>
    ben.device.browser.requests().filter((r) => pathOf(r).includes('/media/download/')).length;
  expect(asked()).toBe(0);
  await picture.getByRole('button', { name: 'Show picture' }).press('Enter');
  const shown = picture.getByRole('img', { name: 'The pond at nine' });
  await shown.waitFor({ timeout: LONG });
  expect(await shown.getAttribute('src')).toMatch(/^blob:/);
  await expect
    .poll(() => shown.evaluate((el) => (el as unknown as { naturalWidth: number }).naturalWidth))
    .toBe(1);
  expect(asked()).toBe(1);
  expect(await saved(b, 'pond.png')).toEqual(PNG);

  await send(a, { name: 'plan.pdf', mimeType: 'application/pdf', buffer: PDF });
  const plan = message(b, 'plan.pdf');
  await plan.waitFor({ timeout: LONG });
  expect(await plan.getByRole('button', { name: /^(Show|Play)/ }).count()).toBe(0);
  expect(await saved(b, 'plan.pdf')).toEqual(PDF);

  // ---- Pages that say they are pictures ----
  await send(a, { name: 'photo.png', mimeType: 'image/png', buffer: HTML });
  await send(a, { name: 'drawing.svg', mimeType: 'image/svg+xml', buffer: SVG });
  for (const [name, content] of [
    ['photo.png', HTML],
    ['drawing.svg', SVG],
  ] as const) {
    const disguised = message(b, name);
    await disguised.waitFor({ timeout: LONG });
    expect(await disguised.getByRole('button', { name: /^(Show|Play)/ }).count()).toBe(0);
    expect(await saved(b, name)).toEqual(content);
  }
  await message(b, 'drawing.svg')
    .getByText(`Open this only if you expected it from ${ANN}.`)
    .waitFor();
  for (const page of [a, b]) {
    expect(await page.title()).not.toBe('ran');
    expect(page.frames()).toHaveLength(1);
    expect(await chat(page).locator('iframe, object, embed, svg script').count()).toBe(0);
  }
  expect(await chat(b).locator('img').count()).toBe(1);
  for (const { device } of [ann, ben]) {
    expect(device.browser.requests().some((r) => pathOf(r) === '/v1/ran')).toBe(false);
  }

  // ---- A break, then the same file again; a stop, and nothing goes ----
  await a.route(UPLOAD, (route) => route.abort('connectionreset'));
  await attach(a, { name: 'later.pdf', mimeType: 'application/pdf', buffer: PDF });
  await field(a).fill('Came later');
  await field(a).press('Enter');
  const draft = chat(a).locator('.df-file--draft');
  await draft.getByText('Not sent. Try again later.').waitFor({ timeout: LONG });
  expect(await field(a).inputValue()).toBe('Came later');
  await a.unroute(UPLOAD);
  await field(a).press('Enter');
  await message(b, 'later.pdf').getByText('Came later').waitFor({ timeout: LONG });
  expect(await saved(b, 'later.pdf')).toEqual(PDF);

  let release = (): void => undefined;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await a.route(UPLOAD, async (route) => {
    await held;
    await route.abort().catch(() => undefined);
  });
  await attach(a, { name: 'never.pdf', mimeType: 'application/pdf', buffer: PDF });
  await field(a).press('Enter');
  await draft.getByRole('status').filter({ hasText: 'Sending' }).waitFor({ timeout: LONG });
  await draft.getByRole('button', { name: 'Stop' }).press('Enter');
  await draft.getByRole('button', { name: 'Remove' }).waitFor();
  expect(await draft.getByRole('alert').count()).toBe(0);
  release();
  await a.unroute(UPLOAD);
  await draft.getByRole('button', { name: 'Remove' }).press('Enter');
  await draft.waitFor({ state: 'hidden' });

  // ---- The server knows no name and no kind of any of them ----
  const uploads = ann.device.browser.requests().filter(isUpload);
  expect(uploads.length).toBeGreaterThanOrEqual(5);
  for (const upload of uploads) {
    expect(new URL(upload.url()).search).toBe('');
    expect(upload.headers()['content-type']).toBe('application/octet-stream');
  }
  const kinds = await synapseSql(
    "SELECT DISTINCT media_type || coalesce(upload_name, '') FROM local_media_repository",
  );
  expect(kinds.trim()).toBe('application/octet-stream');
  const named = await synapseSql(
    `SELECT count(*) FROM event_json WHERE json LIKE '%pond.png%' OR json LIKE '%plan.pdf%'
     OR json LIKE '%photo.png%' OR json LIKE '%drawing.svg%' OR json LIKE '%mxc://%'`,
  );
  expect(named.trim()).toBe('0');

  // ---- Ben reports the page: its name goes, the file and its key do not ----
  await isSent(a, 'photo.png');
  await choose(b, message(b, 'photo.png').getByRole('button', { name: /^Actions for/ }), 'Report');
  await seesHeading(b, `Report ${ANN} (1 of 2)`);
  const sentence = 'File: photo.png. The file itself isn’t sent.';
  await dialogOf(b).getByText(sentence).first().waitFor();
  await dialogOf(b).getByLabel('Spam or fraud').check();
  await dialogOf(b).getByLabel('What happened?').fill('A page that says it is a photo.');
  await pressIn(b, 'Look at the report');
  await dialogOf(b).getByRole('region', { name: 'What is sent' }).getByText(sentence).waitFor();
  const reportIds = async (): Promise<readonly string[]> => {
    const { json } = await relay.asAdmin('GET', 'messenger/reports');
    return (json['reports'] as readonly unknown[]).map((entry) => text(object(entry)['id']));
  };
  const before = await reportIds();
  await pressIn(b, 'Send report');
  await seesHeading(b, 'Report sent');
  const [id] = (await reportIds()).filter((known) => !before.includes(known));
  const read = await relay.asAdmin('POST', `messenger/reports/${id}/read`);
  const report = object(read.json['report']);
  const texts = (report['messages'] as readonly unknown[]).map((m) => text(object(m)['text']));
  expect(texts).toContain(sentence);
  const whole = JSON.stringify(read.json);
  for (const secret of ['mxc://', 'sha256', '"key"', '"iv"', 'ext":true']) {
    expect(whole.includes(secret), secret).toBe(false);
  }

  // What was stopped never arrived.
  expect(await chat(b).getByText('never.pdf').count()).toBe(0);
  expect(await chat(a).locator('.df-chat__message', { hasText: 'never.pdf' }).count()).toBe(0);
}, 480_000);
