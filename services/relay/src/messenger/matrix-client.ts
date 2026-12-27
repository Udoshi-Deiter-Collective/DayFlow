import { SignJWT } from 'jose';
import { z } from 'zod';
import type { MessengerConfig } from './config.js';
import type { MatrixDevice } from './store.js';

export type MatrixFetch = typeof fetch;

export const MATRIX_JWT_ISSUER = 'dayflow-relay';
export const MATRIX_JWT_AUDIENCE = 'dayflow-synapse';
const JWT_TTL_SECONDS = 60;
const REQUEST_TIMEOUT_MS = 5000;
const CLIENT_API = '/_matrix/client/v3';
/** Answered by the policy module (shared_rooms.py). No client can reach it through the proxy. */
const SHARED_ROOMS = '/_synapse/dayflow/shared_rooms';
/** Answered by the policy module (group_people.py). */
const GROUP_PEOPLE = '/_synapse/dayflow/group_people';
/** Answered by the policy module (call_people.py). */
const CALL_PEOPLE = '/_synapse/dayflow/call_people';
/** Answered by the policy module (join_chat.py). */
const JOIN_CHAT = '/_synapse/dayflow/join_chat';
/** Answered by the policy module (erase.py). Redacting and deleting can take a while. */
const ERASE = '/_synapse/dayflow/erase';
const ERASE_TIMEOUT_MS = 120_000;
const IGNORE_LIST = 'm.ignored_user_list';

export interface MatrixSession {
  readonly userId: string;
  readonly deviceId: string;
  readonly accessToken: string;
  readonly refreshToken: string;
  readonly expiresInMs: number;
}

/**
 * A failure carries only a status, a checked error code and a delay. Synapse's error text and the
 * errors of `fetch` can repeat the request, which holds the signed token.
 */
export interface MatrixFailure {
  readonly ok: false;
  readonly reason: 'rate_limited' | 'rejected' | 'unavailable';
  readonly status: number | null;
  readonly errcode: string | null;
  readonly retryAfterMs: number | null;
}
export type MatrixResult<T> = { readonly ok: true; readonly value: T } | MatrixFailure;

export type RoomKind = 'direct' | 'group';
export type Membership = 'join' | 'invite';

/** A room that two people have joined or are invited to. */
export interface SharedRoom {
  readonly roomId: string;
  /** Null when the room does not say, or says something else. */
  readonly kind: RoomKind | null;
  /** Of the person who asks. */
  readonly membership: Membership;
  /** Only for an open invitation. Whoever sent it may have left since. */
  readonly inviterId: string | null;
  readonly members: readonly { readonly userId: string; readonly membership: Membership }[];
}

/** What the relay can do as one person. */
export interface MatrixSessionActions {
  /** Also open invitations, those from people on the ignore list included. */
  sharedRooms(otherUserId: string): Promise<MatrixResult<readonly SharedRoom[]>>;
  /** Also rejects an invitation. */
  leave(roomId: string): Promise<MatrixResult<null>>;
  /** The whole `m.ignored_user_list` document, with fields that the relay does not know. */
  ignoredUsers(): Promise<MatrixResult<Readonly<Record<string, unknown>>>>;
  /** Replaces the whole document. */
  setIgnoredUsers(document: Readonly<Record<string, unknown>>): Promise<MatrixResult<null>>;
}

/** Neither method throws. */
export interface MatrixSessions {
  startSession(device: MatrixDevice): Promise<MatrixResult<MatrixSession>>;
  /** Ends the device with all its tokens. Succeeds only when Synapse confirmed the logout. */
  endSession(device: MatrixDevice): Promise<MatrixResult<null>>;
}

export interface MatrixGroups {
  /**
   * The Matrix IDs of everyone who has joined a group. Null when `userId` has not joined it, or it is
   * no group. Never throws.
   */
  groupPeople(userId: string, roomId: string): Promise<MatrixResult<readonly string[] | null>>;
}

export interface CallRoom {
  readonly kind: RoomKind;
  readonly members: readonly { readonly userId: string; readonly membership: Membership }[];
}

export interface MatrixCalls {
  /** Null when `userId` has not joined the room, or it is no chat. Never throws. */
  callPeople(userId: string, roomId: string): Promise<MatrixResult<CallRoom | null>>;
}

