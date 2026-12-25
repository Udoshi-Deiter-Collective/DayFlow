import path from 'node:path';
import type { BrowserContext, Page } from '@playwright/test';
import { expect } from 'vitest';
import {
  addDevice,
  type Browsers,
  connectPeople,
  type Device,
  PAGE_ORIGIN,
  say,
  startRoom,
  turnOn,
} from './browser.js';
import { dialogOf, openApp, openDialog, pressIn, seesHeading } from './browser-app.js';
import { codeFor, mailsFor, mailsTo } from './mail-sink.js';
import type { RealRelay } from './real-relay.js';
import type { Person } from './relay-harness.js';
import { masterKey } from './start-again.js';
import { required } from './support.js';

/**
 * Steps of the wait in the real app that several files need: W0 to W1 in a new browser without a
 * key, a day that passes in the test database, and a browser that is signed in nowhere.
 */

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

export const notice = (page: Page) => page.getByRole('region', { name: 'DayFlow Messenger' });
export const heading = (page: Page, name: RegExp): Promise<void> =>
  dialogOf(page).getByRole('heading', { name, level: 3 }).waitFor({ timeout: 60_000 });
/** The button, once the screen has its answer from the relay. */
export const ready = (page: Page, label: string): Promise<void> =>
  dialogOf(page)
    .locator('button:not([aria-disabled])', { hasText: new RegExp(`^${label}$`) })
    .waitFor({ timeout: 60_000 });

/** The code that arrived after `known`, typed with the keyboard. */
export async function typeMailCode(
  page: Page,
  email: string,
  known: ReadonlySet<string>,
): Promise<void> {
  const code = await codeFor(email, known);
  await dialogOf(page).getByLabel('Code from the email', { exact: true }).focus();
  await page.keyboard.type(code);
}

export interface BeforeWaiting {
  readonly first: Device;
  readonly second: Device;
  readonly ben: Device;
  readonly roomId: string;
  readonly userId: string;
  readonly keyBefore: string;
  /** The second browser, on W0 and then on W1. */
  readonly page: Page;
  /** The mails that were there before W0 sent its code. */
  readonly known: ReadonlySet<string>;
}
export interface Waiting extends BeforeWaiting {
  readonly link: string;
}

export function appWait(relay: RealRelay, browsers: Browsers) {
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

  /** Ann has only her email address. A new browser of hers has no key, and stands on W0. */
  async function beforeWaiting(): Promise<BeforeWaiting> {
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
    return { first, second, ben, roomId, userId, keyBefore, page, known };
  }

  /** The same, and she starts the wait. */
  async function startsWaiting(): Promise<Waiting> {
    const before = await beforeWaiting();
    const { first, userId, keyBefore, page, known } = before;
    const { email } = first.person;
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
    return { ...before, link };
  }

  return { aDayPasses, waits, beforeWaiting, startsWaiting };
}

/** A browser that is signed in nowhere, with the app's files as the web server hands them out. */
export async function outside({ browser }: Device): Promise<BrowserContext> {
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
