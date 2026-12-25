import { type ChildProcess, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  type Browser,
  type BrowserContext,
  chromium,
  type Page,
  type Request,
} from '@playwright/test';
import { preview } from 'vite';
import { afterAll, afterEach, beforeAll, expect } from 'vitest';
import type { LabCall } from '../../../packages/messenger/live/lab.js';
import { recordLine } from './browser-logs.js';
import { codeFor, mailsTo } from './mail-sink.js';
import type { RealRelay } from './real-relay.js';
import { eventually, newEmail, type Person } from './relay-harness.js';
import { type Json, object, required, text } from './support.js';

/**
 * Real browsers on the test page (`packages/messenger/live`), signed in through the relay as
 * shipped. The page is built before the run and served here, with `/v1` led to the relay.
 */

export const PAGE_ORIGIN = required('MESSENGER_IT_PAGE_ORIGIN');
const PAGE_DIR = required('MESSENGER_IT_PAGE_DIR');
const RELAY_URL = required('MESSENGER_IT_BUILT_RELAY_URL');

export interface TestBrowser {
  readonly context: BrowserContext;
  readonly page: Page;
  readonly lab: LabCall;
  /** Everything the pages of this context wrote, but not the browser's own lines about requests. */
  consoleText(): string;
  /** Every line of every level, of pages and their workers, with the browser's own and page errors. */
  everyLine(): string;
  /** Every address that a page of this context has been at, in order: its history. */
  addresses(): readonly string[];
  /** Every request since the context was made. */
  requests(): readonly Request[];
  /** The status of every answer since the context was made. */
  statuses(): readonly number[];
  reload(): Promise<void>;
  /** Another tab of the same browser. */
  newTab(): Promise<{ readonly page: Page; readonly lab: LabCall }>;
  close(): Promise<void>;
}

export interface Device {
  readonly browser: TestBrowser;
  readonly person: Person;
}

export type AgeBand = '13-15' | '16-17' | '18+';

export interface Browsers {
  /** Signs in through the relay's own mail code and puts the cookies into a new context. */
  newDevice(email?: string, ageBand?: AgeBand): Promise<Device>;
  /** Signs in in a browser that is there already, as anybody. */
  signIn(browser: TestBrowser, email?: string): Promise<Person>;
  approve(from: Person, pending: Person): Promise<void>;
}

const labOf = (page: Page): LabCall =>
  new Proxy({} as LabCall, {
    get:
      (_target, name) =>
      (...args: readonly unknown[]) =>
        page.evaluate(
          ([method, values]) => {
            const lab = (globalThis as unknown as { messengerLab: Record<string, unknown> })
              .messengerLab;
            return (lab[method] as (...all: readonly unknown[]) => unknown)(...values);
          },
          [String(name), args] as const,
        ),
  });

let addresses = 0;
const newAddress = (): string => {
  addresses += 1;
  return `10.3.${Math.floor(addresses / 250)}.${(addresses % 250) + 1}`;
};
const addressOf = new WeakMap<BrowserContext, string>();
/** Written by Chromium, not by a page: a request that failed or was answered with an error. */
const NETWORK_LINE = /^(Failed to load resource:|Access to fetch at )/;

/** The built app behind the web server of the live site, with nothing in between. */
async function startSite(): Promise<ChildProcess> {
  const site = spawn(
    process.execPath,
    [fileURLToPath(new URL('../../../apps/web/server.mjs', import.meta.url))],
    {
      env: {
        DAYFLOW_WEB_DIST: required('MESSENGER_IT_APP_DIR'),
        DAYFLOW_WEB_PORT: new URL(PAGE_ORIGIN).port,
        DAYFLOW_RELAY_INTERNAL_URL: RELAY_URL,
      },
      stdio: 'ignore',
    },
  );
  await eventually(() =>
    fetch(`${PAGE_ORIGIN}/healthz`).then(
      ({ ok }) => ok,
      () => false,
    ),
  );
  return site;
}

/** For Chromium: a microphone that plays a tone, granted without a question, and sound without a press. */
export const FALSE_MICROPHONE: readonly string[] = [
  '--use-fake-device-for-media-stream',
  '--use-fake-ui-for-media-stream',
  '--autoplay-policy=no-user-gesture-required',
];

