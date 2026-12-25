import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  as,
  deviceInbox,
  deviceMessages,
  olmMessage,
  sharedRoom,
  threePeople,
  toDeviceBody,
  V3,
} from './rooms.js';
import {
  type Answer,
  compose,
  createRoomBody,
  type Json,
  login,
  type PolicyMode,
  policyRequests,
  type Session,
  setPolicy,
} from './support.js';

/**
 * The canary of D-28. Synapse has no official way to hold back to-device messages, so the module
 * replaces a private method. If this file fails after an upgrade of Synapse, do not upgrade:
 * strangers may then be able to reach people, or room keys may be lost.
 */

interface Cast {
  readonly ann: Session;
  /** Ann's second device. */
  readonly annToo: Session;
  /** Shares a room with Ann. */
  readonly ben: Session;
  /** Invited by Ann, and has not joined. */
  readonly dan: Session;
  readonly stranger: Session;
  /** Who got something since the last call, by name. */
  readonly arrived: () => Promise<readonly string[]>;
}

async function cast(): Promise<Cast> {
  const [ann, ben, stranger] = await threePeople();
  const [annToo, dan] = [await login(ann.localpart), await login()];
  await sharedRoom('direct', ann, ben);
  const body = createRoomBody('group', [dan.userId]);
  expect((await as(ann, 'POST', `${V3}/createRoom`, body)).status).toBe(200);
  const inboxes = Object.entries({ annToo, ben, dan, stranger }).map(
    ([name, who]) => [name, deviceInbox(who)] as const,
  );
  const arrived = async (): Promise<readonly string[]> => {
    const names: string[] = [];
    for (const [name, inbox] of inboxes) {
      for (const sender of await inbox()) {
        expect(sender).toBe(ann.userId);
        names.push(name);
      }
    }
    return names;
  };
  expect(await arrived()).toEqual([]);
  await setPolicy('allow'); // only what follows is on record
  return { ann, annToo, ben, dan, stranger, arrived };
}

const newPath = (version = 'v3'): string =>
  `/_matrix/client/${version}/sendToDevice/m.room.encrypted/${randomUUID()}`;
const sendToAll = ({ ann, annToo, ben, dan, stranger }: Cast, path = newPath()): Promise<Answer> =>
  as(ann, 'PUT', path, toDeviceBody([stranger, annToo, ben, dan]));

function expectRetry(answer: Answer, { ann, ben, dan, stranger }: Cast): void {
  expect([answer.status, answer.json['errcode']]).toEqual([503, 'M_UNKNOWN']);
  const said = JSON.stringify(answer.json);
  const found = [ann, ben, dan, stranger].filter(({ localpart }) => said.includes(localpart));
  expect(found).toHaveLength(0);
}

beforeEach(() => setPolicy('allow'));

describe('a message to devices', () => {
  it('reaches a room partner and the own device, but no stranger and nobody only invited', async () => {
    const people = await cast();
    const answer = await sendToAll(people);
    expect(await people.arrived()).toEqual(['annToo', 'ben']);
    expect([answer.status, answer.json]).toEqual([200, {}]);
    expect(await policyRequests()).toEqual([
      {
        action: 'send_to_device',
        userId: people.ann.userId,
        targetUserIds: [people.ben.userId],
      },
    ]);
  });

  it.each(['v3', 'r0', 'unstable'])('is held back in the same way under /%s/', async (version) => {
    const people = await cast();
    expect((await sendToAll(people, newPath(version))).status).toBe(200);
    expect(await people.arrived()).toEqual(['annToo', 'ben']);

    const { ann, ben, dan, stranger } = people;
    const toEvery = toDeviceBody([stranger, ben, dan], () => '*');
    expect((await as(ann, 'PUT', newPath(version), toEvery)).status).toBe(200);
    expect(await people.arrived()).toEqual(['ben']);

    await setPolicy('deny_to_device');
    expect((await as(ann, 'PUT', newPath(version), toEvery)).status).toBe(200);
    expect(await people.arrived()).toEqual([]);
  });

  it('has no other way in', async () => {
    const people = await cast();
    const { ann, ben, stranger } = people;
    const body = toDeviceBody([stranger, ben]);
    const start = '/_matrix/client';
    const dehydrated = `${start}/unstable/org.matrix.msc3814.v1/dehydrated_device`;
    for (const [method, path] of [
      ['PUT', newPath('v1')],
      ['PUT', newPath('api/v1')],
      ['POST', newPath()],
      ['POST', `${start}/v3/sendToDevice/m.room.encrypted`],
      ['PUT', `${start}/v3/sendToDevice/m.room.encrypted`],
      ['PUT', dehydrated],
      ['POST', `${dehydrated}/${ben.deviceId}/events`],
    ] as const) {
      const { status } = await as(ann, method, path, body);
      expect([404, 405], `${method} ${path}`).toContain(status);
    }
    expect(await people.arrived()).toEqual([]);
  });

  it('that the relay refuses looks to the sender as if it had been delivered', async () => {
    const people = await cast();
    const allowed = await sendToAll(people);
    expect(await people.arrived()).toEqual(['annToo', 'ben']);
    await setPolicy('deny_to_device');
    const refused = await sendToAll(people);
    expect(await people.arrived()).toEqual(['annToo']);
    expect(refused).toEqual(allowed);
  });
});

