import path from 'node:path';
import type { BrowserContext, Page } from '@playwright/test';
import { expect, it } from 'vitest';
import {
  addDevice,
  connectPeople,
  type Device,
  openMessenger,
  PAGE_ORIGIN,
  reads,
  say,
  startRoom,
  turnOn,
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
import { codeFor, mailsFor, mailsTo } from './mail-sink.js';
import { useRealRelay } from './real-relay.js';
import type { Person } from './relay-harness.js';
import { masterKey } from './start-again.js';
import { required } from './support.js';

/**
 * The wait of 24 hours in the app itself (W0, W1), the notice above the board of the person's
 * other browser (WN), and the page behind the link of the email (S1): D-40 and D-41.
 */

const relay = useRealRelay();
const browsers = useBrowsers(relay);
const APP_DIR = required('MESSENGER_IT_APP_DIR');

const DAY_AND_MORE_SECONDS = 25 * 60 * 60;
const WAIT_TIMES = ['created_at', 'counted_at', 'started_at', 'ends_at', 'usable_until'];
/** Every time that the relay weighs for this account. Moved together, their order stays. */
const TIMES: Readonly<Record<string, readonly [string, readonly string[]]>> = {
  accounts: ['id', ['created_at', 'email_verified_at']],
  refresh_sessions: ['account_id', ['created_at']],
  audit_events: ['account_id', ['created_at']],
  messenger_reset_waits: ['account_id', [...WAIT_TIMES, 'ended_at', 'shown_at']],
};

/** A day and an hour pass for this account. */
async function aDayPasses({ accountId }: Person): Promise<void> {
  for (const [table, [key, columns]] of Object.entries(TIMES)) {
    const moved = columns.map((c) => `${c} = ${c} - $1 * INTERVAL '1 second'`).join(', ');
    await relay
      .live()
      .owner.query(`UPDATE ${table} SET ${moved} WHERE ${key} = $2`, [
        DAY_AND_MORE_SECONDS,
        accountId,
      ]);
  }
}

const waits = async ({ accountId }: Person) =>
  (
    await relay
      .live()
      .owner.query<{ state: string; reason: string | null }>(
        'SELECT state, reason FROM messenger_reset_waits WHERE account_id = $1 ORDER BY created_at',
        [accountId],
      )
  ).rows;

const notice = (page: Page) => page.getByRole('region', { name: 'DayFlow Messenger' });
const heading = (page: Page, name: RegExp): Promise<void> =>
  dialogOf(page).getByRole('heading', { name, level: 3 }).waitFor({ timeout: 60_000 });
/** The button, once the screen has its answer from the relay. */
const ready = (page: Page, label: string): Promise<void> =>
  dialogOf(page)
    .locator('button:not([aria-disabled])', { hasText: new RegExp(`^${label}$`) })
    .waitFor({ timeout: 60_000 });

/** The code that arrived after `known`, typed with the keyboard. */
async function typeMailCode(page: Page, email: string, known: ReadonlySet<string>): Promise<void> {
  const code = await codeFor(email, known);
  await dialogOf(page).getByLabel('Code from the email', { exact: true }).focus();
  await page.keyboard.type(code);
}

interface Waiting {
  readonly first: Device;
  readonly second: Device;
  readonly ben: Device;
  readonly roomId: string;
  readonly userId: string;
  readonly keyBefore: string;
  /** The second browser, on W1. */
  readonly page: Page;
  readonly link: string;
}

/** Ann has only her email address. A new browser of hers has no key, and starts the wait. */
async function startsWaiting(): Promise<Waiting> {
  const [first, ben] = [await browsers.newDevice(), await browsers.newDevice()];
  await connectPeople(relay, first.person, ben.person);
  await turnOn(first);
  await turnOn(ben);
  const roomId = await startRoom(first, ben);
  await say(ben, first, roomId, 'before');
  const { userId } = await first.browser.lab.ids();
  const keyBefore = await masterKey(userId);
  await aDayPasses(first.person);
  await first.browser.page.close();
  const second = await addDevice(browsers, first);
  await second.browser.page.close();
  const { email } = first.person;

  const page = await openApp(second);
  await openDialog(page);
  await seesHeading(page, 'Enter your recovery key');
  await pressIn(page, 'I don’t have my key');
  await seesHeading(page, 'Look for your key first');
  await pressIn(page, 'I have no key and no device');
  await seesHeading(page, 'Start again without your old messages?');
  const known = new Set(await mailsTo(email));
  await pressIn(page, 'Continue without them');
  // ---- W0: nothing has begun, and the screen says how long it takes ----
  await seesHeading(page, 'First, a wait of about 24 hours');
  await ready(page, 'Start the wait');
  expect(await waits(first.person)).toEqual([]);
  await typeMailCode(page, email, known);
  await page.keyboard.press('Enter');
  // ---- W1 ----
  await heading(page, /^You can start again after /);
  await dialogOf(page).getByText('We sent an email about this.', { exact: false }).waitFor();
  expect(await waits(first.person)).toEqual([{ state: 'waiting', reason: null }]);
  expect(await masterKey(userId)).toBe(keyBefore);

  // ---- The announcement: M1, with one link, which leads to S1 ----
  const told = (await mailsFor(email)).filter(({ subject }) =>
    subject.includes('someone asked to start your messages again'),
  );
  expect(told).toHaveLength(1);
  const text = told[0]?.text ?? '';
  expect(text).toContain('about 24 hours after this email was sent');
  expect(text).toContain('UTC');
  expect(text).toContain('It never asks for a password, a code or a key.');
  const links = text.match(/https?:\/\/\S+/g) ?? [];
  expect(links).toHaveLength(1);
  const link = links[0] ?? '';
  expect(link).toMatch(
    new RegExp(
      `^${PAGE_ORIGIN.replaceAll('.', '\\.')}/stop-start-again\\.html#[A-Za-z0-9_-]{20,}$`,
    ),
  );
  return { first, second, ben, roomId, userId, keyBefore, page, link };
}

/** A browser that is signed in nowhere, with the app's files as the web server hands them out. */
async function outside({ browser }: Device): Promise<BrowserContext> {
  const chrome = browser.context.browser();
  if (chrome === null) throw new Error('No browser');
  const context = await chrome.newContext();
  await context.route(`${PAGE_ORIGIN}/**`, (route, request) => {
    const { pathname } = new URL(request.url());
    if (pathname.startsWith('/v1/')) return route.fallback();
    return route
      .fulfill({ path: path.join(APP_DIR, path.normalize(pathname)) })
      .catch(() => route.fulfill({ status: 404 }));
  });
  return context;
}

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
  expect((await waits(first.person)).map(({ state }) => state)).toEqual(['over']);
  await pressIn(next, 'Done');
  await seesChats(next);
  await next.close();

  // Ben's next message arrives in the browser that started again.
  const lab = await backToTestPage(second);
  await openMessenger(lab);
  await say(ben, lab, roomId, 'after the wait');
  await reads(lab.browser, roomId, 'after the wait');
});
