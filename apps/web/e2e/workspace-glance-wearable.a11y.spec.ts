import { expect, type Locator, type Page, test } from '@playwright/test';
import { expectCleanAxe } from './fixtures/axe.js';
import { openNotebook, showTab } from './fixtures/notebook.js';

/** Voice & glasses with a stand-in for speech recognition: what is stopped is never saved. */

const drawer = (page: Page): Locator =>
  page.getByRole('dialog', { name: 'Glance personal assistant' });
const hubTasks = (page: Page): Locator => page.getByRole('region', { name: 'Tasks', exact: true });
const ask = (page: Page): Locator => drawer(page).getByRole('region', { name: 'Ask' });
const answer = (page: Page): Locator => drawer(page).getByRole('region', { name: 'Last answer' });
const button = (page: Page, name: string): Locator =>
  drawer(page).getByRole('button', { name, exact: true });
const SENTENCE = 'Remind me tomorrow at 9 am to water the ferns';
const FERNS = 'water the ferns';

interface Probe {
  readonly recognisers: number;
  readonly open: number;
  readonly deviceQueries: number;
}
const probe = (page: Page): Promise<Probe> =>
  page.evaluate(() => {
    const t = (window as unknown as { wearTest: Probe }).wearTest;
    return { recognisers: t.recognisers, open: t.open, deviceQueries: t.deviceQueries };
  });
/** The browser has understood these words for good, but the person may still go on. */
const hear = (page: Page, words: string): Promise<void> =>
  page.evaluate((text) => {
    (window as unknown as { wearTest: { hear(t: string): void } }).wearTest.hear(text);
  }, words);
const finish = (page: Page): Promise<void> =>
  page.evaluate(() => {
    (window as unknown as { wearTest: { finish(): void } }).wearTest.finish();
  });

const pressLetter = async (page: Page, key: string): Promise<void> => {
  await page.locator(':focus').evaluateAll((els) => {
    for (const el of els) (el as HTMLElement).blur();
  });
  await page.keyboard.press(key);
};

/** `onDevice`: whether this browser can recognise speech without sending the sound away. */
const open = async (
  page: Page,
  { width = 1440, onDevice = true }: { readonly width?: number; readonly onDevice?: boolean } = {},
): Promise<void> => {
  await page.addInitScript((local) => {
    const state = { recognisers: 0, open: 0, deviceQueries: 0, headset: false };
    let live: Recognition | null = null;
    class Recognition {
      static available = async (): Promise<string> => (local ? 'available' : 'unavailable');
      processLocally = false;
      heard = '';
      onresult: ((ev: unknown) => void) | null = null;
      onend: (() => void) | null = null;
      constructor() {
        state.recognisers += 1;
      }
      start(track?: MediaStreamTrack): void {
        Object.assign(state, { track });
        state.open += 1;
        live = this;
      }
      // As in a real browser: `stop` still delivers what was heard, `abort` does not.
      stop(): void {
        this.onresult?.({ results: [{ isFinal: true, 0: { transcript: this.heard } }] });
        this.end();
      }
      abort(): void {
        this.end();
      }
      end(): void {
        if (live !== this) return;
        live = null;
        state.open -= 1;
        this.onend?.();
      }
    }
    const media = navigator.mediaDevices;
    media.enumerateDevices = async () => {
      state.deviceQueries += 1;
      const label = state.headset ? 'Test Headset' : 'Built-in Speakers';
      return [{ kind: 'audiooutput', deviceId: 'default', groupId: '', label }] as never;
    };
    const spoken: string[] = [];
    Object.defineProperty(window, 'speechSynthesis', {
      value: {
        getVoices: () => [{ name: 'Here', lang: 'en-US', localService: true }],
        addEventListener: () => {},
        removeEventListener: () => {},
        cancel: () => {},
        speak: (u: { text: string; onstart?: () => void; onend?: () => void }) => {
          spoken.push(u.text);
          u.onstart?.();
          u.onend?.();
        },
      },
    });
    Object.assign(window, {
      SpeechSynthesisUtterance: class {
        constructor(readonly text: string) {}
      },
      SpeechRecognition: Recognition,
      webkitSpeechRecognition: Recognition,
      wearTest: Object.assign(state, {
        spoken,
        hear: (text: string) => {
          if (live === null) return;
          live.heard = text;
          live.onresult?.({ results: [{ isFinal: true, 0: { transcript: text } }] });
        },
        finish: () => live?.end(),
        plug: (headset: boolean) => {
          state.headset = headset;
          media.dispatchEvent(new Event('devicechange'));
        },
      }),
    });
  }, onDevice);
  await openNotebook(page, { width });
  await showTab(page, 'Tasks');
  await page.getByRole('button', { name: 'All', exact: true }).last().click();
  await pressLetter(page, 'g');
  await button(page, 'Voice & glasses').click();
  await expect(button(page, 'Voice and glasses')).toBeVisible();
};
const spoken = (page: Page): Promise<readonly string[]> =>
  page.evaluate(() => (window as unknown as { wearTest: { spoken: string[] } }).wearTest.spoken);
