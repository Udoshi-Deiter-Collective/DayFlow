import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, type Page, test } from '@playwright/test';
import {
  type Answer,
  type AppRelay,
  accountSetToGo,
  messenger,
  ok,
  openApp,
  openMessenger,
  packageFiles,
} from './fixtures/messenger.js';

/**
 * With the messenger off, the web app is the app of before Phase 3 (MSG-150, D-38). What it asks the
 * relay, what it keeps in the browser and what it asks the person is compared with a list that the
 * same steps recorded at the commit the phase started from.
 *
 * To record again: build that commit's web app into `apps/web/dist`, and run this file with
 * `DAYFLOW_RECORD_PHASE_BASE=1`. If this test shows a difference, the code is wrong, not the list.
 */

const RECORDED = fileURLToPath(new URL('./messenger-off.phase-base.json', import.meta.url));
const isRecording = process.env['DAYFLOW_RECORD_PHASE_BASE'] === '1';
// One after the other, so that a recording is written whole.
test.describe.configure({ mode: 'serial' });

interface Seen {
  /** Method and path of every request to the relay, each once, sorted. */
  readonly requests: readonly string[];
  /** Keys of localStorage and names of IndexedDB databases, sorted. */
  readonly stored: readonly string[];
  /** Every dialog that opened, and every question of the browser itself, in order. */
  readonly questions: readonly string[];
}
type Recording = Readonly<Record<string, Seen>>;

const DEVICE = { id: 'device-1', label: 'Test browser', status: 'approved', isCurrent: true };
const OFF: Readonly<Record<string, Answer>> = {
  'GET /v1/messenger/status': ok({ available: false }),
  'GET /v1/devices': ok({ devices: [DEVICE] }),
  'GET /v1/account/audit': ok({ events: [] }),
  'DELETE /v1/devices/device-1': ok({}),
  'DELETE /v1/account': ok({}),
  'POST /v1/account/delete/cancel': ok({}),
};
const STATUS = 'GET /v1/messenger/status';
const TEXT = 'Messenger isn’t available yet. We’re still building it.';

const account = (page: Page) => page.getByRole('dialog', { name: 'Account & devices' });
const signedOut = (page: Page) => expect(page.locator('.df-auth-head h1')).toBeVisible();
const openAccount = async (page: Page): Promise<void> => {
  await page.getByRole('button', { name: /menu/i }).first().click();
  await page.getByRole('menuitem', { name: 'Account & devices' }).click();
  await expect(account(page)).toBeVisible();
};

/** Opens the app with the messenger off and collects what `steps` cause. */
async function watch(
  page: Page,
  steps: (page: Page, relay: AppRelay) => Promise<void>,
): Promise<Seen & { readonly relay: AppRelay; readonly all: readonly string[] }> {
  const all: string[] = [];
  const questions: string[] = [];
  page.on('request', (request) => {
    const { pathname } = new URL(request.url());
    if (pathname.startsWith('/v1/')) all.push(`${request.method()} ${pathname}`);
  });
  page.on('dialog', (dialog) => {
    questions.push(`browser: ${dialog.message()}`);
    void dialog.accept();
  });
  await page.addInitScript(() => {
    const seen = new Set<Element>();
    const names: string[] = [];
    Object.assign(window, { dialogsSeen: names });
    const look = (): void => {
      for (const dialog of document.querySelectorAll('[role="dialog"], dialog[open]')) {
        if (seen.has(dialog)) continue;
        seen.add(dialog);
        const labelledBy = dialog.getAttribute('aria-labelledby') ?? '';
        const name =
          dialog.getAttribute('aria-label') ?? document.getElementById(labelledBy)?.textContent;
        // Drawn again under the same name, it is still the same dialog to the person.
        if (names.at(-1) !== (name ?? '')) names.push(name ?? '');
      }
    };
    new MutationObserver(look).observe(document, { childList: true, subtree: true });
  });
  const relay = await openApp(page, OFF);
  await expect(page.locator('main').first()).toBeVisible();
  await steps(page, relay);
  // What a step set off may arrive a moment later. Not "network idle": a busy machine never is.
  for (let seen = -1, tries = 0; seen !== all.length && tries < 20; tries += 1) {
    seen = all.length;
    await page.waitForTimeout(750);
  }
  const inPage = await page.evaluate(async () => ({
    stored: [
      ...Object.keys(localStorage),
      ...(await indexedDB.databases()).map(({ name }) => `database ${name ?? ''}`),
    ].sort(),
    dialogs: (window as unknown as { dialogsSeen: string[] }).dialogsSeen,
  }));
  return {
    relay,
    all,
    requests: [...new Set(all)].sort(),
    stored: inPage.stored,
    questions: [...questions, ...inPage.dialogs],
  };
}

