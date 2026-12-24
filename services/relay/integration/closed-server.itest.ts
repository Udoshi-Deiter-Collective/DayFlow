import { generateKeyPairSync } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  createRoomBody,
  login,
  matrix,
  newLocalpart,
  object,
  setPolicy,
  signToken,
  text,
  tokenLogin,
} from './support.js';

const V3 = '/_matrix/client/v3';

// The relay's stand-in allows everything here, so a refusal comes from Synapse's own configuration
// or from a rule that the module applies by itself.
beforeAll(() => setPolicy('allow'));

describe('sign-in', () => {
  it('offers exactly the token flow and the inert application service flow', async () => {
    const { status, json } = await matrix('GET', `${V3}/login`);
    expect(status).toBe(200);
    const flows = Array.isArray(json['flows']) ? json['flows'] : [];
    expect(flows.map((flow) => object(flow)['type']).sort()).toEqual([
      'm.login.application_service',
      'org.matrix.login.jwt',
    ]);
  });

  it('refuses a password', async () => {
    const { localpart } = await login();
    const { status } = await matrix('POST', `${V3}/login`, {
      body: {
        type: 'm.login.password',
        identifier: { type: 'm.id.user', user: localpart },
        password: 'password',
      },
    });
    expect(status).toBe(400);
  });

  it.each(['register', 'register?kind=guest'])('refuses %s', async (path) => {
    const { status, json } = await matrix('POST', `${V3}/${path}`, { body: {} });
    expect(status).toBe(403);
    expect(json).not.toHaveProperty('access_token');
  });

  it('accepts the relay key, and refuses a token with one thing wrong', async () => {
    const localpart = newLocalpart();
    const { privateKey } = generateKeyPairSync('ed25519');
    // Synapse grants two minutes for clock differences.
    const expiresAt = Math.floor(Date.now() / 1000) - 190;
    expect((await tokenLogin(await signToken(localpart), 'D')).status).toBe(200);
    for (const change of [
      { key: privateKey },
      { audience: 'someone-else' },
      { issuer: 'someone-else' },
      { expiresAt },
    ]) {
      const { status, json } = await tokenLogin(await signToken(localpart, change), 'D');
      expect(status, Object.keys(change).join()).toBe(403);
      expect(json).not.toHaveProperty('access_token');
    }
  });

  it('does not limit 12 sign-ins in a row from one address', async () => {
    for (let count = 0; count < 12; count += 1) {
      const { status } = await tokenLogin(await signToken(newLocalpart()), 'D');
      expect(status).toBe(200);
    }
  });

  it('gives access for at most 15 minutes', async () => {
    const { expiresInMs } = await login();
    expect(expiresInMs).toBeGreaterThan(0);
    expect(expiresInMs).toBeLessThanOrEqual(900_000);
  });

  it('ends every token of a device when a second sign-in on it logs out', async () => {
    const first = await login();
    const whoami = () => matrix('GET', `${V3}/account/whoami`, { token: first.token });
    expect((await whoami()).status).toBe(200);

    const second = await login(first.localpart, first.deviceId);
    const logout = await matrix('POST', `${V3}/logout`, { token: second.token, body: {} });
    expect(logout.status).toBe(200);

    expect((await whoami()).status).toBe(401);
    const refresh = await matrix('POST', `${V3}/refresh`, {
      body: { refresh_token: first.refreshToken },
    });
    expect(refresh.status).toBe(401);
  });
});

describe('contact with the outside', () => {
  it.each(['/_matrix/federation/v1/version', '/_matrix/key/v2/server'])(
    'has no %s',
    async (path) => {
      expect((await matrix('GET', path)).status).toBe(404);
    },
  );

  it('finds nobody in the user directory', async () => {
    const [searcher, other] = [await login(), await login()];
    const { status, json } = await matrix('POST', `${V3}/user_directory/search`, {
      token: searcher.token,
      body: { search_term: other.localpart },
    });
    expect(status).toBe(200);
    expect(json['results']).toEqual([]);
  });

  it('refuses public rooms and aliases, and lists none', async () => {
    const { token } = await login();
    const room = await matrix('POST', `${V3}/createRoom`, {
      token,
      body: createRoomBody('group'),
    });
    expect(room.status).toBe(200);
    const roomId = text(room.json['room_id']);

    const publish = await matrix('PUT', `${V3}/directory/list/room/${encodeURIComponent(roomId)}`, {
      token,
      body: { visibility: 'public' },
    });
    expect(publish.status).toBe(403);
    const alias = await matrix(
      'PUT',
      `${V3}/directory/room/${encodeURIComponent(`#${newLocalpart()}:localhost`)}`,
      { token, body: { room_id: roomId } },
    );
    expect(alias.status).toBe(403);
    for (const body of [
      { visibility: 'public' },
      { ...createRoomBody('group'), visibility: 'public' },
    ]) {
      const asked = await matrix('POST', `${V3}/createRoom`, { token, body });
      expect([asked.status, asked.json['errcode']]).toEqual([403, 'M_FORBIDDEN']);
    }
    const rooms = await matrix('GET', `${V3}/joined_rooms`, { token });
    expect(rooms.json['joined_rooms']).toEqual([roomId]);
    const list = `${V3}/directory/list/room/${encodeURIComponent(roomId)}`;
    const listing = await matrix('GET', list, { token });
    expect(listing.json['visibility']).toBe('private');

    const { status, json } = await matrix('GET', `${V3}/publicRooms`, { token });
    expect(status).toBe(200);
    expect(json['chunk']).toEqual([]);
  });

  it.each(['/_matrix/client/v1/media/preview_url', '/_matrix/media/v3/preview_url'])(
    'refuses a link preview at %s',
    async (path) => {
      const { token } = await login();
      const target = encodeURIComponent('http://policy-stub:8080/preview');
      const { status } = await matrix('GET', `${path}?url=${target}`, { token });
      expect([403, 404]).toContain(status);
    },
  );
});

describe('profiles', () => {
  it.each(['displayname', 'avatar_url', 'm.tz', 'my.dayflow.note'])(
    'cannot be given a %s, which others could read',
    async (field) => {
      const { token, userId } = await login();
      const path = `${V3}/profile/${encodeURIComponent(userId)}`;
      const profile = async () => (await matrix('GET', path, { token })).json;
      const before = await profile();
      const { status } = await matrix('PUT', `${path}/${field}`, {
        token,
        body: { [field]: 'HEY' },
      });
      expect(await profile()).toEqual(before);
      expect(status).toBe(403);
    },
  );
});

describe('rooms and uploads', () => {
  it('encrypts a new room without being asked', async () => {
    const { token } = await login();
    const room = await matrix('POST', `${V3}/createRoom`, {
      token,
      body: createRoomBody('group'),
    });
    const roomId = encodeURIComponent(text(room.json['room_id']));
    const { status, json } = await matrix('GET', `${V3}/rooms/${roomId}/state/m.room.encryption/`, {
      token,
    });
    expect(status).toBe(200);
    expect(json['algorithm']).toBe('m.megolm.v1.aes-sha2');
  });

  it('limits an upload to 100 MB', async () => {
    const { token } = await login();
    const { json } = await matrix('GET', '/_matrix/client/v1/media/config', { token });
    expect(json['m.upload.size']).toBe(104_857_600);
  });
});
