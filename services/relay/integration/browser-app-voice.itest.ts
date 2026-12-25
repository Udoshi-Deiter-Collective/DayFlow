import type { Locator, Page } from '@playwright/test';
import jsqr from 'jsqr';
import { expect, it } from 'vitest';
import { type Device, FALSE_MICROPHONE, useBrowsers } from './browser.js';
import { dialogOf, pressIn } from './browser-app.js';
import {
  chat,
  chatOfTwo,
  choose,
  closeDialog,
  LONG,
  list,
  makeLink,
  meetByLink,
  message,
  open,
  row,
  sees,
  setUpPerson,
  write,
} from './browser-app-people.js';
import { synapseSql, useRealRelay } from './real-relay.js';

/** Voice notes, a new name for a group and the QR code of an invite, in the app as built. */

const relay = useRealRelay();
const { newDevice } = useBrowsers(relay, 'app', FALSE_MICROPHONE);

const ANN = 'Ann Kestrel';
const BEN = 'Ben Harrier';
const CEM = 'Cem Osprey';
const DAN = 'Dan Plover';
const GROUP = 'Heron walks';
const RENAMED = 'Egret walks';

/** Keeps every track that the page gets from the microphone, so that the test can ask about them. */
const watchMicrophone = async ({ browser }: Device): Promise<void> => {
  await browser.context.addInitScript(`(() => {
    const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    globalThis.micTracks = [];
    navigator.mediaDevices.getUserMedia = async (wanted) => {
      const stream = await real(wanted);
      globalThis.micTracks.push(...stream.getTracks());
      return stream;
    };
  })()`);
};
/** Reads a QR code from a picture of the page, as a camera would. */
async function scanQr(page: Page, code: Locator): Promise<string | undefined> {
  const png = await code.screenshot();
  const reader = await page.context().newPage();
  // As text, because the types of this folder know no document.
  const { data, width, height } = (await reader.evaluate(
    `(async () => {
      const image = new Image();
      image.src = 'data:image/png;base64,${png.toString('base64')}';
      await image.decode();
      const canvas = new OffscreenCanvas(image.width, image.height);
      const context = canvas.getContext('2d');
      context.drawImage(image, 0, 0);
      const pixels = context.getImageData(0, 0, image.width, image.height).data;
      return { data: Array.from(pixels), width: image.width, height: image.height };
    })()`,
  )) as { readonly data: readonly number[]; readonly width: number; readonly height: number };
  await reader.close();
  // A CommonJS package: under Node its function is the property `default`.
  return jsqr.default(new Uint8ClampedArray(data), width, height, {
    inversionAttempts: 'dontInvert',
  })?.data;
}
const microphone = (page: Page): Promise<{ readonly all: number; readonly live: number }> =>
  page.evaluate(`({
    all: globalThis.micTracks.length,
    live: globalThis.micTracks.filter((track) => track.readyState === 'live').length,
  })`);
const field = (page: Page): Locator => page.getByRole('textbox');
const focused = (page: Page): Promise<string> => page.locator('*:focus').innerText();
/** The part of an `<audio>` that is asked about. The types of this folder know no document. */
interface Sound {
  readonly currentTime: number;
  readonly paused: boolean;
  readonly error: unknown;
  play(): Promise<void>;
  pause(): void;
}
const playsOn = async (audio: Locator): Promise<void> => {
  await expect
    .poll(() => audio.evaluate((el) => (el as unknown as Sound).currentTime), { timeout: LONG })
    .toBeGreaterThan(0.3);
  expect(await audio.evaluate((el) => (el as unknown as Sound).error === null)).toBe(true);
};

it('a voice note is recorded, heard, sent and played, and the microphone is never left on', async () => {
  const [ann, ben] = await Promise.all([
    setUpPerson(newDevice, ANN, watchMicrophone),
    setUpPerson(newDevice, BEN),
  ]);
  const [a, b] = [ann.page, ben.page];
  await meetByLink(a, b, BEN);
  await chatOfTwo([a, ANN], [b, BEN]);
  // Nothing has asked for the microphone so far.
  expect(await microphone(a)).toEqual({ all: 0, live: 0 });

  await field(a).focus();
  await a.keyboard.press('Shift+Tab');
  expect(await a.locator('*:focus').getAttribute('aria-label')).toBe('Record voice note');
  await a.keyboard.press('Enter');
  await chat(a).getByRole('status').filter({ hasText: 'Recording' }).waitFor({ timeout: LONG });
  expect(await microphone(a)).toEqual({ all: 1, live: 1 });
  await expect.poll(() => focused(a)).toBe('Stop recording');
  await a.waitForTimeout(2_500);
  await a.keyboard.press('Enter');

  const draft = chat(a).locator('.df-file--draft');
  await draft.getByText('Voice note.webm').waitFor();
  expect(await microphone(a)).toEqual({ all: 1, live: 0 });
  // Heard before it goes. Nothing plays by itself.
  const mine = draft.getByLabel('Your voice note');
  expect(await mine.evaluate((el) => (el as unknown as Sound).paused)).toBe(true);
  await mine.evaluate((el) => (el as unknown as Sound).play());
  await playsOn(mine);
  await mine.evaluate((el) => (el as unknown as Sound).pause());
  await field(a).press('Enter');
  await message(a, 'Voice note.webm').waitFor({ timeout: LONG });

  const note = message(b, 'Voice note.webm');
  await note.waitFor({ timeout: LONG });
  expect(await chat(b).locator('audio').count()).toBe(0);
  await note.getByRole('button', { name: 'Play voice note' }).press('Enter');
  const theirs = note.locator('audio');
  await theirs.waitFor({ timeout: LONG });
  expect(await theirs.getAttribute('aria-label')).toMatch(new RegExp(`^Voice note from ${ANN}`));
  expect(await theirs.getAttribute('src')).toMatch(/^blob:/);
  await playsOn(theirs);

  // The server got a locked file without a name or a kind.
  const kinds = await synapseSql(
    "SELECT DISTINCT media_type || coalesce(upload_name, '') FROM local_media_repository",
  );
  expect(kinds.trim()).toBe('application/octet-stream');
  const named = await synapseSql(
    `SELECT count(*) FROM event_json WHERE json LIKE '%Voice note%' OR json LIKE '%audio/%'`,
  );
  expect(named.trim()).toBe('0');

  // A recording that is left behind: the microphone goes off with the chat.
  await field(a).focus();
  await a.keyboard.press('Shift+Tab');
  await a.keyboard.press('Enter');
  await chat(a).getByRole('status').filter({ hasText: 'Recording' }).waitFor({ timeout: LONG });
  expect(await microphone(a)).toEqual({ all: 2, live: 1 });
  await a.keyboard.press('Escape');
  await chat(a).waitFor({ state: 'hidden' });
  expect(await microphone(a)).toEqual({ all: 2, live: 0 });
  await b.waitForTimeout(3_000);
  expect(await chat(b).locator('.df-chat__message', { hasText: 'Voice note' }).count()).toBe(1);
}, 480_000);

