import type { Page } from '@playwright/test';
import { expect, it } from 'vitest';
import { useBrowsers } from './browser.js';
import { dialogOf, pressIn } from './browser-app.js';
import {
  chat,
  chatOfTwo,
  LONG,
  list,
  meetByLink,
  open,
  type Someone,
  sees,
  setUpPerson,
  write,
} from './browser-app-people.js';
import { useRealRelay } from './real-relay.js';
import { eventually } from './relay-harness.js';

/**
 * Calls in the app as built, with fake cameras and microphones, through a real LiveKit: a video call
 * of two, and a conference of three with a late joiner, somebody leaving and coming back, and a
 * block. Video counts only if decrypted frames keep arriving.
 */

/** Nothing rings in quiet hours, so the browsers' clocks say noon whenever this runs. */
const fromUtc = new Date().getUTCHours() - 12;
process.env['TZ'] = `Etc/GMT${fromUtc < 0 ? '' : '+'}${fromUtc}`;

const relay = useRealRelay();
const { newDevice } = useBrowsers(relay, 'app', [
  '--use-fake-device-for-media-stream',
  '--use-fake-ui-for-media-stream',
  '--autoplay-policy=no-user-gesture-required',
  // LiveKit of the tests is published on the loopback interface only.
  '--allow-loopback-in-peer-connection',
]);

const ANN = 'Ann Kestrel';
const BEN = 'Ben Harrier';
const CEM = 'Cem Osprey';
const GROUP = 'Heron walks';

const press = (page: Page, name: string | RegExp): Promise<void> =>
  page.getByRole('button', { name }).click({ timeout: LONG });

interface Played {
  readonly currentTime: number;
  readonly videoWidth?: number;
  getVideoPlaybackQuality?(): { readonly totalVideoFrames: number };
}

/** How far each video or audio of the others has played, and whether pictures have arrived. */
const media = (page: Page, selector: string) =>
  page.locator(selector).evaluateAll((elements) =>
    (elements as unknown as Played[]).map((el) => ({
      at: el.currentTime,
      width: el.videoWidth ?? 0,
      frames: el.getVideoPlaybackQuality?.().totalVideoFrames ?? 0,
    })),
  );

const REMOTE_VIDEO = '.df-call video.df-call__video:not([data-own])';
const REMOTE_AUDIO = '.df-call audio';

/** Exactly `count` other people are seen and heard, and what they send goes on playing. */
async function seesAndHears(page: Page, count: number): Promise<void> {
  const look = async () => [await media(page, REMOTE_VIDEO), await media(page, REMOTE_AUDIO)];
  let before: Awaited<ReturnType<typeof look>> = [[], []];
  await eventually(
    async () => {
      before = await look();
      const [video = [], audio = []] = before;
      return (
        video.length === count &&
        audio.length === count &&
        video.every((v) => v.width > 0 && v.frames > 0) &&
        audio.every((a) => a.at > 0)
      );
    },
    { timeoutMs: LONG },
  );
  await eventually(
    async () => {
      const [video = [], audio = []] = await look();
      return (
        video.length === count &&
        video.every((v, i) => v.frames > (before[0]?.[i]?.frames ?? Infinity)) &&
        audio.length === count &&
        audio.every((a, i) => a.at > (before[1]?.[i]?.at ?? Infinity))
      );
    },
    { timeoutMs: LONG },
  );
}

const inNoCall = (page: Page): Promise<void> =>
  page.locator('.df-call').waitFor({ state: 'hidden', timeout: LONG });
const incoming = (page: Page, kind: 'video' | 'voice') =>
  page.getByRole('dialog', { name: `Incoming ${kind} call` });
const closeNote = async (page: Page): Promise<void> => {
  const close = page.getByRole('dialog', { name: 'Call', exact: true }).getByRole('button', {
    name: 'Close',
    exact: true,
  });
  if (await close.last().isVisible()) await close.last().click();
};