/** `site`: what answers under the origin. With `app` there is no `lab`. */
export function useBrowsers(
  relay: Pick<RealRelay, 'api'>,
  site: 'test page' | 'app' = 'test page',
  args: readonly string[] = [],
): Browsers {
  let chrome: Browser | null = null;
  let server: Awaited<ReturnType<typeof preview>> | null = null;
  let app: ChildProcess | null = null;
  const open: BrowserContext[] = [];
  let contexts = 0;

  beforeAll(async () => {
    // The network of containers that have just started changes for a moment. Chromium then ends
    // every open request with ERR_NETWORK_CHANGED, also those to this computer.
    await new Promise((resolve) => setTimeout(resolve, 4_000));
    chrome = await chromium.launch({ args: [...args] });
    if (site === 'app') {
      app = await startSite();
      return;
    }
    server = await preview({
      configFile: false,
      root: PAGE_DIR,
      logLevel: 'error',
      build: { outDir: PAGE_DIR },
      preview: {
        host: '127.0.0.1',
        port: Number(new URL(PAGE_ORIGIN).port),
        strictPort: true,
        proxy: { '/v1': { target: RELAY_URL, changeOrigin: false } },
      },
    });
  });
  afterEach(async () => {
    await Promise.all(open.splice(0).map((context) => context.close()));
  });
  afterAll(async () => {
    await chrome?.close();
    await server?.close();
    app?.kill();
  });

  const newBrowser = async (): Promise<TestBrowser> => {
    if (chrome === null) throw new Error('No browser');
    contexts += 1;
    const name = `browser-${contexts}`;
    const context = await chrome.newContext();
    const address = newAddress();
    addressOf.set(context, address);
    open.push(context);
    const lines: string[] = [];
    const requests: Request[] = [];
    const statuses: number[] = [];
    const everything: string[] = [];
    const addresses: string[] = [];
    const write = (line: string): void => {
      everything.push(line);
      if (!NETWORK_LINE.test(line)) lines.push(line);
      recordLine(name, line);
    };
    // Set before the first page exists, so nothing a page or a worker writes is missed.
    context.on('console', (message) => write(message.text()));
    context.on('page', (opened) => {
      opened.on('framenavigated', (frame) => addresses.push(frame.url()));
    });
    context.on('weberror', (failure) => {
      const { name, message } = failure.error();
      write(`${name}: ${message}`);
    });
    context.on('request', (request) => {
      requests.push(request);
      recordLine(name, `${request.method()} ${request.url()}`);
    });
    context.on('requestfailed', (r) => recordLine(name, `failed: ${r.method()} ${r.url()}`));
    context.on('response', (r) => {
      statuses.push(r.status());
      if (r.status() >= 400) recordLine(name, `${r.status()}: ${r.url()}`);
    });
    await context.addInitScript((from: string) => {
      (globalThis as unknown as { messengerAddress: string }).messengerAddress = from;
    }, address);

    const openPage = async (): Promise<Page> => {
      const page = await context.newPage();
      await page.goto(PAGE_ORIGIN);
      return page;
    };
    const page = await openPage();
    return {
      context,
      page,
      lab: labOf(page),
      consoleText: () => lines.join('\n'),
      everyLine: () => everything.join('\n'),
      addresses: () => addresses,
      requests: () => requests,
      statuses: () => statuses,
      reload: async () => void (await page.reload()),
      newTab: async () => {
        const tab = await openPage();
        return { page: tab, lab: labOf(tab) };
      },
      close: () => context.close(),
    };
  };

  const signIn: Browsers['signIn'] = async ({ context }, email = newEmail()) => {
    const remoteAddress = addressOf.get(context) ?? '';
    const known = new Set(await mailsTo(email));
    const post = async (path: string, data: Json): Promise<Json> => {
      const response = await context.request.post(`${PAGE_ORIGIN}/v1/auth/email/${path}`, {
        data,
        headers: { 'x-forwarded-for': remoteAddress },
      });
      expect(response.ok(), `sign-in: ${path} ${response.status()}`).toBe(true);
      return object(await response.json());
    };
    const { challengeId } = await post('start', { email });
    const answer = await post('verify', { challengeId, code: await codeFor(email, known) });
    const cookies = await context.cookies(`${PAGE_ORIGIN}/v1/auth`);
    const accountId = text(object(answer['account'])['id']);
    const cookie = (name: string): string => {
      const value = cookies.find((c) => c.name === name)?.value;
      return value === undefined ? '' : `${name}=${value}`;
    };
    return {
      accountId,
      deviceId: text(object(answer['device'])['id']),
      accessToken: text(answer['accessToken']),
      refreshCookie: cookie('df_refresh'),
      deviceCookie: cookie(`df_device_${accountId}`),
      email,
      remoteAddress,
    };
  };

  return {
    signIn,
    newDevice: async (email, ageBand = '18+') => {
      const browser = await newBrowser();
      const person = await signIn(browser, email);
      if (email === undefined) {
        const profile = { ageBand, displayName: 'Someone' };
        expect((await relay.api(person, 'PUT', 'messenger/profile', profile)).status).toBe(200);
      }
      return { browser, person };
    },
    approve: async (from, pending) => {
      const { json } = await relay.api(pending, 'GET', 'devices/status');
      const body = {
        deviceId: pending.deviceId,
        verificationCode: text(json['verificationCode']),
      };
      expect((await relay.api(from, 'POST', 'devices/approve', body)).status).toBe(200);
    },
  };
}

