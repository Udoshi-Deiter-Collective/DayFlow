import { setTimeout as sleep } from 'node:timers/promises';
import type { Page } from '@playwright/test';
import { expect, it } from 'vitest';
import { codeOf } from '../src/auth/step-up-harness.js';
import { utcDateTime } from '../src/messenger/security-notice-worker.js';
import {
  addDevice,
  connectPeople,
  type Device,
  openMessenger,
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
import { mailsFor } from './mail-sink.js';
import { useRealRelay } from './real-relay.js';
import { eventually, type Person } from './relay-harness.js';
import { masterKey } from './start-again.js';
import { text } from './support.js';

/**
 * Starting again in the app itself (L1, L2, K1, K2, P1, K3, K4), and what the person's other
 * browser then shows: the notice above the board, A1 and A2 (UI-SPEC section 9, rows 4 and 14).
 */

const relay = useRealRelay();
const browsers = useBrowsers(relay);

const DAY_AND_MORE_SECONDS = 25 * 60 * 60;
const TOTP_STEP_MS = 30_000;
/** Every time that the choice of the method looks at, as `start-again.ts` moves them. */
const TIMES: Readonly<Record<string, readonly [string, readonly string[]]>> = {
  accounts: ['id', ['created_at', 'email_verified_at']],
  passkey_credentials: ['account_id', ['created_at']],
  totp_factors: ['account_id', ['created_at', 'verified_at']],
  refresh_sessions: ['account_id', ['created_at']],
  audit_events: ['account_id', ['created_at']],
};

interface Authenticator {
  readonly secret: string;
  /** No code up to this step works again. */
  usedStep: number;
}

/** An authenticator app that is older than a day. Sign-ins after this count as newer than it. */
async function withOldAuthenticator(person: Person): Promise<Authenticator> {
  const setup = await relay.api(person, 'POST', 'auth/totp/enroll', {});
  expect(setup.status).toBe(200);
  const secret = text(setup.json['secret']);
  const usedStep = Math.floor(Date.now() / TOTP_STEP_MS);
  const verified = await relay.api(person, 'POST', 'auth/totp/verify', { code: codeOf(secret) });
  expect(verified.status).toBe(200);
  for (const [table, [key, columns]] of Object.entries(TIMES)) {
    const moved = columns.map((c) => `${c} = ${c} - $1 * INTERVAL '1 second'`).join(', ');
    await relay
      .live()
      .owner.query(`UPDATE ${table} SET ${moved} WHERE ${key} = $2`, [
        DAY_AND_MORE_SECONDS,
        person.accountId,
      ]);
  }
  return { secret, usedStep };
}

/** A code that was not used yet, typed into P1 with the keyboard, once the screen is ready for it. */
async function typeCode(page: Page, app: Authenticator): Promise<void> {
  // While the relay is asked which proof counts, the button says that it can't be used yet.
  await dialogOf(page)
    .locator('button:not([aria-disabled])', { hasText: /^Start again$/ })
    .waitFor({ timeout: 60_000 });
  while (Math.floor(Date.now() / TOTP_STEP_MS) + 1 <= app.usedStep) await sleep(1_000);
  app.usedStep = Math.floor(Date.now() / TOTP_STEP_MS) + 1;
  await dialogOf(page).getByLabel('Code', { exact: true }).focus();
  await page.keyboard.type(codeOf(app.secret, 1));
}

const notice = (page: Page) => page.getByRole('region', { name: 'DayFlow Messenger' });
const markOf = async (person: Person): Promise<Readonly<Record<string, unknown>> | null> => {
  const { status, json } = await relay.api(person, 'GET', 'messenger/restart-mark');
  expect(status).toBe(200);
  return (json['mark'] ?? null) as Readonly<Record<string, unknown>> | null;
};
const SUBJECT = 'DayFlow security notice: your messages were started again';
const notices = async (email: string): Promise<number> =>
  (await mailsFor(email)).filter(({ subject }) => subject === SUBJECT).length;

/** From R1 to K4, with the keyboard only. */
async function startAgainFromR1(page: Page, app: Authenticator): Promise<string> {
  await seesHeading(page, 'Enter your recovery key');
  await pressIn(page, 'I don’t have my key');
  await seesHeading(page, 'Look for your key first');
  await pressIn(page, 'I have no key and no device');
  await seesHeading(page, 'Start again without your old messages?');
  await dialogOf(page).getByText('Nothing is deleted until the last step.').waitFor();
  await pressIn(page, 'Continue without them');
  await seesHeading(page, 'Save your recovery key');
  const key = await confirmKey(page);
  await seesHeading(page, 'Confirm that it’s you');
  await typeCode(page, app);
  await pressIn(page, 'Start again');
  await seesHeading(page, 'You have started again');
  return key;
}

interface Elsewhere {
  readonly ben: Device;
  /** Ann's first browser, which holds the keys of the earlier setup. Its page is closed. */
  readonly first: Device;
  /** The browser that started again. Its page is closed. */
  readonly second: Device;
  readonly roomId: string;
  readonly userId: string;
  readonly app: Authenticator;
  readonly newKey: string;
  /** The identity in Matrix after the start. */
  readonly after: string;
}

/** Ann wrote with Ben, then a new browser of hers started again without the key. */
async function startedAgainElsewhere(): Promise<Elsewhere> {
  const [ann, ben] = [await browsers.newDevice(), await browsers.newDevice()];
  await connectPeople(relay, ann.person, ben.person);
  const oldKey = await turnOn(ann);
  await turnOn(ben);
  const roomId = await startRoom(ann, ben);
  await say(ben, ann, roomId, 'before');
  const { userId } = await ann.browser.lab.ids();
  const before = await masterKey(userId);
  const app = await withOldAuthenticator(ann.person);
  // The first browser signs in again, so that its sign-in is newer than the authenticator.
  const first: Device = {
    browser: ann.browser,
    person: await browsers.signIn(ann.browser, ann.person.email),
  };
  await ann.browser.page.close();
  const second = await addDevice(browsers, first);
  await second.browser.page.close();
  expect(await markOf(first.person)).toBeNull();
  expect(await notices(ann.person.email)).toBe(0);

  // ---- The new browser, with no key and no use of another device ----
  const page = await openApp(second);
  await openDialog(page);
  const newKey = await startAgainFromR1(page, app);
  expect(newKey).not.toBe(oldKey);
  const after = await masterKey(userId);
  expect(after).not.toBe(before);
  await pressIn(page, 'Done');
  await seesChats(page);
  // The browser that did it is not asked, and shows no notice.
  expect(await markOf(second.person)).toMatchObject({ byThisDevice: true, mustAnswer: false });
  await expect.poll(() => notice(page).count()).toBe(0);
  await page.close();
  return { ben, first, second, roomId, userId, app, newKey, after };
}

it('starts again in a new browser without the key, and asks the first browser "Was that you?"', async () => {
  const { first, second, userId, app, newKey, after } = await startedAgainElsewhere();
  const ann = first;

  // ---- The relay tells the other browser, and the email arrives ----
  const mark = await markOf(first.person);
  expect(mark).toMatchObject({ byThisDevice: false, answer: null, mustAnswer: true });
  await eventually(async () => (await notices(ann.person.email)) === 1, { timeoutMs: 60_000 });

  const board = await openApp(first);
  await notice(board).waitFor({ timeout: 60_000 });
  const said = await notice(board).getByRole('status').innerText();
  expect(said).toMatch(/^Your messages were started again on .+ at .+\. Was that you\?$/);
  // The time is the relay's: the same instant that the mark names.
  const shown = new Date(text(mark?.['at']));
  const day = shown.toLocaleDateString('en-US', { day: 'numeric', month: 'long' });
  expect(said).toContain(day);
  await notice(board).getByRole('button', { name: 'Check now' }).press('Enter');
  await seesHeading(board, 'Your messages were started again');
  // This browser holds the keys of the earlier setup, and nothing of it was deleted.
  await dialogOf(board)
    .getByText('This device still has its copy of your earlier messages.')
    .waitFor({ timeout: 30_000 });
  const stores = `indexedDB.databases().then((all) =>
    all.filter(({ name }) => name.endsWith('::matrix-sdk-crypto')).length)`;
  expect(await board.evaluate(stores)).toBe(1);

  // Closing answers nothing.
  await board.keyboard.press('Escape');
  await dialogOf(board).waitFor({ state: 'hidden' });
  expect(await markOf(first.person)).toMatchObject({ answer: null, mustAnswer: true });

  // ---- "No": A2, kept by the relay, and it returns at each opening ----
  await openDialog(board);
  await seesHeading(board, 'Your messages were started again');
  await pressIn(board, 'No, protect my account');
  await seesHeading(board, 'Protect your account now');
  expect(await markOf(first.person)).toMatchObject({ answer: 'not_me', mustAnswer: false });
  await dialogOf(board).getByText('Stay signed in on this one').waitFor({ timeout: 30_000 });
  await expect.poll(() => notice(board).count()).toBe(0);
  expect(await board.evaluate(stores)).toBe(1);
  await board.keyboard.press('Escape');
  await dialogOf(board).waitFor({ state: 'hidden' });
  await board.reload();
  await openDialog(board);
  await seesHeading(board, 'Protect your account now');

  // ---- From A2 the way back to messaging: start again here, with a key that only Ann has ----
  await pressIn(board, 'Start again');
  await seesHeading(board, 'Start again without your old messages?');
  await dialogOf(board).getByRole('button', { name: 'Go back', exact: true }).waitFor();
  expect(await dialogOf(board).getByRole('button', { name: 'Enter my key' }).count()).toBe(0);
  await pressIn(board, 'Continue without them');
  await seesHeading(board, 'Save your recovery key');
  const third = await confirmKey(board);
  await seesHeading(board, 'Confirm that it’s you');
  await typeCode(board, app);
  await pressIn(board, 'Start again');
  await seesHeading(board, 'You have started again');
  expect(third).not.toBe(newKey);
  expect(await masterKey(userId)).not.toBe(after);
  await board.close();

  // Now the browser of the first start is the one that is asked.
  expect(await markOf(second.person)).toMatchObject({ byThisDevice: false, mustAnswer: true });
  expect(await markOf(first.person)).toMatchObject({ byThisDevice: true, mustAnswer: false });
  await eventually(async () => (await notices(ann.person.email)) === 2, { timeoutMs: 60_000 });
  const warned = await openApp(second);
  await notice(warned).waitFor({ timeout: 60_000 });
  await warned.close();
});

it('"Yes, that was me" asks for the new key, and this browser keeps its earlier messages', async () => {
  const { ben, first, roomId, newKey, after, userId } = await startedAgainElsewhere();
  const mark = await markOf(first.person);
  const at = text(mark?.['at']);
  const minute = `:${String(new Date(at).getUTCMinutes()).padStart(2, '0')}`;

  // The email and the notice name the same minute: the relay's, in UTC there and local time here.
  await eventually(async () => (await notices(first.person.email)) === 1, { timeoutMs: 60_000 });
  const mail = (await mailsFor(first.person.email)).find(({ subject }) => subject === SUBJECT);
  expect(mail?.text).toContain(`On ${utcDateTime(at)},`);
  const board = await openApp(first);
  await notice(board).waitFor({ timeout: 60_000 });
  // A browser may write the hour in two ways; the minute is the same in both.
  expect(await notice(board).getByRole('status').innerText()).toMatch(
    new RegExp(`${minute}( [AP]M)?\\. Was that you\\?$`),
  );

  await notice(board).getByRole('button', { name: 'Check now' }).press('Enter');
  await seesHeading(board, 'Your messages were started again');
  await pressIn(board, 'Yes, that was me');
  await seesHeading(board, 'Enter your recovery key');
  expect(await markOf(first.person)).toMatchObject({ answer: 'me', mustAnswer: false });
  await dialogOf(board)
    .getByText('This device may be the only one that still has your earlier messages.')
    .waitFor({ timeout: 30_000 });
  await expect.poll(() => notice(board).count()).toBe(0);

  // The new key makes this browser a device of the new setup, and nothing here is deleted for it.
  await dialogOf(board).getByLabel('Recovery key').focus();
  await board.keyboard.type(newKey);
  await pressIn(board, 'Open my messages');
  await seesHeading(board, 'Your messages are back').catch(async (error: unknown) => {
    throw new Error(`After the new key: ${await dialogOf(board).innerText()}`, { cause: error });
  });
  await pressIn(board, 'Done');
  await seesChats(board);
  await board.close();
  expect(await masterKey(userId)).toBe(after);

  const here = await backToTestPage(first);
  await openMessenger(here);
  expect(await here.browser.lab.inspect()).toMatchObject({ kind: 'complete', thisDevice: 'ready' });
  await reads(here.browser, roomId, 'before');
  await say(here, ben, roomId, 'after');
});
