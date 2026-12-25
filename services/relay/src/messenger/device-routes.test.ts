import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { newUlid } from '../crypto/ulid.js';
import { DEVICE_ROUTES } from './device-routes.js';
import { isUnrecordedPath } from './http.js';
import {
  createIdentityHarness,
  HOUR,
  type IdentityHarness,
  MINUTE,
  type Who,
} from './identity-check-harness.js';

const ANN = 'ann@example.test';
const BEN = 'ben@example.test';
const DEVICES = '/v1/messenger/devices';
const MARK = '/v1/messenger/restart-mark';

let h: IdentityHarness;
const open: IdentityHarness[] = [];
const harness = async (
  options?: Parameters<typeof createIdentityHarness>[0],
): Promise<IdentityHarness> => {
  const made = await createIdentityHarness(options);
  open.push(made);
  return made;
};
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  h = await harness();
});
afterEach(async () => {
  await Promise.all(open.splice(0).map((made) => made.app.close()));
  vi.useRealTimers();
});

/** Another device of the same person, approved now. */
const secondDevice = async (on: IdentityHarness, email: string): Promise<Who> =>
  on.renew({ ...(await on.signIn(email, { approve: true })), email });
/** Messages were started again by this device, now. Returns the mark's ID. */
const startAgain = (on: IdentityHarness, by: Who): string => {
  const id = newUlid();
  on.resetData.marks.set(id, {
    id,
    accountId: by.accountId,
    deviceId: by.deviceId,
    createdAt: Date.now(),
    answers: new Map(),
  });
  return id;
};
const markOf = async (who: Who) => (await h.call(who, 'GET', MARK)).body['mark'];
const say = (who: Who, id: string, answer: string) =>
  h.call(who, 'PUT', `${MARK}/${id}/answer`, { answer });

describe('the devices with messages', () => {
  it('lists the approved devices of the caller that have a messaging session', async () => {
    const laptop = await h.enter(ANN);
    expect((await h.call(laptop, 'GET', DEVICES)).body).toEqual({ devices: [] });
    const first = await h.openSession(laptop);
    h.later(HOUR);
    const tablet = await secondDevice(h, ANN);
    const second = await h.openSession(tablet);
    await secondDevice(h, ANN); // approved, without messages
    const ben = await h.enter(BEN);
    await h.openSession(ben);

    const listed = await h.call(await h.renew(laptop), 'GET', DEVICES);
    expect(listed.status).toBe(200);
    expect(listed.body).toEqual({
      devices: [
        {
          deviceId: laptop.deviceId,
          label: expect.any(String),
          matrixDeviceId: first.deviceId,
          isThisDevice: true,
          lastSeenAt: expect.any(String),
          approvedAt: expect.any(String),
        },
        expect.objectContaining({
          deviceId: tablet.deviceId,
          matrixDeviceId: second.deviceId,
          isThisDevice: false,
        }),
      ],
    });
    const fromTablet = (await h.call(tablet, 'GET', DEVICES)).body['devices'];
    expect(fromTablet).toMatchObject([{ isThisDevice: false }, { isThisDevice: true }]);
    expect((await h.call(ben, 'GET', DEVICES)).body['devices']).toMatchObject([
      { deviceId: ben.deviceId, isThisDevice: true },
    ]);
  });

  it('leaves out a device that is pending, revoked or signed out of messages', async () => {
    const first = await h.enter(ANN);
    await h.openSession(first);
    h.later(MINUTE); // the list is in the order in which the devices were added
    const tablet = await secondDevice(h, ANN);
    await h.openSession(tablet);
    const laptop = await h.renew(first);
    const pending = { ...(await h.signIn(ANN)), email: ANN };
    const ids = async (): Promise<unknown> =>
      ((await h.call(laptop, 'GET', DEVICES)).body['devices'] as { deviceId: string }[]).map(
        (device) => device.deviceId,
      );
    expect(await ids()).toEqual([laptop.deviceId, tablet.deviceId]);
    // A device that waits for its approval is told nothing.
    expect((await h.call(pending, 'GET', DEVICES)).status).toBe(403);

    const out = await h.call(tablet, 'DELETE', '/v1/messenger/session');
    expect(out.status).toBeLessThan(300);
    expect(await ids()).toEqual([laptop.deviceId]);

    await h.openSession(tablet);
    expect(await ids()).toEqual([laptop.deviceId, tablet.deviceId]);
    const revoked = await h.call(laptop, 'DELETE', `/v1/devices/${tablet.deviceId}`);
    expect(revoked.status).toBeLessThan(300);
    expect(await ids()).toEqual([laptop.deviceId]);
  });

  it('answers nobody without a sign-in that still exists', async () => {
    const laptop = await h.enter(ANN);
    for (const [method, path] of DEVICE_ROUTES) {
      const url = path.replace(':id', newUlid());
      expect((await h.call(null, method, url, { answer: 'me' })).status, url).toBe(401);
    }
    await h.app.inject({
      method: 'POST',
      url: '/v1/auth/logout',
      headers: { cookie: laptop.refreshCookie },
    });
    for (const [method, path] of DEVICE_ROUTES) {
      const url = path.replace(':id', newUlid());
      expect((await h.call(laptop, method, url, { answer: 'me' })).status, url).toBe(401);
    }
  });

  it('is in no log of requests, and never kept by a browser', async () => {
    for (const [, path] of DEVICE_ROUTES) {
      expect(isUnrecordedPath(path.replace(':id', newUlid())), path).toBe(true);
    }
    expect(isUnrecordedPath('/v1/messenger/devices-of-others')).toBe(false);
    const laptop = await h.enter(ANN);
    const res = await h.app.inject({
      url: MARK,
      headers: { authorization: `Bearer ${laptop.accessToken}` },
    });
    expect(res.headers['cache-control']).toBe('no-store');
  });
});