/** Sends what the page wanted to send, from here, so that no answer and no cookie reaches it. */
async function deliver(request: Request): Promise<void> {
  const headers = Object.entries(await request.allHeaders()).filter(
    ([name]) => !/^(:|host$|connection$|content-length$|accept-encoding$)/i.test(name),
  );
  const body = request.postData();
  const response = await fetch(request.url(), {
    method: request.method(),
    headers,
    ...(body === null ? {} : { body }),
  });
  await response.arrayBuffer();
}

/**
 * 'before': the request never arrives. 'lost': it arrives, its answer does not. Both hold for every
 * repeat of the request until `restore()`, because the SDK repeats by itself after a connection
 * error (up to 4 times, after 2, 4, 8 and 16 seconds). 'close': it arrives once, and the page
 * closes before the answer.
 */
export async function interruptAt(
  page: Page,
  match: (request: Request) => boolean,
  how: 'before' | 'lost' | 'close',
): Promise<{ readonly happened: Promise<void>; restore(): Promise<void> }> {
  let report = (): void => undefined;
  const happened = new Promise<void>((resolve) => {
    report = resolve;
  });
  let isOver = false;
  await page.route('**/*', async (route, request) => {
    if (isOver || !match(request)) return route.fallback();
    if (how !== 'before') await deliver(request);
    if (how === 'close') {
      isOver = true;
      // To close the page at once would let the held request go on, and it would arrive twice.
      await page.goto('about:blank');
      await page.close();
    } else {
      await route.abort('connectionreset').catch(() => undefined);
    }
    report();
  });
  return {
    happened,
    restore: async () => {
      isOver = true;
      if (!page.isClosed()) await page.unroute('**/*');
    },
  };
}

// ---- Steps that several files need ----

export const pathOf = (request: Request): string => new URL(request.url()).pathname;
export const isMatrix = (request: Request): boolean => pathOf(request).startsWith('/_matrix/');

/** Two people in contact. The first one invites. */
export async function connectPeople(relay: RealRelay, from: Person, to: Person): Promise<void> {
  const redeemed = await relay.redeem(to, await relay.invite(from, 'link'));
  expect(redeemed.status).toBe(201);
  const path = `messenger/contacts/${text(redeemed.json['contactId'])}/accept`;
  expect((await relay.api(from, 'POST', path)).status).toBe(200);
}

export async function openMessenger({ browser, person }: Device): Promise<void> {
  expect(await browser.lab.open(person.accountId)).toBe('open');
}

/** Opens the messenger and turns it on. Answers with the recovery key. */
export async function turnOn(device: Device): Promise<string> {
  await openMessenger(device);
  const { lab } = device.browser;
  const key = await lab.prepare();
  expect(await lab.confirm(key.slice(-9))).toBe(true);
  expect(await lab.run('setup')).toMatchObject({ kind: 'done' });
  return key;
}

/** One creates the room, the other joins. Both can send afterwards. */
export async function startRoom(from: Device, to: Device): Promise<string> {
  const roomId = await from.browser.lab.createDirect((await to.browser.lab.ids()).userId);
  await eventually(async () =>
    (await to.browser.lab.conversations()).some((c) => c.roomId === roomId && c.isInvitation),
  );
  await to.browser.lab.join(roomId);
  for (const { browser } of [from, to]) {
    await eventually(async () => (await blockOf(browser, roomId)) === null);
  }
  return roomId;
}

export const blockOf = async ({ lab }: Pick<TestBrowser, 'lab'>, roomId: string) =>
  (await lab.conversations()).find((c) => c.roomId === roomId)?.blockedBy;

/** The texts that this browser can read, in order. */
export const textsIn = async (
  { lab }: Pick<TestBrowser, 'lab'>,
  roomId: string,
): Promise<readonly string[]> =>
  (await lab.timeline(roomId)).flatMap(({ body }) => (body.kind === 'text' ? [body.text] : []));

export const reads = (
  browser: Pick<TestBrowser, 'lab'>,
  roomId: string,
  message: string,
  timeoutMs = 60_000,
) => eventually(async () => (await textsIn(browser, roomId)).includes(message), { timeoutMs });

export async function say(from: Device, to: Device, roomId: string, message: string) {
  await from.browser.lab.send(roomId, message);
  await reads(to.browser, roomId, message);
}

/** Another browser of the same person, approved by the first one. */
export async function addDevice(browsers: Browsers, { person }: Device): Promise<Device> {
  const added = await browsers.newDevice(person.email);
  await browsers.approve(person, added.person);
  return added;
}
