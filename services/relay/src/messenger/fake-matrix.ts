import type { KeyObject } from 'node:crypto';
import { jwtVerify } from 'jose';
import { z } from 'zod';
import { MATRIX_JWT_AUDIENCE, MATRIX_JWT_ISSUER, type MatrixFetch } from './matrix-client.js';

export type FakeMatrixMode = 'up' | 'down' | 'rate_limited' | 'echo_error';

export interface FakeMatrixRequest {
  readonly method: string;
  readonly url: string;
  readonly authorization: string | null;
  readonly body: unknown;
}

export interface FakeMatrix {
  readonly fetch: MatrixFetch;
  /** Every request, also those that failed. */
  readonly requests: readonly FakeMatrixRequest[];
  setMode(mode: FakeMatrixMode): void;
  /** Whether an access or refresh token still works. */
  isLive(token: string): boolean;
  /**
   * Run `hook` once, after the next login was sent and before Synapse handles it. Requests made
   * inside the hook overtake that login.
   */
  beforeNextLogin(hook: () => Promise<void>): void;
  /** A room as it stands. `inviterId` sent every open invitation. Returns the room ID. */
  addRoom(room: FakeRoom): string;
  membershipOf(roomId: string, userId: string): string | null;
  /** The person's `m.ignored_user_list` document, or null. */
  ignoreListOf(userId: string): unknown;
  setIgnoreList(userId: string, document: unknown): void;
  /** Devices that still have a session. */
  openDevices(): readonly { readonly userId: string; readonly deviceId: string }[];
}

export interface FakeRoom {
  /** What the create event says, also nonsense. Undefined leaves it out. */
  readonly kind: unknown;
  readonly members: Readonly<Record<string, string>>;
  readonly inviterId?: string;
}

export const FAKE_RETRY_AFTER_MS = 2500;

const loginBody = z.strictObject({
  type: z.literal('org.matrix.login.jwt'),
  token: z.string(),
  device_id: z.string(),
  refresh_token: z.boolean(),
});

const sharedRoomsBody = z.strictObject({ userId: z.string(), otherUserId: z.string() });

const groupPeopleBody = z.strictObject({ userId: z.string(), roomId: z.string() });

const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

/**
 * The part of Synapse the relay uses, with the behavior found in 01-RESEARCH.md finding 1: a second
 * login on a device leaves its older tokens valid, and a logout removes the device with all of them.
 */