async function group(from: Someone, others: readonly Someone[]): Promise<void> {
  const a = from.page;
  await list(a).getByRole('button', { name: 'New chat' }).click();
  await pressIn(a, 'New group');
  await dialogOf(a).getByLabel('Name of the group').fill(GROUP);
  for (const name of [BEN, CEM]) await dialogOf(a).getByLabel(name).check();
  await pressIn(a, 'Make group');
  await chat(a).getByRole('heading', { name: GROUP }).waitFor({ timeout: LONG });
  for (const { page } of others) {
    await list(page)
      .getByRole('button', { name: `Look at the invitation from ${ANN}` })
      .click({ timeout: LONG });
    await pressIn(page, 'Join');
    await dialogOf(page).waitFor({ state: 'hidden', timeout: LONG });
  }
  await write(a, 'Shall we talk?');
  for (const { page } of others) {
    await open(page, GROUP);
    await sees(page, 'Shall we talk?');
  }
}

it('holds a video call of two and a conference of three, and a block ends a call', async () => {
  const [ann, ben, cem] = await Promise.all([
    setUpPerson(newDevice, ANN),
    setUpPerson(newDevice, BEN),
    setUpPerson(newDevice, CEM),
  ]);
  const [a, b, c] = [ann.page, ben.page, cem.page];
  await meetByLink(a, b, BEN);
  await meetByLink(a, c, CEM);
  await chatOfTwo([a, ANN], [b, BEN]);

  // ---- Video, two people ----
  await press(a, 'Start video call');
  await incoming(b, 'video').waitFor({ timeout: LONG });
  // Nothing is captured before the answer.
  expect(await b.locator('video').count()).toBe(0);
  await press(b, 'Answer with video');
  await seesAndHears(a, 1);
  await seesAndHears(b, 1);
  await press(a, 'Leave call');
  await inNoCall(a);
  await inNoCall(b);

  // ---- A conference of three ----
  await group(ann, [ben, cem]);
  await open(a, GROUP);
  await press(a, 'Start video call');
  await press(b, 'Answer with video');
  await seesAndHears(a, 1);
  // Cem lets it ring, and joins the call that goes on from the chat.
  await incoming(c, 'video').waitFor({ timeout: LONG });
  await press(c, 'Decline');
  await press(c, /^Join call \(\d+\)$/);
  for (const page of [a, b, c]) await seesAndHears(page, 2);

  // Somebody leaves: the others go on, with new keys. Then back again.
  await press(c, 'Leave call');
  await inNoCall(c);
  await seesAndHears(a, 1);
  await seesAndHears(b, 1);
  await press(c, /^Join call \(\d+\)$/);
  for (const page of [a, b, c]) await seesAndHears(page, 2);
  for (const page of [a, b, c]) await press(page, 'Leave call');
  for (const page of [a, b, c]) await inNoCall(page);

  // ---- A voice call, and a block that ends it ----
  await open(b, ANN);
  await press(b, 'Start voice call');
  await press(a, 'Answer');
  await eventually(async () => (await media(a, REMOTE_AUDIO)).some(({ at }) => at > 0), {
    timeoutMs: LONG,
  });
  expect(await media(a, REMOTE_VIDEO)).toEqual([]);

  const contacts = await relay.api(ann.device.person, 'GET', 'messenger/contacts');
  const ofBen = (contacts.json['contacts'] as { id: string; displayName: string }[]).find(
    (contact) => contact.displayName === BEN,
  );
  const blocked = await relay.api(ann.device.person, 'POST', 'messenger/blocks', {
    contactId: ofBen?.id,
  });
  expect(blocked.status).toBeLessThan(300);
  await inNoCall(a);
  await inNoCall(b);
  await closeNote(b);
  const start = b.getByRole('button', { name: 'Start voice call' });
  if (await start.isVisible()) {
    await start.click();
    await b.getByText('The call is not available right now.').waitFor({ timeout: LONG });
    await inNoCall(b);
  }
}, 600_000);