export interface MatrixClient extends MatrixSessions, MatrixGroups, MatrixCalls {
  /**
   * Redacts the person's messages in their rooms, deletes their files and deactivates the account
   * for good. Also succeeds for an account that is gone already or never signed in. Never throws.
   */
  eraseUser(userId: string): Promise<MatrixResult<null>>;
  /** Accepts the open invitations of these people to the room of their chat. Never throws. */
  joinChat(roomId: string, userIds: readonly string[]): Promise<MatrixResult<null>>;
  /**
   * Signs in on the device, runs `work` and always signs out. Succeeds only when both `work` and the
   * logout did. Never throws, also when `work` does. If the relay dies in between, the next call for
   * the same device removes what was left.
   */
  withSession(
    device: MatrixDevice,
    work: (actions: MatrixSessionActions) => Promise<MatrixResult<null>>,
  ): Promise<MatrixResult<null>>;
}

const loginAnswer = z.object({
  user_id: z.string(),
  device_id: z.string(),
  access_token: z.string().min(1),
});
const sessionAnswer = loginAnswer.extend({
  refresh_token: z.string().min(1),
  expires_in_ms: z.number().int().positive(),
});
const jsonObject = z.record(z.string(), z.unknown());
const membership = z.enum(['join', 'invite']);
/** The shape in deploy/synapse/contract/shared-rooms.json. */
const sharedRoomsAnswer = z.strictObject({
  rooms: z.array(
    z.strictObject({
      roomId: z.string(),
      kind: z.enum(['direct', 'group']).nullable(),
      membership,
      inviterId: z.string().nullable(),
      members: z.array(z.strictObject({ userId: z.string(), membership })),
    }),
  ),
});
/** The shape in deploy/synapse/contract/group-people.json. */
const groupPeopleAnswer = z.strictObject({ members: z.array(z.string()).nullable() });
/** The shape in deploy/synapse/contract/call-people.json. */
const callPeopleAnswer = z.strictObject({
  room: z
    .strictObject({
      kind: z.enum(['direct', 'group']),
      members: z.array(z.strictObject({ userId: z.string(), membership })),
    })
    .nullable(),
});
const errorAnswer = z.object({
  errcode: z
    .string()
    .regex(/^[A-Z0-9_.]{1,64}$/)
    .nullable()
    .catch(null),
  retry_after_ms: z.number().int().nonnegative().nullable().catch(null),
});

const unavailable = (status: number | null): MatrixFailure => ({
  ok: false,
  reason: 'unavailable',
  status,
  errcode: null,
  retryAfterMs: null,
});

const done: MatrixResult<null> = { ok: true, value: null };

async function readJson(res: Response): Promise<unknown> {
  try {
    return await res.json();
  } catch {
    return null;
  }
}

async function readFailure(res: Response): Promise<MatrixFailure> {
  const parsed = errorAnswer.safeParse(await readJson(res));
  const failure = {
    ...unavailable(res.status),
    errcode: parsed.success ? parsed.data.errcode : null,
  };
  if (res.status === 429) {
    const retryAfterMs = parsed.success ? parsed.data.retry_after_ms : null;
    return { ...failure, reason: 'rate_limited', retryAfterMs };
  }
  return res.status === 403 ? { ...failure, reason: 'rejected' } : failure;
}

