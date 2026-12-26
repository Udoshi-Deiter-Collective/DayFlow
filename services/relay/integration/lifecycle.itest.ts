import { beforeAll, describe, expect, it } from 'vitest';
import { eventually } from './relay-harness.js';
import { as, createRoom, join, patiently, V3, write } from './rooms.js';
import {
  compose,
  createRoomBody,
  login,
  MATRIX_PROXY_URL,
  matrix,
  POLICY_SECRET,
  policyRequests,
  type Session,
  setPolicy,
  signToken,
  synapseHealthy,
  text,
  tokenLogin,
} from './support.js';

/** The end of data at a real Synapse, checked in its storage (DF-173). Nothing here is real data. */

const asRelay = (path: string, body: unknown, secret = POLICY_SECRET) =>
  matrix('POST', `/_synapse/dayflow/${path}`, { token: secret, body });

const upload = async (who: Session): Promise<string> => {
  const res = await fetch(`${MATRIX_PROXY_URL}/_matrix/media/v3/upload`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${who.token}`,
      'content-type': 'application/octet-stream',
    },
    body: 'locked bytes of a test file',
  });
  expect(res.status).toBe(200);
  const { content_uri: uri } = (await res.json()) as { content_uri: string };
  return uri.slice(uri.lastIndexOf('/') + 1);
};

const sql = async (query: string): Promise<string> =>
  (
    await compose(
      ...['exec', '-T', 'synapse-postgres'],
      ...['psql', '-U', 'synapse', '-d', 'synapse', '-v', 'ON_ERROR_STOP=1', '-Atc', query],
    )
  ).trim();

/** Where Synapse keeps a local file: two folders of two characters each, then the rest. */
const isStored = async (mediaId: string): Promise<boolean> => {
  const path = `/data/media_store/local_content/${mediaId.slice(0, 2)}/${mediaId.slice(2, 4)}/${mediaId.slice(4)}`;
  const answer = await compose(
    'exec',
    '-T',
    'synapse',
    'sh',
    '-c',
    `test -e '${path}' && echo yes || echo no`,
  );
  return answer.trim() === 'yes';
};

const pair = async (): Promise<{ one: Session; other: Session; roomId: string }> => {
  const [one, other] = [await login(), await login()];
  const made = await patiently(() => createRoom(one, createRoomBody('direct', [other.userId])));
  expect(made.status).toBe(200);
  const roomId = text(made.json['room_id']);
  expect((await patiently(() => join(other, roomId))).status).toBe(200);
  return { one, other, roomId };
};

const say = async (who: Session, roomId: string): Promise<string> => {
  const answer = await patiently(() => write(who, roomId));
  expect(answer.status).toBe(200);
  return text(answer.json['event_id']);
};

const contentOf = async (seenBy: Session, roomId: string, eventId: string) => {
  const path = `${V3}/rooms/${encodeURIComponent(roomId)}/event/${encodeURIComponent(eventId)}`;
  return (await as(seenBy, 'GET', path)).json['content'];
};

beforeAll(async () => {
  await synapseHealthy();
  await setPolicy('allow');
});

describe('erasing an account', () => {
  it('needs the secret of the policy', async () => {
    const { userId } = await login();
    expect((await asRelay('erase', { userId }, 'x'.repeat(43))).status).toBe(401);
    expect((await asRelay('retention', {}, 'x'.repeat(43))).status).toBe(401);
  });

  it('redacts their messages, deletes their files and ends the account', async () => {
    const { one, other, roomId } = await pair();
    const theirs = await say(one, roomId);
    const kept = await say(other, roomId);
    const file = await upload(one);
    const keptFile = await upload(other);
    expect(await isStored(file)).toBe(true);
    await setPolicy('allow'); // clears the record of questions

    expect((await asRelay('erase', { userId: one.userId })).status).toBe(200);

    expect(await contentOf(other, roomId, theirs)).toEqual({});
    expect(await contentOf(other, roomId, kept)).toHaveProperty('ciphertext');
    expect(await isStored(file)).toBe(false);
    expect(await isStored(keptFile)).toBe(true);
    expect((await as(one, 'GET', `${V3}/account/whoami`)).status).toBe(401);
    const again = await tokenLogin(await signToken(one.localpart), one.deviceId);
    expect(again.status).toBe(403);
    expect(again.json['errcode']).toBe('M_USER_DEACTIVATED');
    expect(await sql(`SELECT deactivated FROM users WHERE name = '${one.userId}'`)).toBe('1');
    // The relay has no account to answer for, so it was not asked about the redaction.
    expect(JSON.stringify(await policyRequests())).not.toContain('m.room.redaction');

    // Repeatable, and nothing to do for someone who never signed in.
    expect((await asRelay('erase', { userId: one.userId })).status).toBe(200);
    const stranger = `@u${'0'.repeat(32)}:${one.userId.split(':').slice(1).join(':')}`;
    expect((await asRelay('erase', { userId: stranger })).status).toBe(200);
  });
});

describe('retention', () => {
  it('removes old messages and old files from storage, and nothing newer', async () => {
    const { one, roomId } = await pair();
    const old = await say(one, roomId);
    const oldFile = await upload(one);
    // A year and a month ago, for everything so far: Synapse finds its place by these times.
    const ago = 400 * 86_400_000;
    await sql(`UPDATE events SET origin_server_ts = origin_server_ts - ${ago},
               received_ts = received_ts - ${ago}`);
    await sql(`UPDATE local_media_repository SET created_ts = created_ts - ${ago},
               last_access_ts = last_access_ts - ${ago}`);
    const fresh = await say(one, roomId);
    const freshFile = await upload(one);
    const count = (eventId: string) =>
      sql(`SELECT COUNT(*) FROM event_json WHERE event_id = '${eventId}'`);
    expect(await count(old)).toBe('1');

    expect((await asRelay('retention', {})).status).toBe(200);

    await eventually(async () => (await count(old)) === '0');
    expect(await count(fresh)).toBe('1');
    expect(await isStored(oldFile)).toBe(false);
    expect(await isStored(freshFile)).toBe(true);
  });
});
