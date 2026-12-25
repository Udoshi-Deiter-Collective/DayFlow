import type { Request } from '@playwright/test';
import { expect, it } from 'vitest';
import {
  addDevice,
  interruptAt,
  openMessenger,
  pathOf,
  reads,
  say,
  useBrowsers,
} from './browser.js';
import {
  backToTestPage,
  confirmKey,
  dialogOf,
  openApp,
  openDialog,
  pressIn,
  seesChats,
  seesHeading,
} from './browser-app.js';
import { appWait, heading, notice, outside, ready, typeMailCode } from './browser-app-waiting.js';
import { codeFor, mailsFor, mailsTo } from './mail-sink.js';
import { useRealRelay } from './real-relay.js';
import { eventually } from './relay-harness.js';
import { masterKey } from './start-again.js';
import { compose } from './support.js';

/**
 * The wait of 24 hours in the app itself (W0, W1), the notice above the board of the person's
 * other browser (WN), and the page behind the link of the email (S1): D-40 and D-41.
 */

const relay = useRealRelay();
const browsers = useBrowsers(relay);
const { aDayPasses, waits, beforeWaiting, startsWaiting } = appWait(relay, browsers);

it('the link in the email stops the wait, once, from a browser that is signed in nowhere', async () => {
  const { first, second, userId, keyBefore, page, link } = await startsWaiting();
  await page.close();
  const token = link.slice(link.indexOf('#') + 1);

  const context = await outside(first);
  try {
    const calls: string[] = [];
    context.on('request', (request) => {
      const { pathname } = new URL(request.url());
      if (pathname.startsWith('/v1/')) calls.push(`${request.method()} ${pathname}`);
      // The token is in the body of the one request, and nowhere else.
      expect(request.url()).not.toContain(token);
      expect(JSON.stringify(request.headers())).not.toContain(token);
    });
    const stop = await context.newPage();
    await stop.goto(link);
    await stop.getByRole('heading', { name: 'Stop this request?', level: 1 }).waitFor();
    // Opening the page asks the relay nothing and changes nothing.
    expect(calls).toEqual([]);
    expect(stop.url()).not.toContain(token);
    expect(await waits(first.person)).toEqual([{ state: 'waiting', reason: null }]);
    await stop.getByRole('button', { name: 'Stop it' }).press('Enter');
    await stop.getByRole('heading', { name: 'It was stopped', level: 1, exact: true }).waitFor();
    await stop.getByText('Nothing was changed.', { exact: false }).waitFor();
    expect(calls).toEqual(['POST /v1/messenger/reset-waits/stop']);
    expect(await waits(first.person)).toEqual([{ state: 'over', reason: 'stopped' }]);

    // The same link again: nothing to stop, and nothing about the account.
    const again = await context.newPage();
    await again.goto(link);
    await again.getByRole('button', { name: 'Stop it' }).press('Enter');
    await again.getByRole('heading', { name: 'There is nothing to stop', level: 1 }).waitFor();
    expect(await context.cookies()).toEqual([]);
  } finally {
    await context.close();
  }

  // The browser that waited says so at its next opening, and nothing was changed.
  const back = await openApp(second);
  await openDialog(back);
  await seesHeading(back, 'The wait has ended');
  await dialogOf(back)
    .getByText('Someone stopped it, on a signed-in device or with the link in the email.', {
      exact: false,
    })
    .waitFor();
  expect(await masterKey(userId)).toBe(keyBefore);
});

it('the other browser shows the notice above its board, and "Stop it" there ends the wait', async () => {
  const { first, second, userId, keyBefore, page } = await startsWaiting();
  await page.close();

  const board = await openApp(first);
  await notice(board).waitFor({ timeout: 60_000 });
  expect(await notice(board).getByRole('status').innerText()).toMatch(
    /^Someone asked to start your messages again\. This can happen after .+\. If that wasn’t you, stop it\.$/,
  );
  await notice(board).getByRole('button', { name: 'Stop it' }).press('Enter');
  await notice(board)
    .getByText('It was stopped. Nothing was changed.', { exact: false })
    .waitFor({ timeout: 30_000 });
  expect(await waits(first.person)).toEqual([{ state: 'over', reason: 'stopped' }]);
  await board.close();

  const back = await openApp(second);
  await openDialog(back);
  await seesHeading(back, 'The wait has ended');
  expect(await masterKey(userId)).toBe(keyBefore);
});

it('a day later the wait is ready, and starting again finishes with one more code by email', async () => {
  const { first, second, ben, roomId, userId, keyBefore, page } = await startsWaiting();
  // The page is closed. Nothing has to stay open.
  await page.close();
  await aDayPasses(first.person);
  const { email } = first.person;

  const next = await openApp(second);
  await openDialog(next);
  await seesHeading(next, 'You can start again now');
  await pressIn(next, 'Go on');
  await seesHeading(next, 'Save your recovery key');
  const known = new Set(await mailsTo(email));
  await confirmKey(next);
  await seesHeading(next, 'Confirm that it’s you');
  await ready(next, 'Start again');
  await typeMailCode(next, email, known);
  await pressIn(next, 'Start again');
  await seesHeading(next, 'You have started again');
  expect(await masterKey(userId)).not.toBe(keyBefore);
  await pressIn(next, 'Done');
  await seesChats(next);
  await next.close();

  // Ben's next message arrives in the browser that started again.
  const lab = await backToTestPage(second);
  await openMessenger(lab);
  await say(ben, lab, roomId, 'after the wait');
  await reads(lab.browser, roomId, 'after the wait');
});