const plug = (page: Page, headset: boolean): Promise<void> =>
  page.evaluate((on) => {
    (window as unknown as { wearTest: { plug(on: boolean): void } }).wearTest.plug(on);
  }, headset);
const type = async (page: Page, words: string): Promise<void> => {
  await drawer(page).getByRole('textbox', { name: 'Type what you would say' }).fill(words);
  await page.keyboard.press('Enter');
};
const talk = async (page: Page): Promise<void> => {
  await button(page, 'Speak').click();
  await expect.poll(async () => (await probe(page)).open).toBe(1);
};
/** With the keys: P does nothing while Glance is open, and a click outside closes it. */
const toggleCurtain = async (page: Page): Promise<void> => {
  await page.locator('#df-ws-menu-trigger').press('Enter');
  await page.getByRole('menuitemcheckbox', { name: /^Privacy curtain/ }).press('Enter');
};
/** Long enough for a task that was wrongly saved to show up in the list. */
const nothingSaved = async (page: Page): Promise<void> => {
  await page.waitForTimeout(400);
  await expect(hubTasks(page).getByText(FERNS)).toHaveCount(0);
};

test('off, it listens to nothing; on, it says so in the Memory tab after a reload', async ({
  page,
}) => {
  await open(page);
  await expect(button(page, 'Voice and glasses')).toHaveAttribute('aria-pressed', 'false');
  await plug(page, true);
  await page.waitForTimeout(300);
  expect(await probe(page)).toEqual({ recognisers: 0, open: 0, deviceQueries: 0 });
  await expect(ask(page)).toHaveCount(0);
  await expectCleanAxe(page, 'Voice & glasses, off');

  await button(page, 'Memory').click();
  const line = drawer(page).getByText(/^Voice & glasses (On|Off)$/);
  await expect(line).toHaveText('Voice & glasses Off');
  await button(page, 'Voice & glasses').click();
  await button(page, 'Voice and glasses').click();
  await expect(ask(page)).toBeVisible();
  await page.reload();
  await expect(page.getByRole('group', { name: 'Hub workspace surface' })).toBeVisible();
  await pressLetter(page, 'g');
  await button(page, 'Memory').click();
  await expect(line).toHaveText('Voice & glasses On');
});

