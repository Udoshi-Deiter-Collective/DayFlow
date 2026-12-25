import { randomBytes, randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Page, Request } from '@playwright/test';
import { expect, it } from 'vitest';
import type { ActiveComparison } from '../../../packages/messenger/src/contract.js';
import {
  addDevice,
  blockOf,
  type Device,
  interruptAt,
  openMessenger,
  pathOf,
  reads,
  say,
  type TestBrowser,
  useBrowsers,
} from './browser.js';
import {
  backToTestPage,
  confirmKey,
  introduce,
  openApp,
  pressIn,
  seesChats,
  seesHeading,
} from './browser-app.js';
import { chatOfTwo, meetByLink, open, sees, write } from './browser-app-people.js';
import { backedUp } from './browser-stores.js';
import {
  type Exception,
  examine,
  findings,
  type Secret,
  type SecretKind,
  storedIn,
} from './canary.js';
import { mailsFor } from './mail-sink.js';
import { useRealRelay } from './real-relay.js';
import { eventually, newEmail } from './relay-harness.js';
import { at, expectRefused, V3 } from './rooms.js';
import { masterKey } from './start-again.js';
import { MATRIX_PROXY_URL, matrix } from './support.js';
import { DAY_MS } from './wait-steps.js';
import { lab, newKey, type Way, ways } from './ways.js';

/**
 * The whole life of a message, in the app as built and with the package on the test page, and then
 * the search of every place for what only the two browsers may know (D-09, D-23, MSG-161).
 *
 * If something is found: stop and report the place. Never take the place off the list, and never
 * change what is looked for.
 */

const relay = useRealRelay();
const browsers = useBrowsers(relay);
const { later, announcements, linkIn, stopByToken, begun, permitted } = ways(relay);

/** Where a secret is by design. Each names one place, and the reason. */
const EXCEPTIONS: readonly Exception[] = [
  {
    secret: 'Matrix token',
    place: 'requests of the browsers',
    reason: 'the browser signs in to Synapse with it, in a header and in the refresh',
  },
  {
    secret: 'Matrix token',
    place: 'Synapse database',
    reason: 'Synapse keeps the tokens it has given out, to recognize them',
  },
  {
    secret: 'relay token',
    place: 'requests of the browsers',
    reason: 'the page sends it to the relay with every request',
  },
  {
    secret: 'code of the identity check',
    place: 'mail sink',
    reason: 'the code is sent by email',
  },
  {
    secret: 'token that stops a wait',
    place: 'mail sink',
    reason: 'the link that stops a wait is sent by email',
  },
];

const SIX = (): string => randomBytes(3).toString('hex');
const isSend = (request: Request): boolean => pathOf(request).includes('/send/m.room.encrypted/');
const until = (device: Device, kind: ActiveComparison['kind']) =>
  eventually(async () => (await lab(device).comparison())?.kind === kind, { timeoutMs: 60_000 });

/** From T1 to the chats, in the app. Returns the recovery key as the screen showed it. */
async function setUpInApp(device: Device, name: string): Promise<{ page: Page; key: string }> {
  await device.browser.page.close();
  const page = await openApp(device, '/messages');
  await introduce(page, name);
  const key = await confirmKey(page);
  await seesHeading(page, 'Messages are on');
  await pressIn(page, 'Done');
  await seesChats(page);
  return { page, key };
}

