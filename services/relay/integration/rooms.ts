import { randomBytes, randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { expect } from 'vitest';
import {
  type Answer,
  createRoomBody,
  encryptedEvent,
  type Json,
  login,
  matrix,
  object,
  type Session,
  SYNAPSE_URL,
  text,
} from './support.js';

/** What a client can do in rooms, called directly as a modified client would. */

export const V3 = '/_matrix/client/v3';
export const at = encodeURIComponent;
export const roomPath = (roomId: string): string => `${V3}/rooms/${at(roomId)}`;

export const as = (who: Session, method: string, path: string, body?: unknown): Promise<Answer> =>
  matrix(method, path, { token: who.token, ...(body === undefined ? {} : { body }) });

/** New people for each case: Synapse limits rooms, invitations and events per person. */
export const threePeople = async (): Promise<readonly [Session, Session, Session]> => [
  await login(),
  await login(),
  await login(),
];

export const createRoom = (by: Session, body: Json = createRoomBody('group')): Promise<Answer> =>
  as(by, 'POST', `${V3}/createRoom`, body);
export const invite = (by: Session, roomId: string, whom: Session): Promise<Answer> =>
  as(by, 'POST', `${roomPath(roomId)}/invite`, { user_id: whom.userId });
export const join = (who: Session, roomId: string): Promise<Answer> =>
  as(who, 'POST', `${V3}/join/${at(roomId)}`, {});
export const leave = (who: Session, roomId: string): Promise<Answer> =>
  as(who, 'POST', `${roomPath(roomId)}/leave`, {});

export const kick = (by: Session, roomId: string, whom: Session): Promise<Answer> =>
  as(by, 'POST', `${roomPath(roomId)}/kick`, { user_id: whom.userId });

export const setState = (
  by: Session,
  roomId: string,
  type: string,
  stateKey: string,
  body: Json,
): Promise<Answer> => as(by, 'PUT', `${roomPath(roomId)}/state/${type}/${at(stateKey)}`, body);
/** Room state takes every key, while `/leave`, `/kick` and `/invite` drop most of them. */
export const setMember = (
  by: Session,
  roomId: string,
  whom: Session,
  body: Json,
): Promise<Answer> => setState(by, roomId, 'm.room.member', whom.userId, body);

export const send = (by: Session, roomId: string, type: string, body: Json): Promise<Answer> =>
  as(by, 'PUT', `${roomPath(roomId)}/send/${type}/${randomUUID()}`, body);

export const write = (by: Session, roomId: string): Promise<Answer> =>
  send(by, roomId, 'm.room.encrypted', encryptedEvent());

/** Synapse limits what each person does. Waits as it asks, instead of raising the limits. */
export async function patiently(request: () => Promise<Answer>): Promise<Answer> {
  for (;;) {
    const answer = await request();
    if (answer.status !== 429) return answer;
    await sleep(Math.min(Number(answer.json['retry_after_ms'] ?? 1_000), 10_000) + 50);
  }
}

/** One writes, and the other can read exactly that. */
export async function expectDelivered(from: Session, to: Session, roomId: string): Promise<void> {
  const content = encryptedEvent();
  const sent = await patiently(() => send(from, roomId, 'm.room.encrypted', content));
  expect([sent.status, sent.json['errcode']]).toEqual([200, undefined]);
  const path = `${roomPath(roomId)}/event/${at(text(sent.json['event_id']))}`;
  expect((await as(to, 'GET', path)).json['content']).toEqual(content);
}

/** Rooms to which someone has an open invitation. */
export async function invitationsOf(who: Session): Promise<readonly string[]> {
  // A filter of its own each time: Synapse answers a repeated first sync from its cache.
  const filter = at(JSON.stringify({ room: { timeline: { limit: 1 + (syncs++ % 50) } } }));
  const { status, json } = await as(who, 'GET', `${V3}/sync?timeout=0&filter=${filter}`);
  expect(status).toBe(200);
  return Object.keys(object(object(json['rooms'])['invite']));
}
let syncs = 0;

/** A room that the first person made and the second has joined. */
export async function sharedRoom(
  kind: 'direct' | 'group',
  creator: Session,
  member: Session,
): Promise<string> {
  const { status, json } = await patiently(() =>
    createRoom(creator, createRoomBody(kind, [member.userId])),
  );
  expect(status).toBe(200);
  const roomId = text(json['room_id']);
  expect((await patiently(() => join(member, roomId))).status).toBe(200);
  return roomId;
}

export const joinedRooms = async (who: Session): Promise<unknown> =>
  (await as(who, 'GET', `${V3}/joined_rooms`)).json['joined_rooms'];

const list = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : []);