it('a new name reaches everybody, also who joins later, and the QR code invites like its link', async () => {
  const [ann, ben, cem, dan] = await Promise.all(
    [ANN, BEN, CEM, DAN].map((name) => setUpPerson(newDevice, name)),
  );
  if (!ann || !ben || !cem || !dan) throw new Error('Four people');
  const [a, b, c, d] = [ann.page, ben.page, cem.page, dan.page];
  await meetByLink(a, b, BEN);
  await meetByLink(a, c, CEM);

  // Dan gets the invite from the picture on Ann's screen, as a phone's camera would.
  const link = await makeLink(a);
  const code = dialogOf(a).getByRole('img', { name: /^QR code of this invite/ });
  const scanned = await scanQr(a, code);
  expect(scanned).toBe(link);
  await meetByLink(a, d, DAN, scanned);

  // Ann has contacts and no chat yet, so the list offers "New chat" twice: in its head and in its middle.
  await closeDialog(a);
  await list(a).getByRole('button', { name: 'New chat' }).first().click();
  await pressIn(a, 'New group');
  await dialogOf(a).getByLabel('Name of the group').fill(GROUP);
  for (const name of [BEN, CEM]) await dialogOf(a).getByLabel(name).check();
  await pressIn(a, 'Make group');
  await chat(a).getByRole('heading', { name: GROUP }).waitFor({ timeout: LONG });
  for (const page of [b, c]) {
    await list(page)
      .getByRole('button', { name: `Look at the invitation from ${ANN}` })
      .click({ timeout: LONG });
    await pressIn(page, 'Join');
    await dialogOf(page).waitFor({ state: 'hidden', timeout: LONG });
  }
  await write(a, 'Shall we walk on Sunday?');
  for (const page of [b, c]) {
    await open(page, GROUP);
    await sees(page, 'Shall we walk on Sunday?');
  }

  // Ben did not make the group, and gives it another name.
  const people = (page: Page, name: string): Promise<void> =>
    choose(page, page.getByRole('button', { name: `Actions for the chat with ${name}` }), 'People');
  await people(b, GROUP);
  await pressIn(b, 'Rename');
  await dialogOf(b).getByLabel('Name of the group').fill(RENAMED);
  await pressIn(b, 'Save name');
  await dialogOf(b).getByRole('heading', { name: RENAMED }).waitFor({ timeout: LONG });
  await closeDialog(b);
  for (const page of [a, b, c]) {
    await chat(page).getByRole('heading', { name: RENAMED, level: 2 }).waitFor({ timeout: LONG });
    await row(page, RENAMED).waitFor();
  }
  for (const page of [a, c]) {
    await chat(page).getByText(`${BEN} changed the name to ${RENAMED}.`).waitFor();
  }

  // Dan joins after that, and learns the new name and never the old one.
  await people(a, RENAMED);
  await pressIn(a, 'Add people');
  await dialogOf(a).getByLabel(DAN).check();
  await pressIn(a, 'Add people');
  await dialogOf(a).getByText(`${DAN} · Invited`).waitFor({ timeout: LONG });
  await closeDialog(a);
  await list(d)
    .getByRole('button', { name: `Look at the invitation from ${ANN}` })
    .click({ timeout: LONG });
  await pressIn(d, 'Join');
  await dialogOf(d).waitFor({ state: 'hidden', timeout: LONG });
  await open(d, RENAMED);
  await write(d, 'Hello, I am new here');
  for (const page of [a, b, c]) await sees(page, 'Hello, I am new here');
  expect(await d.getByText(GROUP).count()).toBe(0);
  // Sent again for Dan, the name is no news to the others.
  await a.waitForTimeout(3_000);
  for (const page of [a, c]) {
    expect(await chat(page).getByText('changed the name to').count()).toBe(1);
  }

  // The server and the relay have never read either name.
  const named = await synapseSql(
    `SELECT (SELECT count(*) FROM event_json WHERE json LIKE '%${GROUP}%' OR json LIKE '%${RENAMED}%')
       + (SELECT count(*) FROM room_stats_state WHERE name IS NOT NULL)`,
  );
  expect(named.trim()).toBe('0');
  const log = await relay.log();
  expect(log.includes(GROUP) || log.includes(RENAMED)).toBe(false);
}, 600_000);
