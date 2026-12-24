import type { Page, Request, Route } from '@playwright/test';

/** Plays a release: from now on the server has another build than the one the page came from. */

export const NEXT_ID = 'next-build-id-01';
const META = /(name="dayflow-build" content=")[^"]*/;

const isPage = (url: URL): boolean =>
  /^\/(|login|hub|overview|orbit|saved|alpha\/index\.html)$/.test(url.pathname);

/** Give the pages of both clients this id from the next load on. */
export const servePages = (page: Page, id: string): Promise<void> =>
  page.route(isPage, async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, body: (await response.text()).replace(META, `$1${id}`) });
  });
export const serveId = (page: Page, id: string): Promise<void> =>
  page.route('**/version.json', (route) => route.fulfill({ json: { build: id } }));
export const answerId = (page: Page, answer: (route: Route) => Promise<void>): Promise<void> =>
  page.route('**/version.json', answer);

export const release = async (page: Page, id = NEXT_ID): Promise<void> => {
  await servePages(page, id);
  await serveId(page, id);
};

/** Every question the page asks from now on. */
export const questions = (page: Page): Request[] => {
  const asked: Request[] = [];
  page.on('request', (request) => {
    if (request.url().endsWith('/version.json')) asked.push(request);
  });
  return asked;
};

export const setVisible = (page: Page, visible: boolean): Promise<void> =>
  page.evaluate(
    (state) => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
      document.dispatchEvent(new Event('visibilitychange'));
    },
    visible ? 'visible' : 'hidden',
  );

/**
 * Let more than a minute pass for the page. It may have asked already: Chromium reports a network
 * change, and fails what is loading, whenever a container starts or stops on the machine.
 */
export const passTheGap = (page: Page): Promise<void> =>
  page.evaluate(() => {
    const now = Date.now.bind(Date);
    Date.now = () => now() + 61_000;
  });

/** Look away and come back, and wait for the answer that this brings. */
export const comeBack = async (page: Page): Promise<void> => {
  const answered = page.waitForEvent('requestfinished', (r) => r.url().endsWith('/version.json'));
  await passTheGap(page);
  await setVisible(page, false);
  await setVisible(page, true);
  await answered;
};
