import { randomInt } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { newIdentity, permissionFor, settledOwner, storedMasterKey, upload } from './identity.js';
import { codeFor, mailsTo } from './mail-sink.js';
import { useRealRelay } from './real-relay.js';
import type { Person } from './relay-harness.js';
import { type Json, object, text } from './support.js';
import { DAY_MS, RELAY_URL, waitSteps } from './wait-steps.js';

/**
 * What a second signed-in browser learns without asking for it (D-33, D-41): the answer to its
 * sign-in refresh says that messages were started again, or that a wait runs. Both browsers talk
 * to the relay's container as an app does: with their refresh cookie, and nothing else for it.
 */

const relay = useRealRelay();
const live = () => relay.live();
const { later, begun, waitOf } = waitSteps(relay);

/** A signed-in browser. Each refresh cookie works once, and brings a new access token. */
interface Browser {
  who: Person;
  cookie: string;
}

async function refresh(browser: Browser): Promise<Json> {
  const res = await fetch(`${RELAY_URL}/v1/auth/refresh`, {
    method: 'POST',
    signal: AbortSignal.timeout(10_000),
    headers: { cookie: browser.cookie, 'x-forwarded-for': browser.who.remoteAddress },
  });
  const body = object(await res.json().catch(() => null));
  expect(res.status, JSON.stringify(body)).toBe(200);
  const next = res.headers.getSetCookie().find((cookie) => cookie.startsWith('df_refresh='));
  browser.cookie = next?.split(';')[0] ?? '';
  browser.who = { ...browser.who, accessToken: text(body['accessToken']) };
  return body;
}
/**
 * A further browser of this person, signed in at the container with the code from a mail, and
 * approved as another device of the account would approve it.
 */
async function secondBrowser(first: Person): Promise<Browser> {
  const remoteAddress = `10.${randomInt(1, 250)}.${randomInt(1, 250)}.${randomInt(1, 250)}`;
  const post = (step: string, body: object): Promise<Response> =>
    fetch(`${RELAY_URL}/v1/auth/email/${step}`, {
      method: 'POST',
      signal: AbortSignal.timeout(10_000),
      headers: { 'content-type': 'application/json', 'x-forwarded-for': remoteAddress },
      body: JSON.stringify(body),
    });
  const known = new Set(await mailsTo(first.email));
  const started = object(await (await post('start', { email: first.email })).json());
  const code = await codeFor(first.email, known);
  const verified = await post('verify', { challengeId: started['challengeId'], code });
  expect(verified.status).toBe(200);
  const body = object(await verified.json());
  const deviceId = text(object(body['device'])['id']);
  const cookie = verified.headers.getSetCookie().find((c) => c.startsWith('df_refresh='));
  await live().repo.approveDevice(first.accountId, deviceId, first.deviceId);
  const browser: Browser = {
    cookie: cookie?.split(';')[0] ?? '',
    who: { ...first, deviceId, remoteAddress, accessToken: text(body['accessToken']) },
  };
  // The first refresh brings the token of an approved device.
  await refresh(browser);
  return browser;
}

describe('a second browser, at its next sign-in refresh', () => {
  it('learns of a wait that the other one began, until it is stopped', async () => {
    const first = await relay.newPerson();
    const laptop = await secondBrowser(first);
    const phone = await secondBrowser(first);
    const before = await refresh(phone);
    expect(Object.keys(before)).not.toContain('startAgainWait');
    expect(Object.keys(before)).not.toContain('startedAgain');

    const wait = await begun(laptop.who);
    expect((await refresh(phone))['startAgainWait']).toEqual({
      id: wait['id'],
      endsAt: wait['endsAt'],
      state: 'waiting',
      used: false,
    });
    // Not where it was started: that browser shows the wait itself.
    expect(Object.keys(await refresh(laptop))).not.toContain('startAgainWait');

    await later(laptop.who, DAY_MS);
    expect((await refresh(phone))['startAgainWait']).toMatchObject({
      id: wait['id'],
      state: 'ready',
      used: false,
    });

    const stopped = await relay.api(
      phone.who,
      'DELETE',
      `messenger/reset-waits/${text(wait['id'])}`,
    );
    expect(stopped.json).toMatchObject({ result: 'stopped', used: false });
    expect(Object.keys(await refresh(phone))).not.toContain('startAgainWait');
    expect(await waitOf(laptop.who)).toMatchObject({ state: 'over', reason: 'stopped' });
  });

  it('learns that messages were started again, can answer, and sees which device is which', async () => {
    const owner = await settledOwner(relay);
    const phone = await secondBrowser(owner.who);
    const old = newIdentity(owner.member.userId);
    expect((await upload(owner.member, old.body)).status).toBe(200);
    expect(Object.keys(await refresh(phone))).not.toContain('startedAgain');

    const next = newIdentity(owner.member.userId);
    const id = await permissionFor(relay, owner, next.masterKey);
    expect((await upload(owner.member, next.body)).status).toBe(200);
    expect(await storedMasterKey(owner.member)).toBe(next.masterKey);

    const told = object((await refresh(phone))['startedAgain']);
    expect(told).toEqual({ id, at: expect.any(String) });
    expect(Math.abs(Date.now() - Date.parse(text(told['at'])))).toBeLessThan(120_000);
    // The browser that did it is not asked whether it was them.
    const own = await relay.api(owner.who, 'GET', 'messenger/restart-mark');
    expect(own.json['mark']).toMatchObject({ id, byThisDevice: true, mustAnswer: false });

    const mark = await relay.api(phone.who, 'GET', 'messenger/restart-mark');
    expect(mark.json['mark']).toMatchObject({ id, mustAnswer: true, byThisDevice: false });
    const answered = await relay.api(phone.who, 'PUT', `messenger/restart-mark/${id}/answer`, {
      answer: 'me',
    });
    expect(answered.status).toBe(200);
    expect(answered.json['mark']).toMatchObject({ id, answer: 'me', mustAnswer: false });
    expect(Object.keys(await refresh(phone))).not.toContain('startedAgain');

    // The list that the Devices screen shows: approved devices that have a messaging session.
    const listed = async (): Promise<readonly Json[]> => {
      const list = await relay.api(owner.who, 'GET', 'messenger/devices');
      expect(list.status).toBe(200);
      return (list.json['devices'] as readonly Json[]).map(object);
    };
    expect((await listed()).map((device) => device['deviceId'])).toEqual([owner.who.deviceId]);
    const phoneSession = await relay.openSession(phone.who);
    const devices = await listed();
    expect(devices.map((device) => Object.keys(device).sort())).toEqual(
      devices.map(() => [
        'approvedAt',
        'deviceId',
        'isThisDevice',
        'label',
        'lastSeenAt',
        'matrixDeviceId',
      ]),
    );
    const mine = devices.find((device) => device['isThisDevice'] === true);
    expect(mine).toMatchObject({
      deviceId: owner.who.deviceId,
      matrixDeviceId: owner.member.deviceId,
    });
    const other = devices.find((device) => device['deviceId'] === phone.who.deviceId);
    expect(other).toMatchObject({ isThisDevice: false, matrixDeviceId: phoneSession.deviceId });
    expect(devices).toHaveLength(2);
  });
});