it('a lost answer to "Start the wait" is said as it is, and "Check again" finds the one wait', async () => {
  const { first, userId, keyBefore, page, known } = await beforeWaiting();
  const { email } = first.person;
  // The relay gets the request and begins the wait; its answer never arrives, and neither does
  // the answer to the question that the app asks next, before it says a word about the wait.
  const isStartOrLook = (request: Request): boolean =>
    (request.method() === 'POST' && pathOf(request) === '/v1/messenger/reset-waits') ||
    (request.method() === 'GET' && pathOf(request) === '/v1/messenger/identity-check');
  const cut = await interruptAt(page, isStartOrLook, 'lost');
  await typeMailCode(page, email, known);
  await page.keyboard.press('Enter');
  await cut.happened;
  await dialogOf(page)
    .getByText(/We don’t know yet if the wait has begun/)
    .first()
    .waitFor({ timeout: 60_000 });
  expect(await waits(first.person)).toEqual([{ state: 'waiting', reason: null }]);

  await cut.restore();
  await pressIn(page, 'Check again');
  await heading(page, /^You can start again after /);
  // One wait and one announcement, whatever the screen had to ask twice.
  expect(await waits(first.person)).toEqual([{ state: 'waiting', reason: null }]);
  const told = (await mailsFor(email)).filter(({ subject }) =>
    subject.includes('someone asked to start your messages again'),
  );
  expect(told).toHaveLength(1);
  expect(await masterKey(userId)).toBe(keyBefore);
  await page.close();
});

it('another browser of hers without a key says that the wait began elsewhere, and stops it', async () => {
  const { first, second, userId, keyBefore, page } = await startsWaiting();
  await page.close();
  const third = await addDevice(browsers, first);
  await third.browser.page.close();

  // ---- W1 in a sign-in that did not start it: in the place of L2, not at the opening ----
  const other = await openApp(third);
  await openDialog(other);
  await seesHeading(other, 'Enter your recovery key');
  await pressIn(other, 'I don’t have my key');
  await seesHeading(other, 'Look for your key first');
  await pressIn(other, 'I have no key and no device');
  await heading(other, /^You can start again after /);
  await dialogOf(other)
    .getByText('This was not started in this sign-in. If that wasn’t you, stop it now.', {
      exact: false,
    })
    .waitFor();
  expect(await waits(first.person)).toEqual([{ state: 'waiting', reason: null }]);
  await pressIn(other, 'Stop it');
  await eventually(async () => (await waits(first.person)).at(0)?.state === 'over', {
    timeoutMs: 60_000,
  });
  expect(await waits(first.person)).toEqual([{ state: 'over', reason: 'stopped' }]);
  await dialogOf(other)
    .getByText('The wait was stopped. Nothing was changed.', { exact: false })
    .waitFor({ timeout: 60_000 });
  expect(await masterKey(userId)).toBe(keyBefore);
  await other.close();

  // The browser that waited hears of the end at its next opening.
  const back = await openApp(second);
  await openDialog(back);
  await seesHeading(back, 'The wait has ended');
});

it('with the mail server off W0 says that the wait has not begun, and a new code begins it later', async () => {
  const { first, userId, keyBefore, page, known } = await beforeWaiting();
  const { email } = first.person;
  const code = await codeFor(email, known);
  await compose('stop', 'mail-sink');
  try {
    await dialogOf(page).getByLabel('Code from the email', { exact: true }).focus();
    await page.keyboard.type(code);
    await page.keyboard.press('Enter');
    // The announcement could not be sent, so there is no wait: not on the screen, not in the database.
    await dialogOf(page)
      .getByText(/We couldn’t send the email, so the wait has not begun\./)
      .first()
      .waitFor({ timeout: 60_000 });
    expect(await waits(first.person)).toEqual([]);
  } finally {
    await compose('start', 'mail-sink');
    await eventually(async () => Array.isArray(await mailsTo(email).catch(() => null)), {
      timeoutMs: 60_000,
    });
  }

  // The used code is never sent again: the next press only asks for a new one.
  const before = new Set(await mailsTo(email));
  await ready(page, 'Start the wait');
  await pressIn(page, 'Start the wait');
  await dialogOf(page).getByText('We sent you a new code.').first().waitFor({ timeout: 60_000 });
  expect(await waits(first.person)).toEqual([]);
  await typeMailCode(page, email, before);
  await page.keyboard.press('Enter');
  await heading(page, /^You can start again after /);
  expect(await waits(first.person)).toEqual([{ state: 'waiting', reason: null }]);
  expect(await masterKey(userId)).toBe(keyBefore);
  await page.close();
});
