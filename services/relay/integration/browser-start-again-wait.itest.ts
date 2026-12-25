import type { Request } from '@playwright/test';
import { describe, expect, it } from 'vitest';
import {
  addDevice,
  connectPeople,
  type Device,
  interruptAt,
  openMessenger,
  pathOf,
  say,
  startRoom,
  turnOn,
  useBrowsers,
} from './browser.js';
import { useRealRelay } from './real-relay.js';
import { eventually } from './relay-harness.js';
import { masterKey } from './start-again.js';
import { DAY_MS } from './wait-steps.js';
import { lab, newKey, type Passkey, type Way, ways } from './ways.js';

/**
 * Starting again after the wait of 24 hours, with the package in real browsers and the relay as it
 * is shipped (D-40, D-41, D-44): from the first request to the next message. Time is moved in the
 * test database; the length of the wait is never changed.
 */

const relay = useRealRelay();
const browsers = useBrowsers(relay);
const {
  later,
  waitOf,
  announcements,
  linkIn,
  stopByToken,
  addPasskey,
  lostPasskey,
  addAuthenticator,
  proofOf,
  openWay,
  permitted,
  begun,
  startsAgain,
} = ways(relay);

const HOUR_MS = 60 * 60 * 1000;
const isIdentityUpload = (request: Request): boolean =>
  pathOf(request).endsWith('/keys/device_signing/upload');

interface Talking {
  readonly ann: Device;
  readonly ben: Device;
  readonly roomId: string;
  readonly userId: string;
  /** Ann's public identity key before anything. */
  readonly before: string;
}

/** Ann and Ben write to each other. `factors` runs in Ann's first sign-in. */
async function talking(factors: (ann: Device) => Promise<void> = async () => {}): Promise<Talking> {
  const [ann, ben] = [await browsers.newDevice(), await browsers.newDevice()];
  await factors(ann);
  await connectPeople(relay, ann.person, ben.person);
  await turnOn(ann);
  await turnOn(ben);
  const roomId = await startRoom(ann, ben);
  await say(ben, ann, roomId, 'before');
  const { userId } = await lab(ann).ids();
  return { ann, ben, roomId, userId, before: await masterKey(userId) };
}

/** Every device with keys is gone. A new browser of Ann's, signed in and without a key. */
async function newBrowser({ ann }: Talking): Promise<Device> {
  if (!ann.browser.page.isClosed()) await ann.browser.page.close();
  const device = await addDevice(browsers, ann);
  await openMessenger(device);
  return device;
}

/** Ben learns of the change, and both read what the other writes next. */
async function writeOn({ ben, roomId, userId }: Talking, device: Device): Promise<void> {
  await eventually(async () => (await lab(ben).person(userId)).changedAt !== null);
  await say(device, ben, roomId, 'after the wait');
  await say(ben, device, roomId, 'and back');
}