export function createFakeMatrix({
  serverName,
  publicKey,
  policySecret,
  now = Date.now,
}: {
  readonly serverName: string;
  readonly publicKey: KeyObject;
  readonly policySecret: string;
  readonly now?: () => number;
}): FakeMatrix {
  const requests: FakeMatrixRequest[] = [];
  /** Token to the device it belongs to. */
  const tokens = new Map<string, string>();
  let mode: FakeMatrixMode = 'up';
  let hook: (() => Promise<void>) | null = null;
  let issued = 0;
  const rooms = new Map<string, FakeRoom>();
  const ignoreLists = new Map<string, unknown>();

  const issue = (kind: string, device: string): string => {
    issued += 1;
    const token = `${kind}_${issued}`;
    tokens.set(token, device);
    return token;
  };

  const login = async (raw: unknown): Promise<Response> => {
    const body = loginBody.safeParse(raw);
    if (!body.success) return json(400, { errcode: 'M_BAD_JSON' });
    const { token, device_id, refresh_token } = body.data;
    const verified = await jwtVerify(token, publicKey, {
      issuer: MATRIX_JWT_ISSUER,
      audience: MATRIX_JWT_AUDIENCE,
      algorithms: ['EdDSA'],
      currentDate: new Date(now()),
    }).catch(() => null);
    if (!verified?.payload.sub) return json(403, { errcode: 'M_FORBIDDEN' });

    const user_id = `@${verified.payload.sub}:${serverName}`;
    const device = `${user_id}|${device_id}`;
    return json(200, {
      user_id,
      device_id,
      access_token: issue('syt', device),
      ...(refresh_token ? { refresh_token: issue('syr', device), expires_in_ms: 900_000 } : {}),
    });
  };

  const logout = (authorization: string | null): Response => {
    const device = tokens.get(authorization?.replace(/^Bearer /, '') ?? '');
    if (device === undefined) return json(401, { errcode: 'M_UNKNOWN_TOKEN' });
    for (const [token, owner] of tokens) if (owner === device) tokens.delete(token);
    return json(200, {});
  };

  const userOf = (authorization: string | null): string | null =>
    tokens.get(authorization?.replace(/^Bearer /, '') ?? '')?.split('|')[0] ?? null;

  /** As the policy module answers: rooms with both people, and invitations from the other one. */
  const sharedRooms = (raw: unknown): Response => {
    const body = sharedRoomsBody.safeParse(raw);
    if (!body.success) return json(400, { errcode: 'M_BAD_JSON' });
    const { userId, otherUserId } = body.data;
    const isPresent = (membership: string | undefined) =>
      membership === 'join' || membership === 'invite';
    const shared = [...rooms].flatMap(([roomId, { kind, members, inviterId = null }]) => {
      const membership = members[userId];
      if (!isPresent(membership)) return [];
      const inviter = membership === 'invite' ? inviterId : null;
      if (!isPresent(members[otherUserId]) && inviter !== otherUserId) return [];
      return [
        {
          roomId,
          kind: kind === 'direct' || kind === 'group' ? kind : null,
          membership,
          inviterId: inviter,
          members: Object.entries(members)
            .filter(([, state]) => isPresent(state))
            .map(([member, state]) => ({ userId: member, membership: state })),
        },
      ];
    });
    return json(200, { rooms: shared });
  };

  /** As the policy module answers: who has joined, for someone who has joined too. */
  const groupPeople = (raw: unknown): Response => {
    const body = groupPeopleBody.safeParse(raw);
    if (!body.success) return json(400, { errcode: 'M_BAD_JSON' });
    const { userId, roomId } = body.data;
    const room = rooms.get(roomId);
    const isMine = room?.kind === 'group' && room.members[userId] === 'join';
    const joined = Object.entries(room?.members ?? {}).filter(([, state]) => state === 'join');
    return json(200, { members: isMine ? joined.map(([member]) => member).sort() : null });
  };

  /** As call_people.py answers: everyone in the room, for someone who has joined it. */
  const callPeople = (raw: unknown): Response => {
    const body = groupPeopleBody.safeParse(raw);
    if (!body.success) return json(400, { errcode: 'M_BAD_JSON' });
    const { userId, roomId } = body.data;
    const room = rooms.get(roomId);
    const { kind, members = {} } = room ?? {};
    if ((kind !== 'direct' && kind !== 'group') || members[userId] !== 'join') {
      return json(200, { room: null });
    }
    const present = Object.entries(members)
      .filter(([, state]) => state === 'join' || state === 'invite')
      .map(([member, state]) => ({ userId: member, membership: state }));
    return json(200, { room: { kind, members: present } });
  };

  const leave = (userId: string, roomId: string): Response => {
    const room = rooms.get(roomId);
    if (!room) return json(404, { errcode: 'M_UNKNOWN' });
    if (!['join', 'invite'].includes(room.members[userId] ?? '')) {
      return json(403, { errcode: 'M_FORBIDDEN' });
    }
    rooms.set(roomId, { ...room, members: { ...room.members, [userId]: 'leave' } });
    return json(200, {});
  };

  /** What a signed-in person can do. */
  const asPerson = (
    userId: string,
    method: string,
    path: string,
    body: unknown,
  ): Response | null => {
    const room = path.match(/^\/_matrix\/client\/v3\/rooms\/([^/]+)\/leave$/)?.[1];
    if (method === 'POST' && room !== undefined) return leave(userId, decodeURIComponent(room));
    const ignoreList = `/_matrix/client/v3/user/${encodeURIComponent(userId)}/account_data/m.ignored_user_list`;
    if (path !== ignoreList) return null;
    if (method === 'PUT') {
      ignoreLists.set(userId, body);
      return json(200, {});
    }
    const list = ignoreLists.get(userId);
    return list === undefined ? json(404, { errcode: 'M_NOT_FOUND' }) : json(200, list);
  };

  return {
    requests,
    fetch: async (input, init) => {
      const request = new Request(input, init);
      const text = await request.text();
      const authorization = request.headers.get('authorization');
      const body: unknown = text === '' ? null : JSON.parse(text);
      requests.push({ method: request.method, url: request.url, authorization, body });

      const path = new URL(request.url).pathname;
      const isLogin = path === '/_matrix/client/v3/login';
      if (isLogin && hook) {
        const run = hook;
        hook = null;
        await run();
      }
      if (mode === 'down') throw new TypeError('fetch failed');
      if (mode === 'rate_limited') {
        return json(429, { errcode: 'M_LIMIT_EXCEEDED', retry_after_ms: FAKE_RETRY_AFTER_MS });
      }
      if (mode === 'echo_error') {
        return json(500, { errcode: text, error: `${text} ${authorization}` });
      }
      if (request.method === 'POST' && isLogin) return login(body);
      if (request.method === 'POST' && path === '/_matrix/client/v3/logout') {
        return logout(authorization);
      }
      if (request.method === 'POST' && path === '/_synapse/dayflow/shared_rooms') {
        return authorization === `Bearer ${policySecret}`
          ? sharedRooms(body)
          : json(401, { errcode: 'M_MISSING_TOKEN' });
      }
      if (request.method === 'POST' && path === '/_synapse/dayflow/group_people') {
        return authorization === `Bearer ${policySecret}`
          ? groupPeople(body)
          : json(401, { errcode: 'M_MISSING_TOKEN' });
      }
      if (request.method === 'POST' && path === '/_synapse/dayflow/call_people') {
        return authorization === `Bearer ${policySecret}`
          ? callPeople(body)
          : json(401, { errcode: 'M_MISSING_TOKEN' });
      }
      const userId = userOf(authorization);
      const answer = userId === null ? null : asPerson(userId, request.method, path, body);
      return answer ?? json(404, { errcode: 'M_UNRECOGNIZED' });
    },
    setMode: (next) => {
      mode = next;
    },
    isLive: (token) => tokens.has(token),
    beforeNextLogin: (next) => {
      hook = next;
    },
    addRoom: (room) => {
      const roomId = `!room${rooms.size + 1}/x:${serverName}`;
      rooms.set(roomId, room);
      return roomId;
    },
    membershipOf: (roomId, userId) => rooms.get(roomId)?.members[userId] ?? null,
    ignoreListOf: (userId) => ignoreLists.get(userId) ?? null,
    setIgnoreList: (userId, document) => {
      ignoreLists.set(userId, document);
    },
    openDevices: () =>
      [...new Set(tokens.values())].map((device) => {
        const [userId = '', deviceId = ''] = device.split('|');
        return { userId, deviceId };
      }),
  };
}
