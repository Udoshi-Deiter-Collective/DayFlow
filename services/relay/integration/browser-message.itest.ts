import { setTimeout as sleep } from 'node:timers/promises';
import type { Request } from '@playwright/test';
import { describe, expect, it } from 'vitest';
import {
  blockOf,
  connectPeople,
  type Device,
  interruptAt,
  isMatrix,
  openMessenger,
  PAGE_ORIGIN,
  pathOf,
  reads,
  startRoom,
  textsIn,
  turnOn,
  useBrowsers,
} from './browser.js';
import { synapseSql, useRealRelay } from './real-relay.js';
import { eventually } from './relay-harness.js';
import { MATRIX_PROXY_URL, matrix, object } from './support.js';

/** Two people in two real browsers, before any screen exists (D-22). */

const relay = useRealRelay();
const { newDevice } = useBrowsers(relay);

const annAndBen = async (): Promise<readonly [Device, Device]> => {
  const [ann, ben] = [await newDevice(), await newDevice()];
  await connectPeople(relay, ann.person, ben.person);
  await turnOn(ann);
  await turnOn(ben);
  return [ann, ben];
};

describe('two browsers', () => {
  it('exchange encrypted messages, and nothing else reaches the server', async () => {
    const [ann, ben] = await annAndBen();
    const [first, second] = [`Hello Ben ${Math.random()}`, `Hello Ann ${Math.random()}`];

    const annLab = ann.browser.lab;
    const benId = (await ben.browser.lab.ids()).userId;
    const roomId = await annLab.createDirect(benId);
    await eventually(async () => (await blockOf(ann.browser, roomId)) === 'waiting_for_member');
    expect(await annLab.send(roomId, first)).toBe('sending_blocked');
    await eventually(async () =>
      (await ben.browser.lab.conversations()).some((c) => c.roomId === roomId && c.isInvitation),
    );
    // Only the person who was invited sees the room as an invitation.
    expect(await ben.browser.lab.conversations()).toMatchObject([{ roomId, kind: 'direct' }]);
    await ben.browser.lab.join(roomId);
    await eventually(async () => (await blockOf(ann.browser, roomId)) === null);

    const key = await annLab.send(roomId, first);
    await reads(ben.browser, roomId, first);
    await ben.browser.lab.send(roomId, second);
    await reads(ann.browser, roomId, second);
    expect(await textsIn(ann.browser, roomId)).toEqual([first, second]);
    const [mine] = await annLab.timeline(roomId);
    expect(mine).toMatchObject({ key, isMine: true, delivery: 'sent' });

    const stored = await synapseSql(
      `SELECT e.type || ' ' || j.json FROM event_json j JOIN events e USING (event_id)
       WHERE e.room_id = '${roomId}' AND e.state_key IS NULL`,
    );
    expect(stored.match(/^m\.room\.encrypted /gm)).toHaveLength(2);
    expect(stored).not.toContain('Hello');

    // The second tab waits, and takes over with the same device.
    const tab = await ann.browser.newTab();
    expect(await tab.lab.open(ann.person.accountId)).toBe('other_tab');
    const { deviceId } = await annLab.ids();
    await annLab.close();
    await tab.lab.waitForOtherTab();
    expect(await tab.lab.open(ann.person.accountId)).toBe('open');
    await reads(tab, roomId, second);
    await tab.page.close();

    await ann.browser.reload();
    await openMessenger(ann);
    expect((await annLab.ids()).deviceId).toBe(deviceId);
    await reads(ann.browser, roomId, first);
    await eventually(async () => (await blockOf(ann.browser, roomId)) === null);

    for (const { browser } of [ann, ben]) {
      const requests = browser.requests();
      const elsewhere = requests.filter(
        (r) => ![PAGE_ORIGIN, MATRIX_PROXY_URL].includes(new URL(r.url()).origin),
      );
      expect(elsewhere.map((r) => r.url())).toEqual([]);
      const toMatrix = requests.filter(isMatrix);
      expect(new Set(toMatrix.map((r) => new URL(r.url()).origin))).toEqual(
        new Set([MATRIX_PROXY_URL]),
      );
      expect(browser.statuses()).not.toContain(403);
      expect(browser.consoleText()).toBe('');
    }
  });

  it('show an unencrypted event without its text', async () => {
    const [ann, ben] = await annAndBen();
    const roomId = await startRoom(ann, ben);
    const path = `/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}/send/m.room.message/x1`;
    const body = { msgtype: 'm.text', body: 'plain canary' };
    const session = await relay.api(ann.person, 'POST', 'messenger/session', {
      resumeDeviceId: (await ann.browser.lab.ids()).deviceId,
    });
    const refused = await matrix('PUT', path, {
      base: MATRIX_PROXY_URL,
      token: String(session.json['accessToken']),
      body,
    });
    expect(refused.status).toBe(403);

    // The server lets none through, so it is slipped into an answer on its way to the browser.
    const sender = (await ann.browser.lab.ids()).userId;
    let isIn = false;
    await ben.browser.page.route('**/_matrix/client/v3/sync**', async (route) => {
      const response = await route.fetch().catch(() => null);
      if (response === null) return;
      const answer = object(await response.json());
      const rooms = object(answer['rooms']);
      const event = {
        ...{ type: 'm.room.message', sender, content: body, event_id: '$plain' },
        ...{ origin_server_ts: Date.now(), room_id: roomId },
      };
      const joined = { [roomId]: { timeline: { events: [event], limited: false } } };
      const json = isIn ? answer : { ...answer, rooms: { ...rooms, join: joined } };
      isIn = true;
      await route.fulfill({ response, json }).catch(() => undefined);
    });
    await ann.browser.lab.send(roomId, 'to end the waiting request');
    await eventually(async () =>
      (await ben.browser.lab.timeline(roomId)).some((item) => item.eventId === '$plain'),
    );
    const items = await ben.browser.lab.timeline(roomId);
    expect(items.find((item) => item.eventId === '$plain')?.body).toEqual({ kind: 'unprotected' });
    expect(JSON.stringify(items)).not.toContain('canary');
  });

  it('ask for keys a few times only, before someone joins and after they left', async () => {
    const [ann, ben] = await annAndBen();
    const queries = (): number =>
      ann.browser.requests().filter((r) => pathOf(r).endsWith('/keys/query')).length;
    const expectFew = async (): Promise<void> => {
      const before = queries();
      await sleep(20_000);
      expect(queries() - before).toBeLessThanOrEqual(5);
    };
    const { userId } = await ben.browser.lab.ids();
    const roomId = await ann.browser.lab.createDirect(userId);
    await eventually(async () => (await blockOf(ann.browser, roomId)) === 'waiting_for_member');
    await expectFew();
    await ben.browser.lab.join(roomId);
    await eventually(async () => (await blockOf(ann.browser, roomId)) === null);
    const session = await relay.api(ben.person, 'POST', 'messenger/session', {
      resumeDeviceId: (await ben.browser.lab.ids()).deviceId,
    });
    const left = await matrix(
      'POST',
      `/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}/leave`,
      { token: String(session.json['accessToken']), body: {} },
    );
    expect(left.status).toBe(200);
    await eventually(async () => (await blockOf(ann.browser, roomId)) === 'waiting_for_member');
    await expectFew();
  });

  it('send a message once, although its answer was lost', async () => {
    const [ann, ben] = await annAndBen();
    const roomId = await startRoom(ann, ben);
    const isSend = (r: Request): boolean => pathOf(r).includes('/send/m.room.encrypted/');
    const cut = await interruptAt(ann.browser.page, isSend, 'lost');
    const key = await ann.browser.lab.send(roomId, 'just once');
    const mine = async () => (await ann.browser.lab.timeline(roomId)).filter((item) => item.isMine);
    await cut.happened;
    await reads(ben.browser, roomId, 'just once');
    await cut.restore();
    // Its own sync may bring the message back before anybody has to try again.
    await eventually(async () => {
      const [item] = await mine();
      if (item?.delivery === 'not_sent') await ann.browser.lab.retry(key).catch(() => undefined);
      return item?.delivery === 'sent';
    });
    expect(await mine()).toMatchObject([{ key, body: { kind: 'text', text: 'just once' } }]);
    expect(await textsIn(ben.browser, roomId)).toEqual(['just once']);
  });

  it('keep a message that never left, and send it on request', async () => {
    const [ann, ben] = await annAndBen();
    const roomId = await startRoom(ann, ben);
    const isSend = (r: Request): boolean => pathOf(r).includes('/send/m.room.encrypted/');
    const cut = await interruptAt(ann.browser.page, isSend, 'before');
    const key = await ann.browser.lab.send(roomId, 'later');
    const deliveryOf = async () =>
      (await ann.browser.lab.timeline(roomId)).find((item) => item.key === key)?.delivery;
    await eventually(async () => (await deliveryOf()) === 'not_sent', { timeoutMs: 60_000 });
    expect(await textsIn(ben.browser, roomId)).toEqual([]);
    await cut.restore();
    await ann.browser.lab.retry(key);
    await reads(ben.browser, roomId, 'later');
    await eventually(async () => (await deliveryOf()) === 'sent');
    expect(await textsIn(ann.browser, roomId)).toEqual(['later']);
  });
});

describe('the harness', () => {
  it.each([
    ['before', 0],
    ['lost', 2],
    ['close', 1],
  ] as const)('interrupts %s: the server sees %i requests', async (how, count) => {
    const { browser } = await newDevice();
    const probe = `probe-${how}-${Math.random().toString(36).slice(2)}`;
    const match = (r: Request): boolean => r.url().includes(probe);
    const { happened, restore } = await interruptAt(browser.page, match, how);
    const ask = async (): Promise<string> =>
      browser.page.evaluate(
        (name) =>
          fetch(`/v1/health?${name}`).then(
            () => 'answered',
            () => 'failed',
          ),
        probe,
      );
    if (how === 'close') {
      await ask().catch(() => undefined);
    } else {
      expect([await ask(), await ask()]).toEqual(['failed', 'failed']);
    }
    await happened;
    const lines = (await relay.log()).split('\n').filter((line) => line.includes(probe));
    const received = lines.filter((line) => line.includes('"req"') && !line.includes('"res"'));
    expect(received).toHaveLength(count);
    await restore();
    if (how !== 'close') expect(await ask()).toBe('answered');
  });
});