/** Every event with its content, and the state in force, as someone in the room sees them. */
export async function contentsOf(seenBy: Session, roomId: string): Promise<Json> {
  const { status, json } = await as(seenBy, 'GET', `${roomPath(roomId)}/messages?dir=b&limit=100`);
  expect(status).toBe(200);
  const events = list(json['chunk']).map((event) => {
    const { event_id: id, type, content } = object(event);
    return { id, type, content };
  });
  // Not with `matrix`, which reads only objects: this answer is a list.
  const res = await fetch(`${SYNAPSE_URL}${roomPath(roomId)}/state`, {
    headers: { authorization: `Bearer ${seenBy.token}` },
  });
  const state = list(await res.json()).map((event) => {
    const { type, state_key: key, event_id: id } = object(event);
    return [type, key, id].map(String).join(' ');
  });
  // An empty answer would equal another empty answer, and prove nothing.
  expect(events.length).toBeGreaterThan(0);
  expect(state.length).toBeGreaterThan(0);
  return { events, state: [...state].sort() };
}

/** A 500 also refuses, but means that the policy module let an exception out. */
export function expectRefused({ status, json }: Answer): void {
  expect([status, json['errcode']]).toEqual([403, 'M_FORBIDDEN']);
}

/**
 * The attack is refused, and the room is exactly as it was. `status` is given where Synapse refuses
 * the form of a request before it asks the module.
 */
export async function expectNoEffect(
  seenBy: Session,
  roomId: string,
  attack: () => Promise<Answer>,
  status?: number,
): Promise<void> {
  const before = await contentsOf(seenBy, roomId);
  const answer = await attack();
  expect(await contentsOf(seenBy, roomId)).toEqual(before);
  if (status === undefined) expectRefused(answer);
  else expect(answer.status).toBe(status);
}

const randomKey = (): string => randomBytes(32).toString('base64').replace(/=+$/, '');

/** Of the form in which a client sends a room key. The module passes nothing else on (D-61). */
export const olmMessage = (): Json => {
  // Version 3, and the first field with a key of 32 bytes.
  const body = Buffer.concat([Buffer.from([3, 10, 32]), randomBytes(300)]);
  return {
    algorithm: 'm.olm.v1.curve25519-aes-sha2',
    sender_key: randomKey(),
    ciphertext: { [randomKey()]: { type: 0, body: body.toString('base64') } },
    'org.matrix.msgid': randomBytes(16).toString('hex'),
  };
};

/** With one message for each named device, or for all of a person's devices with `*`. */
export const toDeviceBody = (
  to: readonly Session[],
  device: (who: Session) => string = ({ deviceId }) => deviceId,
  content: () => Json = olmMessage,
): Json => ({
  messages: Object.fromEntries(to.map((who) => [who.userId, { [device(who)]: content() }])),
});
/** As a client sends a room key. */
export const sendToDevice = (by: Session, ...to: readonly Session[]): Promise<Answer> =>
  as(by, 'PUT', `${V3}/sendToDevice/m.room.encrypted/${randomUUID()}`, toDeviceBody(to));

/** The senders of what `deviceMessages` would return. */
export function deviceInbox(who: Session): () => Promise<readonly unknown[]> {
  const messages = deviceMessages(who);
  return async () => (await messages()).map(({ sender }) => sender);
}

/** Reads what arrives at this device, each message once: those since the last call. */
export function deviceMessages(who: Session): () => Promise<readonly Json[]> {
  // Without `since`, Synapse would answer the same request from its cache.
  let since = '';
  return async () => {
    const { json } = await as(who, 'GET', `${V3}/sync?timeout=0${since}`);
    since = `&since=${at(text(json['next_batch']))}`;
    return list(object(json['to_device'])['events']).map(object);
  };
}