describe('what a message to another person holds (D-61)', () => {
  const typePath = (type: string): string =>
    `${V3}/sendToDevice/${encodeURIComponent(type)}/${randomUUID()}`;
  const flow = { transaction_id: randomUUID().replaceAll('-', '') };
  const cancelled = { code: 'm.user', reason: 'The user cancelled the verification.', ...flow };

  /** Sends the same to Ann's second device, to Ben and to a stranger. Who got it, and as what? */
  const sendAndSee = async (type: string, content: Json) => {
    const { ann, annToo, ben, stranger } = await cast();
    const inboxes = [annToo, ben, stranger].map(deviceMessages);
    for (const inbox of inboxes) await inbox();
    const body = toDeviceBody([annToo, ben, stranger], undefined, () => content);
    const { status, json } = await as(ann, 'PUT', typePath(type), body);
    expect([status, json]).toEqual([200, {}]);
    const own = { type, content, sender: ann.userId };
    const [atAnnToo, atBen, atStranger] = await Promise.all(inboxes.map((inbox) => inbox()));
    expect(atAnnToo).toEqual([own]);
    expect(atStranger).toEqual([]);
    return { atBen, own, asked: (await policyRequests()).length };
  };

  it.each<readonly [string, string, Json]>([
    ['a room key', 'm.room.encrypted', olmMessage()],
    ['a comparison of emoji', 'm.key.verification.done', flow],
    ['the end of a comparison', 'm.key.verification.cancel', cancelled],
  ])('passes on %s', async (_name, type, content) => {
    const { atBen, own, asked } = await sendAndSee(type, content);
    expect(atBen).toEqual([own]);
    expect(asked).toBe(1);
  });

  const hello = { body: 'hello', msgtype: 'm.text' };
  it.each<readonly [string, string, Json]>([
    ['a readable message', 'm.room.message', hello],
    ['a type of its own', 'my.chat', hello],
    ['text as a type', 'hello, this is me', {}],
    ['text called encrypted', 'm.room.encrypted', hello],
    ['text beside a room key', 'm.room.encrypted', { ...olmMessage(), note: 'hello' }],
    ['text as an ID', 'm.key.verification.done', { transaction_id: 'hello, this is me' }],
    ['text as a reason', 'm.key.verification.cancel', { ...cancelled, reason: 'hello' }],
    ['a request for a secret', 'm.secret.request', { name: 'm.megolm_backup.v1', ...flow }],
    ['nothing', 'm.room.encrypted', {}],
  ])('drops %s, and says nothing to the sender', async (_name, type, content) => {
    const { atBen, asked } = await sendAndSee(type, content);
    expect(atBen).toEqual([]);
    expect(asked).toBe(0);
  });

  it('is judged for each device: a key arrives beside text for another one', async () => {
    const { ann, ben } = await cast();
    const benToo = await login(ben.localpart);
    const inboxes = [ben, benToo].map(deviceMessages);
    for (const inbox of inboxes) await inbox();
    const key = olmMessage();
    const messages = { [ben.userId]: { [ben.deviceId]: hello, [benToo.deviceId]: key } };
    expect((await as(ann, 'PUT', newPath(), { messages })).status).toBe(200);
    const [atBen, atBenToo] = await Promise.all(inboxes.map((inbox) => inbox()));
    expect(atBen).toEqual([]);
    expect(atBenToo?.map(({ content }) => content)).toEqual([key]);
  });

  it.each(
    [null, 'hello', [], ['hello'], { DEVICE: 'hello' }, { DEVICE: null }].map((odd) => [odd]),
  )('does not fail for a list of devices that is none: %j', async (odd) => {
    const people = await cast();
    const { ann, ben, annToo } = people;
    const { messages } = toDeviceBody([annToo]) as { messages: Json };
    const body = { messages: { ...messages, [ben.userId]: odd } };
    expect((await as(ann, 'PUT', newPath(), body)).status).toBe(200);
    expect(await people.arrived()).toEqual(['annToo']);
  });
});

describe('without a clear answer', () => {
  it.each(['error', 'malformed', 'truthy', 'slow'] as const satisfies readonly PolicyMode[])(
    'nobody gets a message in mode %s, and the client is told to try again',
    async (mode) => {
      const people = await cast();
      await setPolicy(mode);
      expectRetry(await sendToAll(people), people);
      expect(await people.arrived()).toEqual([]);
    },
  );
});

describe('with the policy service stopped', () => {
  afterEach(async () => {
    await compose('start', 'policy-stub');
    await setPolicy('allow');
  });

  it('a message fails with 503, and arrives once when it is sent again', async () => {
    const people = await cast();
    const path = newPath();
    await compose('stop', 'policy-stub');
    expectRetry(await sendToAll(people, path), people);
    expect(await people.arrived()).toEqual([]);

    await compose('start', 'policy-stub');
    await setPolicy('allow');
    expect((await sendToAll(people, path)).status).toBe(200);
    expect(await people.arrived()).toEqual(['annToo', 'ben']);
    expect((await sendToAll(people, path)).status).toBe(200);
    expect(await people.arrived()).toEqual([]);
  });

  it('a message to the own devices is delivered', async () => {
    const people = await cast();
    const { ann, annToo } = people;
    await compose('stop', 'policy-stub');
    const { status } = await as(ann, 'PUT', newPath(), toDeviceBody([annToo]));
    expect(status).toBe(200);
    expect(await people.arrived()).toEqual(['annToo']);
  });
});
