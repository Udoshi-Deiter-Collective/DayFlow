import { expect, type Locator, type Page, test } from '@playwright/test';
import { expectCleanAxe } from './fixtures/axe.js';
import { STATES_URL } from './fixtures/messenger.js';
import type { FakeControls } from './messenger-states/fakes.js';

/** Voice notes: the microphone is on only between two presses, and everybody can see when. */

interface Mic {
  /** How often the page asked for the microphone. */
  asked: number;
  tracks: MediaStreamTrack[];
}
type Kind = 'works' | 'refused' | 'missing' | 'no-recorder';

/** A microphone that needs no permission: a tone from the page itself, through the real recorder. */
const withMicrophone = (page: Page, kind: Kind = 'works'): Promise<void> =>
  page.addInitScript((how) => {
    const mic: Mic = { asked: 0, tracks: [] };
    (window as unknown as { mic: Mic }).mic = mic;
    if (how === 'no-recorder') {
      Reflect.deleteProperty(window, 'MediaRecorder');
      return;
    }
    navigator.mediaDevices.getUserMedia = async () => {
      mic.asked += 1;
      if (how !== 'works') {
        throw new DOMException('no', how === 'refused' ? 'NotAllowedError' : 'NotFoundError');
      }
      const sound = new AudioContext();
      const tone = sound.createOscillator();
      const out = sound.createMediaStreamDestination();
      tone.connect(out);
      tone.start();
      mic.tracks.push(...out.stream.getTracks());
      return out.stream;
    };
  }, kind);
const mic = (page: Page): Promise<{ readonly asked: number; readonly live: number }> =>
  page.evaluate(() => {
    const { asked, tracks } = (window as unknown as { mic: Mic }).mic;
    return { asked, live: tracks.filter((track) => track.readyState === 'live').length };
  });

const ivy = (page: Page): Locator =>
  page.getByRole('region', { name: 'Chat with Ivy', exact: true });
const field = (page: Page): Locator => page.getByRole('textbox');
const record = (page: Page): Locator => page.getByRole('button', { name: 'Record voice note' });
const stop = (page: Page): Locator => page.getByRole('button', { name: 'Stop recording' });
const open = async (page: Page, query = ''): Promise<Locator> => {
  await page.goto(`${STATES_URL}/?state=M3${query}`);
  await page
    .getByRole('navigation', { name: 'Chats' })
    .locator('.df-chats__row')
    .filter({ hasText: 'Ivy' })
    .click();
  await ivy(page).waitFor();
  return ivy(page);
};
const fits = (page: Page): Promise<boolean> =>
  page.evaluate(() => {
    const root = document.querySelector('.df-chat');
    return (
      document.documentElement.scrollWidth === window.innerWidth &&
      root !== null &&
      root.scrollWidth <= root.clientWidth
    );
  });

for (const theme of ['light', 'dark'] as const) {
  for (const width of [1280, 320]) {
    test(`a recording is clean: ${theme}, ${width}px`, async ({ page }) => {
      await withMicrophone(page);
      await page.setViewportSize({ width, height: 800 });
      const chat = await open(page, `&theme=${theme}`);
      await record(page).click();
      await expect(chat.getByRole('status').filter({ hasText: 'Recording' })).toBeVisible();
      await expectCleanAxe(page);
      expect(await fits(page), 'while recording').toBe(true);
      await stop(page).click();
      await expect(chat.getByLabel('Your voice note')).toBeVisible();
      await expectCleanAxe(page);
      expect(await fits(page), 'before sending').toBe(true);
    });
  }
}