const STEPS: Readonly<Record<string, (page: Page, relay: AppRelay) => Promise<void>>> = {
  'the board': async (page) => {
    await page.getByRole('button', { name: /menu/i }).first().click();
    await page.keyboard.press('Escape');
  },
  'the messenger dialog': async (page) => {
    const dialog = await openMessenger(page);
    await expect(dialog).toContainText(TEXT);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
  },
  'sign-out from the menu': async (page) => {
    await page.getByRole('button', { name: /menu/i }).first().click();
    await page.getByRole('menuitem', { name: 'Sign out' }).click();
    await signedOut(page);
  },
  'sign-out in Account & devices': async (page) => {
    await openAccount(page);
    await account(page).getByRole('button', { name: 'Sign out', exact: true }).click();
    await signedOut(page);
  },
  'sign-out of this device in the list': async (page) => {
    await openAccount(page);
    await account(page).getByRole('button', { name: 'Sign out device' }).click();
    await signedOut(page);
  },
  'sign-out on the login page': async (page) => {
    await page.goto('/#login');
    await page.reload();
    await page.getByRole('button', { name: 'Sign out', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Sign out', exact: true })).toBeHidden();
  },
  'a deletion, scheduled and cancelled': async (page, relay) => {
    await openAccount(page);
    const remove = account(page).getByRole('button', { name: /^Delete account/ });
    // The dialog has the account as it is now. The answer changes only after that.
    await expect(remove).toBeVisible();
    relay.answers = { ...relay.answers, 'GET /v1/account': accountSetToGo('2027-01-23T00:00:00Z') };
    await remove.click();
    const cancel = account(page).getByRole('button', { name: 'Cancel deletion' });
    await expect(cancel).toBeVisible();
    relay.answers = { ...relay.answers, 'GET /v1/account': accountSetToGo(null) };
    await cancel.click();
    await expect(account(page).getByRole('button', { name: /^Delete account/ })).toBeVisible();
  },
};

const recorded = (): Recording =>
  isRecording ? {} : (JSON.parse(readFileSync(RECORDED, 'utf8')) as Recording);
const recording: Record<string, Seen> = {};

for (const [name, steps] of Object.entries(STEPS)) {
  test(`with the messenger off, nothing is new: ${name}`, async ({ page }) => {
    const { relay, all, requests, stored, questions } = await watch(page, steps);
    if (isRecording) {
      recording[name] = { requests, stored, questions };
      writeFileSync(RECORDED, `${JSON.stringify(recording, null, 2)}\n`);
      return;
    }
    const atBase = recorded();
    const before = atBase[name];
    expect(before, 'recorded at the start of the phase').toBeDefined();
    const opensDialog = name === 'the messenger dialog';
    // Exactly one new request, and only when the dialog is opened (D-38). Which of the requests of
    // a starting page are out before a sign-out ends them is chance, so "new" is: asked in no step
    // at the start of the phase.
    const known = new Set(Object.values(atBase).flatMap((seen) => seen.requests));
    expect(requests.filter((request) => !known.has(request))).toEqual(opensDialog ? [STATUS] : []);
    // What the step itself asks for is asked as before.
    const atStart = new Set(atBase['the board']?.requests ?? []);
    const ofTheStep = (before?.requests ?? []).filter((request) => !atStart.has(request));
    expect(requests).toEqual(expect.arrayContaining(ofTheStep));
    expect(all.filter((request) => request === STATUS)).toHaveLength(opensDialog ? 1 : 0);
    expect(relay.asked.filter((request) => request !== STATUS)).toEqual([]);
    expect(stored).toEqual(before?.stored);
    expect(questions).toEqual(before?.questions);
    // No part of the messenger's package, and not the question before a sign-out.
    expect(packageFiles(relay)).toEqual([]);
    expect(relay.files.filter((path) => /SignOutGuard|matrix/i.test(path))).toEqual([]);
    expect(stored.filter((key) => /messenger|matrix/i.test(key))).toEqual([]);
  });
}

test('the dialog says what it said before, and can be closed', async ({ page }) => {
  test.skip(isRecording, 'nothing to record');
  await openApp(page, OFF);
  const dialog = await openMessenger(page);
  await expect(dialog).toContainText(TEXT);
  await expect(dialog.getByRole('button')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(messenger(page)).toBeHidden();
});