test('a reminder is saved once when it was finished, and never when it was stopped', async ({
  page,
}) => {
  await open(page);
  await button(page, 'Voice and glasses').click();

  await talk(page);
  await hear(page, SENTENCE);
  await expect(ask(page)).toContainText(`Hearing: ${SENTENCE}`);
  await button(page, 'Stop').click();
  expect((await probe(page)).open).toBe(0);
  await expect(ask(page)).not.toContainText('Hearing');
  await nothingSaved(page);

  await talk(page);
  await hear(page, SENTENCE);
  await button(page, 'Chat').click();
  expect((await probe(page)).open).toBe(0);
  await nothingSaved(page);
  await button(page, 'Voice & glasses').click();

  await talk(page);
  await hear(page, SENTENCE);
  await plug(page, true);
  expect((await probe(page)).open).toBe(0);
  await nothingSaved(page);

  await talk(page);
  await hear(page, SENTENCE);
  await page.keyboard.press('Escape');
  await expect(drawer(page)).toHaveCount(0);
  expect((await probe(page)).open).toBe(0);
  await nothingSaved(page);

  await pressLetter(page, 'g');
  await button(page, 'Voice & glasses').click();
  await talk(page);
  await hear(page, SENTENCE);
  await finish(page);
  await expect(answer(page).getByRole('status')).toContainText('Saved your task');
  await expect(hubTasks(page).getByText(FERNS)).toHaveCount(1);
  await expectCleanAxe(page, 'Voice & glasses, a saved reminder');
});

test('the Privacy Curtain ends the turn, saves nothing and hides what was answered', async ({
  page,
}) => {
  await open(page);
  await button(page, 'Voice and glasses').click();
  await type(page, 'Remind me tomorrow at nine to call Sam');
  await expect(answer(page).getByRole('group', { name: 'Choose one' })).toBeVisible();
  await expect(answer(page)).toContainText('call Sam');

  await talk(page);
  await hear(page, SENTENCE);
  await toggleCurtain(page);
  await expect(drawer(page).getByText('Paused while the Privacy Curtain is on')).toBeVisible();
  expect((await probe(page)).open).toBe(0);
  await expect(answer(page)).toHaveCount(0);
  await expect(ask(page)).toHaveCount(0);
  await expect(drawer(page)).not.toContainText('call Sam');
  await expect(drawer(page)).not.toContainText(FERNS);
  await expectCleanAxe(page, 'Voice & glasses behind the Privacy Curtain');
  await toggleCurtain(page);
  await expect(ask(page)).toBeVisible();
  await nothingSaved(page);
});

test('desktop glasses use the selected input and a mic test cannot save a reminder', async ({
  page,
}) => {
  await open(page);
  await page.evaluate(() => {
    const media = navigator.mediaDevices;
    media.enumerateDevices = async () =>
      [
        { kind: 'audioinput', label: 'Ray-Ban Meta microphone', deviceId: 'frames' },
        { kind: 'audiooutput', label: 'Ray-Ban Meta', deviceId: 'default' },
      ] as MediaDeviceInfo[];
    media.getUserMedia = async (options) => {
      if (JSON.stringify(options?.audio) !== JSON.stringify({ deviceId: { exact: 'frames' } })) {
        throw new Error('Unexpected input');
      }
      return new AudioContext().createMediaStreamDestination().stream;
    };
  });
  await button(page, 'Voice and glasses').click();
  await button(page, 'Controls').click();
  await button(page, 'Check devices').click();
  const picker = drawer(page).getByRole('combobox', { name: 'Microphone' });
  await picker.selectOption('frames');
  await button(page, 'Test microphone').click();
  const trackState = () =>
    page.evaluate(
      () =>
        (window as unknown as { wearTest: { track?: MediaStreamTrack } }).wearTest.track
          ?.readyState,
    );
  await expect.poll(trackState).toBe('live');
  await hear(page, SENTENCE);
  await finish(page);
  await expect(drawer(page).getByText(`Heard “${SENTENCE}”`)).toBeVisible();
  await expect.poll(trackState).toBe('ended');
  await expect(answer(page)).toHaveCount(0);
  await expect(hubTasks(page)).not.toContainText(FERNS);
  await talk(page);
  await expect.poll(trackState).toBe('live');
  await hear(page, SENTENCE);
  await plug(page, false);
  await expect.poll(trackState).toBe('ended');
  await expect(hubTasks(page)).not.toContainText(FERNS);
});