describe('starting again after a wait', () => {
  it('with nothing but an email address: a wait, and a day later a new browser starts again', async () => {
    const all = await talking();
    const first = await newBrowser(all);
    const wait = await begun(first.person, []);
    expect(wait).toMatchObject({ method: 'email', step: { at: 1, of: 1 }, used: false });
    await first.browser.close();
    expect(await announcements(all.ann.person)).toHaveLength(1);

    await later(all.ann.person, DAY_MS + HOUR_MS);
    expect(await masterKey(all.userId)).toBe(all.before);
    const next = await newBrowser(all);
    // The key is made after the wait, so nobody keeps one for a day that opens nothing yet.
    const way: Way = { way: 'after_wait', waitId: wait['id'] };
    const key = await newKey(next);
    const permissionId = await permitted(next.person, way);
    expect(await lab(next).run('start_again', permissionId)).toMatchObject({
      ...{ kind: 'done', variant: 'start_again' },
    });
    expect(await lab(next).steps()).toEqual([1, 2, 3]);
    expect(await lab(next).inspect()).toMatchObject({ kind: 'complete', thisDevice: 'ready' });
    expect(await masterKey(all.userId)).not.toBe(all.before);
    await writeOn(all, next);

    // The key that was confirmed opens a further browser.
    const other = await addDevice(browsers, next);
    await openMessenger(other);
    expect(await lab(other).restore(key)).toMatchObject({ kind: 'restored' });
  });

  it('with the passkey reported lost: the authenticator starts the wait and ends it', async () => {
    let secret = '';
    const all = await talking(async (ann) => {
      secret = await addAuthenticator(ann.person);
      await lostPasskey(ann.person);
    });
    await later(all.ann.person, DAY_MS + HOUR_MS);
    const first = await newBrowser(all);
    const wait = await begun(first.person, ['passkey'], secret);
    expect(wait).toMatchObject({ method: 'totp', step: { at: 1, of: 1 } });
    await first.browser.close();

    const way: Way = { way: 'after_wait', waitId: wait['id'] };
    await later(all.ann.person, DAY_MS - 60_000);
    const next = await newBrowser(all);
    expect((await openWay(next.person, way)).status).toBe(409);
    await later(all.ann.person, 60_000);
    await startsAgain(next, await permitted(next.person, way, secret));
    expect(await masterKey(all.userId)).not.toBe(all.before);
    await writeOn(all, next);
  });

  it('with passkey and authenticator lost: two waits, two emails, then a code by email', async () => {
    let secret = '';
    const all = await talking(async (ann) => {
      secret = await addAuthenticator(ann.person);
      await lostPasskey(ann.person);
    });
    await later(all.ann.person, DAY_MS + HOUR_MS);
    const lost = ['passkey', 'totp'];
    const device = await newBrowser(all);
    const first = await begun(device.person, lost);
    expect(first).toMatchObject({ method: 'totp', step: { at: 1, of: 2 } });
    await later(all.ann.person, DAY_MS + 60_000);

    // After the first wait an authenticator would count, with a real code, and email would not.
    const afterFirst: Way = { way: 'after_wait', waitId: first['id'] };
    expect(await proofOf(device.person, await openWay(device.person, afterFirst), secret)).toMatch(
      /^.{20,}$/,
    );
    // It is lost, so the second wait begins.
    const second = await begun(device.person, lost);
    expect(second).toMatchObject({ method: 'email', step: { at: 2, of: 2 } });
    expect((await announcements(all.ann.person)).map((mail) => mail.subject)).toEqual([
      expect.stringContaining('someone asked to start your messages again'),
      expect.stringContaining('someone asked again to start your messages again'),
    ]);
    const afterSecond: Way = { way: 'after_wait', waitId: second['id'] };
    expect((await openWay(device.person, afterSecond)).status).toBe(409);
    expect(await masterKey(all.userId)).toBe(all.before);

    await later(all.ann.person, DAY_MS + 60_000);
    await startsAgain(device, await permitted(device.person, afterSecond));
    expect(await masterKey(all.userId)).not.toBe(all.before);
    await writeOn(all, device);
  });

  it('a passkey that is found during the wait works at once, and the wait is over', async () => {
    let passkey = null as Passkey | null;
    const all = await talking(async (ann) => {
      passkey = await addPasskey(ann.person);
    });
    await later(all.ann.person, DAY_MS + HOUR_MS);
    const device = await newBrowser(all);
    const wait = await begun(device.person, ['passkey']);
    expect(wait).toMatchObject({ method: 'email', state: 'waiting' });

    if (passkey === null) throw new Error('No passkey');
    await startsAgain(device, await permitted(device.person, { way: 'now' }, passkey));
    expect(await masterKey(all.userId)).not.toBe(all.before);
    // Messages were started again, so no wait is left to show; its row says how it ended.
    expect(await waitOf(device.person)).toBeNull();
    const { rows } = await relay
      .live()
      .owner.query<{ state: string; reason: string | null }>(
        'SELECT state, reason FROM messenger_reset_waits WHERE account_id = $1',
        [all.ann.person.accountId],
      );
    expect(rows).toEqual([{ state: 'over', reason: 'stronger_used' }]);
    await writeOn(all, device);
  });
});