describe('the mark that messages were started again', () => {
  it('asks every other device that was approved before, and no other', async () => {
    const laptop = await h.enter(ANN);
    const tablet = await secondDevice(h, ANN);
    expect(await markOf(laptop)).toBeNull();
    h.later(HOUR);
    const sameMoment = await secondDevice(h, ANN);
    const id = startAgain(h, laptop);
    h.later(MINUTE);
    const phone = await secondDevice(h, ANN);
    const [mine, asked, same, late] = await Promise.all(
      [await h.renew(laptop), await h.renew(tablet), await h.renew(sameMoment), phone].map(markOf),
    );

    const at = new Date(Date.now() - MINUTE).toISOString();
    expect(mine).toEqual({ id, at, byThisDevice: true, answer: null, mustAnswer: false });
    expect(asked).toEqual({ id, at, byThisDevice: false, answer: null, mustAnswer: true });
    // Approved in the very moment of the mark, or after it: the device knows nothing older.
    expect(same).toMatchObject({ id, byThisDevice: false, mustAnswer: false });
    expect(late).toMatchObject({ id, byThisDevice: false, mustAnswer: false });
  });

  it('keeps the answer of a device, lets it take a no back, and asks again at a newer mark', async () => {
    const laptop = await h.enter(ANN);
    const tablet = await secondDevice(h, ANN);
    h.later(HOUR);
    const id = startAgain(h, await h.renew(laptop));
    const [me, other] = [await h.renew(laptop), await h.renew(tablet)];

    const no = await say(other, id, 'not_me');
    expect(no.status).toBe(200);
    expect(no.body['mark']).toMatchObject({ id, answer: 'not_me', mustAnswer: false });
    expect(await markOf(other)).toMatchObject({ answer: 'not_me', mustAnswer: false });
    expect(await markOf(me)).toMatchObject({ answer: null });
    // "It was me after all".
    expect((await say(other, id, 'me')).body['mark']).toMatchObject({ answer: 'me' });
    expect((await say(other, id, 'not_me')).body['mark']).toMatchObject({ answer: 'not_me' });

    h.later(HOUR);
    const next = startAgain(h, other);
    const [meLater, otherLater] = [await h.renew(laptop), await h.renew(tablet)];
    expect(await markOf(meLater)).toMatchObject({ id: next, answer: null, mustAnswer: true });
    expect(await markOf(otherLater)).toMatchObject({ id: next, byThisDevice: true });
    // The older mark takes no answer any more, and nothing changed.
    expect(await say(meLater, id, 'me')).toMatchObject({ status: 409, code: 'MARK_CHANGED' });
    expect(await markOf(meLater)).toMatchObject({ id: next, answer: null });

    // A certain refusal removes the newer mark: the one before counts again, with its answers.
    h.resetData.marks.delete(next);
    expect(await markOf(otherLater)).toMatchObject({ id, answer: 'not_me', mustAnswer: false });
  });

  it('takes no answer for the mark of somebody else, from the device that did it, or a made-up one', async () => {
    const laptop = await h.enter(ANN);
    const tablet = await secondDevice(h, ANN);
    const ben = await h.enter(BEN);
    h.later(HOUR);
    const id = startAgain(h, laptop);
    const late = await secondDevice(h, ANN);
    const [me, other, stranger] = [
      await h.renew(laptop),
      await h.renew(tablet),
      await h.renew(ben),
    ];

    expect(await say(stranger, id, 'me')).toMatchObject({ status: 404, code: 'NOT_FOUND' });
    expect(await say(me, id, 'me')).toMatchObject({ status: 409, code: 'NOT_ASKED' });
    expect(await say(late, id, 'not_me')).toMatchObject({ status: 409, code: 'NOT_ASKED' });
    expect(await say(other, newUlid(), 'me')).toMatchObject({ status: 409, code: 'MARK_CHANGED' });
    for (const body of [{}, { answer: 'maybe' }, { answer: 'me', more: 1 }]) {
      const res = await h.call(other, 'PUT', `${MARK}/${id}/answer`, body);
      expect(res, JSON.stringify(body)).toMatchObject({ status: 400, code: 'INVALID_REQUEST' });
    }
    expect((await h.call(other, 'PUT', `${MARK}/a%00b/answer`, { answer: 'me' })).status).toBe(400);
    expect(h.resetData.marks.get(id)?.answers.size).toBe(0);
    expect(await markOf(stranger)).toBeNull();
  });

  it('is told also where messages are not allowed for the account, unlike the devices', async () => {
    const laptop = await h.enter(ANN);
    const tablet = await secondDevice(h, ANN);
    h.later(HOUR);
    const id = startAgain(h, laptop);
    const closed = await harness({
      env: { DAYFLOW_MESSENGER_ACCOUNTS: '01ARZ3NDEKTSV4RRFFQ69G5FAV' },
    });
    const ann = await closed.enter(ANN);
    const other = await secondDevice(closed, ANN);
    closed.later(HOUR);
    const mark = startAgain(closed, ann);
    const asked = await closed.call(await closed.renew(other), 'GET', MARK);
    expect(asked.body['mark']).toMatchObject({ id: mark, mustAnswer: true });
    expect(await closed.call(await closed.renew(other), 'GET', DEVICES)).toMatchObject({
      status: 403,
      code: 'MESSENGER_NOT_AVAILABLE',
    });
    // And the first relay is untouched by the second.
    expect(await markOf(await h.renew(tablet))).toMatchObject({ id, mustAnswer: true });
  });
});