test('a confirmed headset hears names until any audio device changes', async ({ page }) => {
  await open(page);
  await button(page, 'Voice and glasses').click();
  await button(page, 'Controls').click();
  await button(page, 'Confirm headset').click();
  await expect(page.locator('.df-ws-toast').filter({ hasText: 'shows no headset' })).toBeVisible();
  await expect(button(page, 'Confirm headset')).toHaveAttribute('aria-pressed', 'false');

  await plug(page, true);
  await button(page, 'Never say names aloud').click();
  await button(page, 'Confirm headset').click();
  await expect(button(page, 'Confirm headset')).toHaveAttribute('aria-pressed', 'true');
  await type(page, 'Remind me tomorrow at 9 am to call the clinic');
  await expect(answer(page)).toContainText('Private');
  expect((await spoken(page)).at(-1)).toContain('clinic');

  await plug(page, false);
  await expect(button(page, 'Confirm headset')).toHaveAttribute('aria-pressed', 'false');
  await button(page, 'Repeat').click();
  await expect(answer(page).getByRole('status')).toContainText('That answer was private');
  expect((await spoken(page)).at(-1)).not.toContain('clinic');
});

test('without recognition on the device it does not listen, and a draft stays to be copied', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await open(page, { width: 320, onDevice: false });
  await button(page, 'Voice and glasses').press('Enter');
  await button(page, 'Speak').press('Enter');
  const toast = page.locator('.df-ws-toast');
  await expect(toast.filter({ hasText: 'cannot recognise speech on the device' })).toBeVisible();
  expect((await probe(page)).recognisers).toBe(0);

  await button(page, 'Controls').press('Enter');
  await button(page, 'Photo to draft').press('Space');
  await drawer(page)
    .getByLabel('Choose a photo')
    .setInputFiles({
      name: 'flyer.png',
      mimeType: 'image/png',
      buffer: Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
        'base64',
      ),
    });
  await drawer(page).getByLabel('I may take a photo of this.').check();
  await drawer(page)
    .getByLabel('Text on the photo')
    .fill('Garden party\nJune 5, 2099\n6 pm\nVenue: Park');
  await button(page, 'Draft an event').click();
  const drafts = drawer(page).getByRole('region', { name: 'Drafts to copy' });
  await expect(drafts).toContainText('Nothing here was sent');
  await button(page, 'Copy: Garden party').click();
  await expect(toast.filter({ hasText: 'Copied.' })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('June 5, 2099');
  await type(page, 'status check');
  await expect(answer(page).getByRole('status')).not.toContainText('drafted');
  await expect(drafts.getByLabel('Garden party', { exact: true })).toHaveValue(/Garden party/);

  await expectCleanAxe(page, 'Voice & glasses at 320 px');
  const wide = await drawer(page)
    .locator('.df-wearable')
    .evaluate((el) => {
      const right = el.getBoundingClientRect().right;
      return [...el.querySelectorAll('*')]
        .filter((n) => n.getBoundingClientRect().right > right + 1)
        .map((n) => n.className || n.tagName);
    });
  expect(wide).toEqual([]);
});

test('the keyboard reaches every control in order, with the focus in sight', async ({ page }) => {
  await open(page);
  await button(page, 'Voice and glasses').focus();
  await page.keyboard.press('Space');
  const names: string[] = [];
  for (let i = 0; i < 4; i += 1) {
    await page.keyboard.press('Tab');
    const focused = page.locator(':focus');
    names.push((await focused.getAttribute('aria-label')) ?? (await focused.innerText()).trim());
    expect(
      await focused.evaluate((el) => {
        const s = getComputedStyle(el);
        return s.outlineStyle !== 'none' || s.boxShadow !== 'none';
      }),
    ).toBe(true);
  }
  expect(names).toEqual(['Controls', 'Speak', 'Stop', 'Type what you would say']);
});