describe('a wait that was used, and then cut off or stopped', () => {
  /** After the wait, the upload arrives and the page closes before its answer. */
  async function usedAndCutOff(): Promise<Talking & { device: Device; way: Way; link: string }> {
    const all = await talking();
    const device = await newBrowser(all);
    const wait = await begun(device.person, []);
    const [mail] = await announcements(all.ann.person);
    await later(all.ann.person, DAY_MS + HOUR_MS);
    const way: Way = { way: 'after_wait', waitId: wait['id'] };
    await newKey(device);
    const permissionId = await permitted(device.person, way);
    const cut = await interruptAt(device.browser.page, isIdentityUpload, 'close');
    const running = lab(device)
      .run('start_again', permissionId)
      .catch(() => null);
    await cut.happened;
    await running;
    // Ann's keys in Matrix are in fact changed, and their private halves are nowhere.
    await eventually(async () => (await masterKey(all.userId)) !== all.before);
    return { ...all, device, way, link: linkIn(mail?.text ?? '') };
  }

  /** The same browser, opened again. */
  async function opensAgain(device: Device): Promise<Device> {
    const tab = await device.browser.newTab();
    const again = { person: device.person, browser: { ...device.browser, ...tab } };
    await openMessenger(again);
    return again;
  }

  it('needs a new start at the next opening, and gets it without another day of waiting', async () => {
    const cutOff = await usedAndCutOff();
    const again = await opensAgain(cutOff.device);
    expect(await lab(again).resume()).toMatchObject({ kind: 'needs_reset' });
    expect(await waitOf(again.person)).toMatchObject({ state: 'ready', used: true });
    const replaced = await masterKey(cutOff.userId);

    await startsAgain(again, await permitted(again.person, cutOff.way));
    expect(await masterKey(cutOff.userId)).not.toBe(replaced);
    await writeOn(cutOff, again);
  });

  it('says "used" to the link of the email that stops it afterwards', async () => {
    const cutOff = await usedAndCutOff();
    const token = cutOff.link.split('#')[1] ?? '';
    const stopped = await stopByToken(token);
    expect([stopped.status, JSON.parse(stopped.body)]).toEqual([
      200,
      { result: 'stopped', used: true },
    ]);
    // Nothing more is open on this way.
    const again = await opensAgain(cutOff.device);
    expect((await openWay(again.person, cutOff.way)).status).toBe(409);
  });

  it('says "used" to another browser that stops it afterwards', async () => {
    const cutOff = await usedAndCutOff();
    const { way } = cutOff;
    const waitId = way.way === 'after_wait' ? String(way.waitId) : '';
    const answer = await relay.api(cutOff.ann.person, 'DELETE', `messenger/reset-waits/${waitId}`);
    expect(answer.status).toBe(200);
    expect(answer.json).toMatchObject({ result: 'stopped', used: true });
    const again = await opensAgain(cutOff.device);
    expect((await openWay(again.person, way)).status).toBe(409);
  });
});

describe('a wait that is stopped before anyone used it', () => {
  it.each(['the link of the email', 'another browser'] as const)(
    'by %s: the browser that waits learns it at its next look, and nothing was changed',
    async (by) => {
      const all = await talking();
      const device = await newBrowser(all);
      const wait = await begun(device.person, []);
      if (by === 'another browser') {
        const path = `messenger/reset-waits/${String(wait['id'])}`;
        const answer = await relay.api(all.ann.person, 'DELETE', path);
        expect(answer.json).toMatchObject({ result: 'stopped', used: false });
      } else {
        const [mail] = await announcements(all.ann.person);
        const stopped = await stopByToken(linkIn(mail?.text ?? '').split('#')[1] ?? '');
        expect(JSON.parse(stopped.body)).toEqual({ result: 'stopped', used: false });
      }
      expect(await waitOf(device.person)).toMatchObject({ state: 'over', reason: 'stopped' });
      await later(all.ann.person, DAY_MS + HOUR_MS);
      const way: Way = { way: 'after_wait', waitId: wait['id'] };
      expect((await openWay(device.person, way)).status).toBe(409);
      expect(await masterKey(all.userId)).toBe(all.before);
      expect(await lab(device).inspect()).not.toMatchObject({ thisDevice: 'ready' });
    },
  );
});
