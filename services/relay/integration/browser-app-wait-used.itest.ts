import type { Page, Request } from '@playwright/test';
import { describe, expect, it } from 'vitest';
import { interruptAt, openMessenger, pathOf, useBrowsers } from './browser.js';
import {
  confirmKey,
  dialogOf,
  openApp,
  openDialog,
  orSays,
  pressIn,
  seesChats,
  seesHeading,
} from './browser-app.js';
import {
  appWait,
  notice,
  outside,
  ready,
  typeMailCode,
  type Waiting,
} from './browser-app-waiting.js';
import { mailsTo } from './mail-sink.js';
import { useRealRelay } from './real-relay.js';
import { eventually } from './relay-harness.js';
import { masterKey } from './start-again.js';
import { newKey } from './ways.js';

/**
 * What the app says after a wait was used, and after a first setup that was interrupted (W1, S1,
 * WN, I1; D-44, D-46). Each case compares the screen with the keys that Matrix really has.
 */

const relay = useRealRelay();
const browsers = useBrowsers(relay);
const { aDayPasses, waits, startsWaiting } = appWait(relay, browsers);

const TRIED = 'Starting again was already tried. Your earlier messages may be gone for good.';
const isIdentityUpload = (request: Request): boolean =>
  pathOf(request).endsWith('/keys/device_signing/upload');
const count = (page: Page, button: string): Promise<number> =>
  dialogOf(page).getByRole('button', { name: button, exact: true }).count();
const says = (page: Page, words: string): Promise<void> =>
  dialogOf(page).getByText(words, { exact: false }).first().waitFor({ timeout: 30_000 });

/** From K1 to the press on P1, with a new code by email. */
async function toP1(page: Page, email: string, button: string): Promise<void> {
  await seesHeading(page, 'Save your recovery key');
  const known = new Set(await mailsTo(email));
  await confirmKey(page);
  await seesHeading(page, 'Confirm that it’s you');
  await ready(page, button);
  await typeMailCode(page, email, known);
}

/** The wait is over, and the page closes right after the new identity reached the server. */
async function usedAndCutOff(): Promise<Waiting> {
  const waiting = await startsWaiting();
  await waiting.page.close();
  await aDayPasses(waiting.first.person);
  const next = await openApp(waiting.second);
  await openDialog(next);
  await seesHeading(next, 'You can start again now');
  await pressIn(next, 'Go on');
  await toP1(next, waiting.first.person.email, 'Start again');
  const cut = await interruptAt(next, isIdentityUpload, 'close');
  await pressIn(next, 'Start again').catch(() => undefined);
  await cut.happened;
  // The server has a new identity, and its private keys are nowhere.
  await eventually(async () => (await masterKey(waiting.userId)) !== waiting.keyBefore);
  return waiting;
}

describe('a first setup that was interrupted, in the app', () => {
  it('goes on the same day: I1, K1, K2, P1 with a code by email, K4, and no wait', async () => {
    const ann = await browsers.newDevice();
    await openMessenger(ann);
    const { userId } = await ann.browser.lab.ids();
    await newKey(ann);
    const cut = await interruptAt(ann.browser.page, isIdentityUpload, 'close');
    const running = ann.browser.lab.run('setup').catch(() => null);
    await cut.happened;
    await running;
    await eventually(async () => (await masterKey(userId)) !== '');
    const before = await masterKey(userId);

    const page = await openApp(ann);
    await openDialog(page);
    await seesHeading(page, 'Setup didn’t finish');
    await pressIn(page, 'Set up again');
    await toP1(page, ann.person.email, 'Confirm and set up again');
    // Nothing can be lost here, so the screen has no warning and no red button.
    expect(await count(page, 'Start again')).toBe(0);
    expect(await dialogOf(page).getByText('gone for good').count()).toBe(0);
    await pressIn(page, 'Confirm and set up again');
    await dialogOf(page).getByRole('button', { name: 'Done', exact: true }).waitFor({
      timeout: 120_000,
    });
    expect(await masterKey(userId)).not.toBe(before);
    expect(await waits(ann.person)).toEqual([]);
    await pressIn(page, 'Done');
    await seesChats(page);
  });
});

describe('a wait that was used', () => {
  it('the next opening offers to finish, without "Enter my key", and needs no new wait', async () => {
    const { first, second, userId } = await usedAndCutOff();
    const replaced = await masterKey(userId);
    const page = await openApp(second);
    await openDialog(page);
    await seesHeading(page, 'You can finish starting again');
    await says(page, TRIED);
    // The key of the earlier setup opens nothing any more: the server has another identity.
    expect(await count(page, 'Enter my key')).toBe(0);
    await pressIn(page, 'Go on');
    await toP1(page, first.person.email, 'Start again');
    await pressIn(page, 'Start again');
    await seesHeading(page, 'You have started again');
    expect(await masterKey(userId)).not.toBe(replaced);
    expect(await waits(first.person)).toHaveLength(1);
    await pressIn(page, 'Done');
    await seesChats(page);
  });

  it('the link of the email then says "maybe too late", and the browser that waited claims nothing untrue', async () => {
    const { first, second, userId, keyBefore, link } = await usedAndCutOff();
    const context = await outside(first);
    try {
      const stop = await context.newPage();
      await stop.goto(link);
      await stop.getByRole('button', { name: 'Stop it' }).press('Enter');
      await stop
        .getByRole('heading', { name: 'It was stopped, but maybe too late', level: 1 })
        .waitFor();
      expect(await stop.getByText('Nothing was changed', { exact: false }).count()).toBe(0);
    } finally {
      await context.close();
    }
    expect(await waits(first.person)).toEqual([{ state: 'over', reason: 'stopped' }]);
    // It is true: the keys in Matrix are no longer the ones from before.
    expect(await masterKey(userId)).not.toBe(keyBefore);

    const page = await openApp(second);
    await openDialog(page);
    // The record of the try that was cut off decides here (row 8), so I1 opens and not W1.
    await seesHeading(page, 'Setup didn’t finish');
    await says(page, 'there is nothing here to open');
    for (const untrue of [
      'Nothing was changed',
      'Nothing was deleted',
      'Nothing has been deleted',
    ]) {
      expect(await dialogOf(page).getByText(untrue, { exact: false }).count()).toBe(0);
    }
    expect(await count(page, 'Enter my key')).toBe(0);
    expect(await count(page, 'Set up again')).toBe(1);
  });

  it('the other browser is asked whether that was the person, and not told that nothing was changed', async () => {
    const { first, userId, keyBefore } = await usedAndCutOff();
    const board = await openApp(first);
    await notice(board).waitFor({ timeout: 60_000 });
    // What happened comes before the wait: the notice of A1 takes the place of "Stop it".
    await orSays(
      board,
      'the question whether that was the person',
      notice(board)
        .getByText(/^Your messages were started again on .+\. Was that you\?$/)
        .waitFor({ timeout: 30_000 }),
    );
    expect(await notice(board).getByText('Nothing was changed', { exact: false }).count()).toBe(0);
    expect(await notice(board).getByRole('button', { name: 'Check now' }).count()).toBe(1);
    expect(await masterKey(userId)).not.toBe(keyBefore);
  });
});
