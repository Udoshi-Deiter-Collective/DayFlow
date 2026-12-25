import { expect, type Locator, type Page, type Route } from '@playwright/test';
import { STATES_URL } from './slot.js';

/** The messenger in the built app, with a pretended relay. */

export const ACCOUNT_ID = '01ARZ3NDEKTSV4RRFFQ69G5FAV';
export const NOTE = 'dayflow-messenger-note';
export { STATES_URL };

export interface Reply {
  readonly status: number;
  readonly body: unknown;
}
/** Null: the connection breaks. */
export type Answer = Reply | null | (() => Reply | null | Promise<Reply | null>);

export const ok = (body: unknown): Reply => ({ status: 200, body });
export const refusal = (status: number, code: string): Reply => ({
  status,
  body: { error: { code, message: 'No.' } },
});
export const RENEWED = ok({
  accessToken: 'test-token',
  account: { id: ACCOUNT_ID, email: 'person@example.test', displayName: 'Person' },
  device: { id: 'device-1', label: 'Test browser' },
  deviceStatus: 'approved',
});
export const PROFILE = {
  ageBand: '18+',
  displayName: 'Ann',
  isReviewPending: false,
  isAvailable: true,
};
export const NO_PROFILE = { ...PROFILE, ageBand: null, displayName: null, isAvailable: false };

export const accountSetToGo = (deletionScheduledFor: string | null): Reply =>
  ok({
    account: {
      id: ACCOUNT_ID,
      email: 'person@example.test',
      displayName: 'Person',
      emailVerified: true,
      deletionScheduledFor,
    },
    identities: [],
    passkeys: [],
    totpEnabled: false,
    totpRecoveryCodesRemaining: 0,
  });

export interface AppRelay {
  /** Method and path of every request to the messenger's routes. */
  readonly asked: string[];
  readonly bodies: string[];
  /** Files of the app that were loaded. */
  readonly files: string[];
  answers: Readonly<Record<string, Answer>>;
}

/** Signed in, unless `answers` say otherwise. Paths look like `PUT /v1/messenger/profile`. */
export async function openApp(
  page: Page,
  answers: Readonly<Record<string, Answer>>,
  stored: Readonly<Record<string, string>> = {},
): Promise<AppRelay> {
  const relay: AppRelay = { asked: [], bodies: [], files: [], answers };
  await page.addInitScript(
    (entries) => {
      if (sessionStorage.getItem('seeded') !== null) return;
      sessionStorage.setItem('seeded', '1');
      for (const [key, value] of entries) localStorage.setItem(key, value);
    },
    Object.entries({ df_alpha_live_account: ACCOUNT_ID, ...stored }),
  );
  page.on('request', (request) => relay.files.push(new URL(request.url()).pathname));
  await page.route('**/v1/**', async (route: Route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    const name = `${request.method()} ${pathname}`;
    if (pathname.startsWith('/v1/messenger/')) {
      relay.asked.push(name);
      relay.bodies.push(request.postData() ?? '');
    }
    const known: Readonly<Record<string, Answer>> = {
      'GET /v1/auth/providers': ok({ email: true }),
      'POST /v1/auth/refresh': RENEWED,
      'POST /v1/auth/logout': ok({ ok: true }),
      'GET /v1/account': accountSetToGo(null),
      // No wait runs. Without this answer a device without keys could open nothing but U1.
      'GET /v1/messenger/identity-check': ok({ choice: { kind: 'none' }, afterLoss: [] }),
      ...relay.answers,
    };
    const answer = known[name];
    const reply = typeof answer === 'function' ? await answer() : answer;
    if (reply === null) return route.abort('connectionreset');
    const { status, body } = reply ?? refusal(503, 'UNAVAILABLE');
    return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  });
  const refreshed = page.waitForEvent('request', (r) => r.url().endsWith('/v1/auth/refresh'));
  await page.goto('/');
  await refreshed;
  return relay;
}

export const messenger = (page: Page): Locator =>
  page.getByRole('dialog', { name: 'DayFlow Messenger' });

export async function openMessenger(page: Page): Promise<Locator> {
  await page
    .getByRole('button', { name: /messenger/i })
    .first()
    .click();
  await expect(messenger(page)).toBeVisible();
  return messenger(page);
}

export const showState = async (page: Page, state: string, more = ''): Promise<Locator> => {
  await page.goto(`${STATES_URL}/?state=${state}${more}`);
  await expect(messenger(page)).toBeVisible();
  return messenger(page);
};

/** Nothing is cut off, and no control is too small to press. */
export async function expectFits(page: Page, label: string): Promise<void> {
  const found = await messenger(page).evaluate((dialog) => {
    const body = dialog.querySelector('.df-ws-dialog__body');
    const small = [
      ...dialog.querySelectorAll(
        'button, input:not([type=radio], [type=checkbox]), .df-tune-radio, .df-msg-check',
      ),
    ]
      .map((el) => [el.textContent, el.getBoundingClientRect().height] as const)
      .filter(([, height]) => height < 43.5);
    return {
      wide:
        document.documentElement.scrollWidth > innerWidth ||
        (body !== null && body.scrollWidth > body.clientWidth),
      small,
    };
  });
  expect(found, label).toEqual({ wide: false, small: [] });
}

/** The package itself, not the small part that decides whether to load it. */
export const packageFiles = ({ files }: AppRelay): readonly string[] =>
  files.filter((path) => /chunk-client-[\w-]+\.js$|rust-crypto|matrix_sdk_crypto/.test(path));

/** What the package leaves in a browser with messages. */
export const seedStore = (page: Page, scope: string) =>
  page.evaluate(async (owner) => {
    const opened = <T>(request: IDBRequest<T>): Promise<T> =>
      new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    const prefix = 'dayflow-messenger-d1';
    for (const end of ['', '-meta']) {
      (await opened(indexedDB.open(`${prefix}::matrix-sdk-crypto${end}`))).close();
    }
    const opening = indexedDB.open('dayflow-messenger', 1);
    opening.onupgradeneeded = () => {
      opening.result.createObjectStore('stores');
      opening.result.createObjectStore('records');
    };
    const db = await opened(opening);
    const entry = {
      scope: owner,
      userId: '@u:example.test',
      deviceId: 'd1',
      prefix,
      addedAt: 1,
      current: true,
      endedAt: null,
      wrapped: { key: {}, iv: new Uint8Array(12), data: {} },
    };
    const stores = db.transaction('stores', 'readwrite').objectStore('stores');
    await opened(stores.put(entry, [owner, 'd1']));
    db.close();
    localStorage.setItem('dayflow-messenger-note', 'on');
  }, scope);
/** How many of its encryption databases are there. */
export const stores = (page: Page) =>
  page.evaluate(
    async () =>
      (await indexedDB.databases()).filter(({ name }) => name?.includes('dayflow-messenger-d1'))
        .length,
  );