export function createMatrixClient({
  config,
  fetch,
  now,
}: {
  readonly config: MessengerConfig;
  readonly fetch: MatrixFetch;
  readonly now: () => number;
}): MatrixClient {
  const signToken = (localpart: string): Promise<string> => {
    const issuedAt = Math.floor(now() / 1000);
    return new SignJWT()
      .setProtectedHeader({ alg: 'EdDSA' })
      .setIssuer(MATRIX_JWT_ISSUER)
      .setAudience(MATRIX_JWT_AUDIENCE)
      .setSubject(localpart)
      .setIssuedAt(issuedAt)
      .setNotBefore(issuedAt)
      .setExpirationTime(issuedAt + JWT_TTL_SECONDS)
      .sign(config.jwtPrivateKey);
  };

  const send = (
    method: 'GET' | 'PUT' | 'POST',
    path: string,
    {
      token,
      body,
      api = CLIENT_API,
      timeoutMs = REQUEST_TIMEOUT_MS,
    }: {
      readonly token?: string;
      readonly body?: unknown;
      readonly api?: string;
      readonly timeoutMs?: number;
    },
  ): Promise<Response> =>
    fetch(`${config.internalUrl}${api}${path}`, {
      method,
      headers: {
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      // A redirect would carry the signed token to another address.
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    });

  const login = async <T extends z.infer<typeof loginAnswer>>(
    device: MatrixDevice,
    withRefreshToken: boolean,
    schema: z.ZodType<T>,
  ): Promise<MatrixResult<T>> => {
    const res = await send('POST', '/login', {
      body: {
        type: 'org.matrix.login.jwt',
        token: await signToken(device.localpart),
        device_id: device.matrixDeviceId,
        refresh_token: withRefreshToken,
      },
    });
    if (res.status !== 200) return readFailure(res);
    const parsed = schema.safeParse(await readJson(res));
    if (
      !parsed.success ||
      parsed.data.user_id !== `@${device.localpart}:${config.serverName}` ||
      parsed.data.device_id !== device.matrixDeviceId
    ) {
      return unavailable(200);
    }
    return { ok: true, value: parsed.data };
  };

  /** Turns every way in which a request can fail into a result. */
  const guarded = async <T>(work: () => Promise<MatrixResult<T>>): Promise<MatrixResult<T>> => {
    try {
      return await work();
    } catch {
      return unavailable(null);
    }
  };
  /** For a request whose answer says nothing more than that it worked. */
  const confirm = (...request: Parameters<typeof send>): Promise<MatrixResult<null>> =>
    guarded(async () => {
      const res = await send(...request);
      if (res.status !== 200) return readFailure(res);
      await readJson(res); // frees the connection
      return done;
    });
  const read = <T>(schema: z.ZodType<T>, ...request: Parameters<typeof send>) =>
    guarded<T>(async () => {
      const res = await send(...request);
      if (res.status !== 200) return readFailure(res);
      const parsed = schema.safeParse(await readJson(res));
      return parsed.success ? { ok: true, value: parsed.data } : unavailable(200);
    });

  const logout = (token: string) => confirm('POST', '/logout', { token, body: {} });
  const actionsAs = (userId: string, token: string): MatrixSessionActions => {
    const ignoreList = `/user/${encodeURIComponent(userId)}/account_data/${IGNORE_LIST}`;
    return {
      sharedRooms: async (otherUserId) => {
        const answer = await read(sharedRoomsAnswer, 'POST', '', {
          api: SHARED_ROOMS,
          token: config.policySecret,
          body: { userId, otherUserId },
        });
        return answer.ok ? { ok: true, value: answer.value.rooms } : answer;
      },
      // Nothing in the body: a reason would show the others that this was no ordinary leave.
      leave: (roomId) =>
        confirm('POST', `/rooms/${encodeURIComponent(roomId)}/leave`, { token, body: {} }),
      ignoredUsers: async () => {
        const list = await read(jsonObject, 'GET', ignoreList, { token });
        const isAbsent = !list.ok && list.status === 404 && list.errcode === 'M_NOT_FOUND';
        return isAbsent ? { ok: true, value: {} } : list;
      },
      setIgnoredUsers: (document) => confirm('PUT', ignoreList, { token, body: document }),
    };
  };

  return {
    callPeople: async (userId, roomId) => {
      const answer = await read(callPeopleAnswer, 'POST', '', {
        api: CALL_PEOPLE,
        token: config.policySecret,
        body: { userId, roomId },
      });
      return answer.ok ? { ok: true, value: answer.value.room } : answer;
    },
    eraseUser: (userId) =>
      confirm('POST', '', {
        api: ERASE,
        token: config.policySecret,
        body: { userId },
        timeoutMs: ERASE_TIMEOUT_MS,
      }),
    joinChat: (roomId, userIds) =>
      confirm('POST', '', {
        api: JOIN_CHAT,
        token: config.policySecret,
        body: { roomId, userIds },
      }),
    groupPeople: async (userId, roomId) => {
      const answer = await read(groupPeopleAnswer, 'POST', '', {
        api: GROUP_PEOPLE,
        token: config.policySecret,
        body: { userId, roomId },
      });
      return answer.ok ? { ok: true, value: answer.value.members } : answer;
    },
    startSession: (device) =>
      guarded(async () => {
        const result = await login(device, true, sessionAnswer);
        if (!result.ok) return result;
        const { user_id, device_id, access_token, refresh_token, expires_in_ms } = result.value;
        return {
          ok: true,
          value: {
            userId: user_id,
            deviceId: device_id,
            accessToken: access_token,
            refreshToken: refresh_token,
            expiresInMs: expires_in_ms,
          },
        };
      }),
    endSession: (device) =>
      guarded(async () => {
        const result = await login(device, false, loginAnswer);
        return result.ok ? logout(result.value.access_token) : result;
      }),
    withSession: (device, work) =>
      guarded(async () => {
        const session = await login(device, false, loginAnswer);
        if (!session.ok) return session;
        const { user_id, access_token } = session.value;
        const worked = await guarded(() => work(actionsAs(user_id, access_token)));
        const ended = await logout(access_token);
        return worked.ok ? ended : worked;
      }),
  };
}
