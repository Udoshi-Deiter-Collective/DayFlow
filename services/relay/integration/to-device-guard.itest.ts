import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { as, deviceInbox, sharedRoom, threePeople, toDeviceBody, V3 } from './rooms.js';
import {
  type Answer,
  compose,
  createRoomBody,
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
  as(ann, 'PUT', path, toDeviceBody(ann, [stranger, annToo, ben, dan]));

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
    const toEvery = toDeviceBody(ann, [stranger, ben, dan], () => '*');
    expect((await as(ann, 'PUT', newPath(version), toEvery)).status).toBe(200);
    expect(await people.arrived()).toEqual(['ben']);

    await setPolicy('deny_to_device');
    expect((await as(ann, 'PUT', newPath(version), toEvery)).status).toBe(200);
    expect(await people.arrived()).toEqual([]);
  });

  it('has no other way in', async () => {
    const people = await cast();
    const { ann, ben, stranger } = people;
    const body = toDeviceBody(ann, [stranger, ben]);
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
    const { status } = await as(ann, 'PUT', newPath(), toDeviceBody(ann, [annToo]));
    expect(status).toBe(200);
    expect(await people.arrived()).toEqual(['annToo']);
  });
});