test('a voice note is recorded, heard and sent with the keyboard alone', async ({ page }) => {
  await withMicrophone(page);
  const chat = await open(page);
  // Nothing listens before a press.
  expect(await mic(page)).toEqual({ asked: 0, live: 0 });
  await field(page).focus();
  await page.keyboard.press('Shift+Tab');
  await expect(record(page)).toBeFocused();
  await page.keyboard.press('Enter');

  await expect(chat.getByRole('status').filter({ hasText: 'Recording' })).toBeVisible();
  await expect(stop(page)).toBeFocused();
  await expect(chat.getByRole('timer')).toHaveText(/^0:0\d$/);
  await expect(chat.getByRole('timer')).not.toHaveText('0:00');
  expect(await mic(page)).toEqual({ asked: 1, live: 1 });
  // No second recording, and no file beside it.
  await expect(record(page)).toHaveAttribute('aria-disabled', 'true');
  await expect(page.getByRole('button', { name: 'Attach file' })).toHaveAttribute(
    'aria-disabled',
    'true',
  );

  await page.keyboard.press('Enter');
  const draft = chat.locator('.df-file--draft');
  await expect(draft).toContainText('Voice note.webm');
  expect((await mic(page)).live).toBe(0);
  await expect(field(page)).toBeFocused();
  // It can be heard before it goes, and plays nothing by itself.
  const sound = draft.getByLabel('Your voice note');
  await expect(sound).toHaveJSProperty('paused', true);
  await expect(sound).toHaveAttribute('src', /^blob:/);
  await expect(sound).toHaveJSProperty('error', null);
  await expect
    .poll(() => sound.evaluate((el: HTMLAudioElement) => el.readyState))
    .toBeGreaterThan(0);
  await expect(draft.getByRole('button', { name: 'Delete' })).toBeVisible();

  await page.keyboard.press('Enter');
  const sent = chat.locator('.df-chat__message').last();
  await expect(sent).toContainText('Voice note.webm');
  await expect(sent.getByRole('button', { name: 'Play voice note' })).toBeVisible();
  await expect(draft).toHaveCount(0);
  const files = await page.evaluate(
    () => (window as unknown as { fake: FakeControls }).fake.sentFiles,
  );
  expect(files).toEqual(['Voice note.webm audio/webm;codecs=opus with sound']);
  expect(await mic(page)).toEqual({ asked: 1, live: 0 });
});

test('a recording that is deleted leaves nothing, and the microphone is off', async ({ page }) => {
  await withMicrophone(page);
  const chat = await open(page);
  await record(page).click();
  await expect(stop(page)).toBeVisible();
  await chat.getByRole('button', { name: 'Delete' }).click();
  await expect(chat.locator('.df-file--draft')).toHaveCount(0);
  expect((await mic(page)).live).toBe(0);
  // After listening it can still be thrown away.
  await record(page).click();
  await stop(page).click();
  await chat.locator('.df-file--draft').getByRole('button', { name: 'Delete' }).click();
  await expect(chat.locator('.df-file--draft')).toHaveCount(0);
  await expect(record(page)).not.toHaveAttribute('aria-disabled', 'true');
  expect(await mic(page)).toEqual({ asked: 2, live: 0 });
});

test('leaving the chat turns the microphone off', async ({ page }) => {
  await withMicrophone(page);
  const chat = await open(page);
  await record(page).click();
  await expect(stop(page)).toBeVisible();
  expect((await mic(page)).live).toBe(1);
  await page.keyboard.press('Escape');
  await expect(chat).toHaveCount(0);
  expect((await mic(page)).live).toBe(0);
});

test('a refused microphone says how to allow it', async ({ page }) => {
  await withMicrophone(page, 'refused');
  const chat = await open(page);
  await record(page).click();
  await expect(chat.locator('.df-file__problem')).toHaveText(
    'DayFlow can’t use the microphone. You can allow it in your browser’s settings.',
  );
  await expect(chat.locator('.df-file__problem')).toHaveAttribute('role', 'alert');
  await expectCleanAxe(page);
  // And can be tried again.
  await expect(record(page)).not.toHaveAttribute('aria-disabled', 'true');
});

test('a computer without a microphone says so', async ({ page }) => {
  await withMicrophone(page, 'missing');
  const chat = await open(page);
  await record(page).click();
  await expect(chat.locator('.df-file__problem')).toHaveText(
    'DayFlow found no microphone that works.',
  );
});

test('a browser that cannot record has no button', async ({ page }) => {
  await withMicrophone(page, 'no-recorder');
  await open(page);
  await expect(page.getByRole('button', { name: 'Attach file' })).toBeVisible();
  await expect(record(page)).toHaveCount(0);
});

test('a voice note plays only after a press', async ({ page }) => {
  await withMicrophone(page);
  const chat = await open(page);
  const note = chat
    .locator('.df-chat__message')
    .filter({ has: page.locator('.df-file__name', { hasText: /voice\.webm(?!\.html)/ }) });
  await expect(chat.locator('audio')).toHaveCount(0);
  await note.getByRole('button', { name: 'Play voice note' }).click();
  await expect(note.locator('audio')).toHaveAttribute('aria-label', /^Voice note from Ivy/);
  await expect(note.locator('audio')).toHaveAttribute('controls', '');
});