it('the whole life of a message leaves no plain text and no key at a server, in a log or outside the encrypted store', async () => {
  const secrets: Secret[] = [];
  const note = (name: string, value: string | null | undefined, kind: SecretKind): void => {
    const known = secrets.some((secret) => secret.value === value);
    if (typeof value === 'string' && value !== '' && !known) secrets.push({ name, value, kind });
  };
  /** At the moment they exist, over Playwright's channel: never written to a console. */
  const noteSecretsOf = async (device: Device, who: string): Promise<void> => {
    const found = await lab(device).secrets();
    for (const key of found.identity) note(`private identity key of ${who}`, key, 'key');
    note(`backup key of ${who}`, found.backupKey, 'key');
    for (const key of found.roomKeys) note(`room key at ${who}`, key, 'key');
    for (const token of found.matrixTokens) note(`Matrix token of ${who}`, token, 'text');
    note(`relay token of ${who}`, found.relayToken, 'text');
  };
  const watched: TestBrowser[] = [];
  const kept = new Map<TestBrowser, readonly string[]>();
  const keep = async (browser: TestBrowser): Promise<void> => {
    kept.set(browser, [...(kept.get(browser) ?? []), await storedIn(browser)]);
  };
  const texts = {
    fromAnn: `canary from Ann ${randomUUID()}`,
    fromBen: `canary from Ben ${randomUUID()}`,
    repeated: `canary sent twice ${randomUUID()}`,
    afterwards: `canary after starting again ${randomUUID()}`,
    unencrypted: `canary without encryption ${randomUUID()}`,
  };
  for (const [name, value] of Object.entries(texts)) note(`message text: ${name}`, value, 'text');

  // ---- In the app: setup, contact, room, a message in both directions, a reload ----
  const [annName, benName] = [`Ann ${SIX()}`, `Ben ${SIX()}`];
  const [ann, ben] = [await browsers.newDevice(newEmail()), await browsers.newDevice(newEmail())];
  watched.push(ann.browser, ben.browser);
  const annInApp = await setUpInApp(ann, annName);
  const benInApp = await setUpInApp(ben, benName);
  note('recovery key of Ann, first', annInApp.key, 'recovery_key');
  note('recovery key of Ben', benInApp.key, 'recovery_key');
  await meetByLink(annInApp.page, benInApp.page, benName);
  await chatOfTwo([annInApp.page, annName], [benInApp.page, benName]);
  await write(annInApp.page, texts.fromAnn);
  await sees(benInApp.page, texts.fromAnn);
  await write(benInApp.page, texts.fromBen);
  await sees(annInApp.page, texts.fromBen);
  await annInApp.page.reload();
  await seesChats(annInApp.page);
  await open(annInApp.page, benName);
  await sees(annInApp.page, texts.fromBen);
  await keep(ann.browser);
  await annInApp.page.close();
  await benInApp.page.close();

  // ---- On the test page, which shares the store: what must not leave, and the rest of the life ----
  const [annLab, benLab] = [await backToTestPage(ann), await backToTestPage(ben)];
  await openMessenger(annLab);
  await openMessenger(benLab);
  const [annId, benId] = [(await lab(annLab).ids()).userId, (await lab(benLab).ids()).userId];
  const roomId = (await lab(annLab).conversations()).find((c) => !c.isInvitation)?.roomId ?? '';
  expect(roomId).not.toBe('');
  await reads(annLab.browser, roomId, texts.fromBen);
  await noteSecretsOf(annLab, 'Ann');
  await noteSecretsOf(benLab, 'Ben');

  // A sending that fails, and is repeated when the way is free again.
  const cut = await interruptAt(annLab.browser.page, isSend, 'before');
  await lab(annLab).send(roomId, texts.repeated);
  await cut.happened;
  await sleep(2_000);
  await cut.restore();
  await reads(benLab.browser, roomId, texts.repeated);

  // A backup, and a restore in a new browser.
  await eventually(async () => (await backedUp(annId)) > 0, { timeoutMs: 60_000 });
  const second = await addDevice(browsers, annLab);
  watched.push(second.browser);
  await openMessenger(second);
  expect(await lab(second).restore(annInApp.key)).toMatchObject({ kind: 'restored' });
  await reads(second.browser, roomId, texts.fromBen);
  await noteSecretsOf(second, 'Ann, second browser');

  // A comparison of seven emoji with the contact.
  expect(await lab(annLab).compareWithPerson(benId)).toMatch(/^\d+$/);
  await until(benLab, 'incoming');
  expect(await lab(benLab).answerComparison('accept')).toBe('done');
  await until(annLab, 'compare');
  await until(benLab, 'compare');
  const shown = await lab(annLab).comparison();
  const emoji = shown?.kind === 'compare' ? shown.emoji : [];
  expect(emoji).toHaveLength(7);
  for (const [index, { symbol, name }] of emoji.entries()) {
    const next = emoji[index + 1]?.name;
    note(`emoji of the comparison, sign ${index + 1}`, symbol, 'short');
    for (const between of next === undefined ? [] : ['","', ', ', ',', ' ']) {
      note(
        `emoji of the comparison, names ${index + 1} and ${index + 2}`,
        `${name}${between}${next}`,
        'text',
      );
    }
  }
  expect(await lab(annLab).answerComparison('same')).toBe('done');
  expect(await lab(benLab).answerComparison('same')).toBe('done');
  await until(annLab, 'confirmed');

  // A new recovery key, because someone may have seen the first.
  const secondKey = await newKey(annLab);
  note('recovery key of Ann, second', secondKey, 'recovery_key');
  expect(await lab(annLab).run('seen')).toMatchObject({ kind: 'done', variant: 'seen' });
  await noteSecretsOf(annLab, 'Ann, after the new key');

  // A wait that is stopped by the link of its email.
  const benWait = await begun(ben.person, []);
  expect(benWait).toMatchObject({ state: 'waiting' });
  await eventually(async () => (await announcements(ben.person)).length === 1);
  const [announced] = await announcements(ben.person);
  const stopToken = linkIn(announced?.text ?? '').split('#')[1] ?? '';
  note('token that stops a wait', stopToken, 'text');
  expect(JSON.parse((await stopByToken(stopToken)).body)).toEqual({
    result: 'stopped',
    used: false,
  });

  // A wait that is used: every browser of Ann's with keys is closed, a new one starts again.
  const before = await masterKey(annId);
  await keep(ann.browser);
  await keep(second.browser);
  await annLab.browser.page.close();
  await second.browser.page.close();
  const keyless = await addDevice(browsers, annLab);
  watched.push(keyless.browser);
  await openMessenger(keyless);
  const wait = await begun(keyless.person, []);
  await keyless.browser.page.close();
  await later(ann.person, DAY_MS + 60 * 60 * 1000);
  const next = await addDevice(browsers, annLab);
  watched.push(next.browser);
  await openMessenger(next);
  const way: Way = { way: 'after_wait', waitId: wait['id'] };
  // Made after the wait, so that nobody keeps a key for a day that opens nothing yet.
  const thirdKey = await newKey(next);
  note('recovery key of Ann, third', thirdKey, 'recovery_key');
  const permissionId = await permitted(next.person, way);
  expect(await lab(next).run('start_again', permissionId)).toMatchObject({
    ...{ kind: 'done', variant: 'start_again' },
  });
  expect(await masterKey(annId)).not.toBe(before);
  // The identity change reaches Ben. He had compared emoji with Ann, so everything stops until he
  // decides. Then both write on.
  await eventually(async () => (await blockOf(benLab.browser, roomId)) === 'check_contact');
  expect(await lab(benLab).person(annId)).toMatchObject({ changedAfterConfirmed: true });
  await lab(benLab).sendWithoutChecking(annId);
  await eventually(async () => (await blockOf(benLab.browser, roomId)) === null);
  await say(next, benLab, roomId, texts.afterwards);
  await noteSecretsOf(next, 'Ann, after starting again');
  await noteSecretsOf(benLab, 'Ben, at the end');
  for (const person of [ann.person, ben.person]) {
    for (const mail of await mailsFor(person.email)) {
      if (!mail.subject.includes('Confirm it is you')) continue;
      note('code of the identity check', mail.text.split(/\r?\n/)[2]?.trim(), 'short');
    }
  }
  expect(
    secrets.filter(({ name }) => name.startsWith('code of the identity check')).length,
  ).toBeGreaterThanOrEqual(2);

  // An event that is not encrypted, as a modified client could send it. The server refuses it.
  const [benToken] = (await lab(benLab).secrets()).matrixTokens;
  const plain = await matrix(
    'PUT',
    `${V3}/rooms/${at(roomId)}/send/m.room.message/${randomUUID()}`,
    {
      ...(benToken === undefined ? {} : { token: benToken }),
      body: { msgtype: 'm.text', body: texts.unencrypted },
      base: MATRIX_PROXY_URL,
    },
  );
  expectRefused(plain);

  // A sign-out in the app, which removes what this browser kept.
  await keep(ben.browser);
  await benLab.browser.page.close();
  const leaving = await openApp(ben);
  await leaving.getByRole('button', { name: /menu/i }).first().press('Enter');
  await leaving.getByRole('menuitem', { name: 'Sign out' }).press('Enter');
  const question = leaving.getByRole('dialog', { name: 'Sign out', exact: true });
  await question
    .getByRole('button', { name: /^(Sign out and lose them|I have my key, sign out)$/ })
    .press('Enter');
  await leaving.locator('.df-auth-head h1').waitFor({ timeout: 60_000 });

  // ---- The search, before anything is removed. The logs are read last. ----
  const examined = await examine({
    relay,
    browsers: watched.map((browser) => ({ browser, kept: kept.get(browser) ?? [] })),
    deviceInRecords: (await lab(next).ids()).deviceId,
  });
  const everywhere = findings(examined, secrets, []);
  const unexpected = findings(examined, secrets, EXCEPTIONS);
  const unused = EXCEPTIONS.filter(
    (exception) =>
      !everywhere.some(
        (found) => found.place === exception.place && found.secret.startsWith(exception.secret),
      ),
  );
  const table = examined.map(({ name, controlFound }) => {
    const here = unexpected.filter((found) => found.place === name);
    const excepted = EXCEPTIONS.filter((exception) => exception.place === name);
    return [
      name,
      controlFound.length > 0 ? 'control found' : 'CONTROL NOT FOUND',
      here.length === 0 ? 'nothing found' : `FOUND: ${here.map((f) => f.secret).join('; ')}`,
      excepted.map((exception) => exception.secret).join(', ') || 'no exception',
    ].join(' | ');
  });
  process.stdout.write(
    `\n${secrets.length} secrets, ${examined.length} places\n${table.join('\n')}\n`,
  );

  expect(
    examined.filter(({ controlFound }) => controlFound.length === 0).map((p) => p.name),
  ).toEqual([]);
  // The name that Ann typed on T2 is in the relay's database, and nowhere at Synapse.
  const textOf = (name: string): string =>
    examined.find((place) => place.name === name)?.text ?? '';
  expect(textOf('relay database')).toContain(annName);
  expect(textOf('Synapse database')).not.toContain(annName);
  expect(unexpected).toEqual([]);
  expect(unused).toEqual([]);
  // Every kind of secret was really looked for.
  for (const kind of [
    'message text',
    'recovery key',
    'private identity key',
    'backup key',
    'room key',
    'Matrix token',
    'relay token',
    'emoji',
    'code of the identity check',
    'token that stops',
  ]) {
    expect(
      secrets.some(({ name }) => name.startsWith(kind)),
      kind,
    ).toBe(true);
  }

  // What the pages wrote, and what they told telemetry, names nobody and no room.
  const ids = [annId, benId, roomId];
  for (const browser of watched) {
    const said = [
      browser.consoleText(),
      ...browser
        .requests()
        .filter((request) => pathOf(request).startsWith('/v1/telemetry'))
        .map((request) => `${request.url()} ${request.postData() ?? ''}`),
    ].join('\n');
    expect(ids.filter((id) => said.includes(id))).toEqual([]);
  }
}, 1_500_000);
