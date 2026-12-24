import { SignJWT } from 'jose';
import { z } from 'zod';
import type { MessengerConfig } from './config.js';
import type { MatrixDevice } from './store.js';

export type MatrixFetch = typeof fetch;

export const MATRIX_JWT_ISSUER = 'dayflow-relay';
export const MATRIX_JWT_AUDIENCE = 'dayflow-synapse';
const JWT_TTL_SECONDS = 60;
const REQUEST_TIMEOUT_MS = 5000;
/** An initial sync lists every room of the person. */
const SYNC_TIMEOUT_MS = 15_000;
/** In the create event of a room (D-24). */
const ROOM_KIND_KEY = 'my.dayflow.room_kind';
const IGNORE_LIST = 'm.ignored_user_list';
/** Rooms and who is in them. No message is asked for. */
const OVERVIEW_FILTER = JSON.stringify({
  presence: { types: [] },
  account_data: { types: [IGNORE_LIST] },
  room: {
    account_data: { types: [] },
    ephemeral: { types: [] },
    timeline: { limit: 1, types: ['m.room.create'] },
    state: { types: ['m.room.create', 'm.room.member'] },
  },
});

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

export interface JoinedRoom {
  readonly roomId: string;
  /** Null when the room does not say, or says something else. */
  readonly kind: RoomKind | null;
  readonly members: readonly { readonly userId: string; readonly membership: string }[];
}
export interface InvitedRoom {
  readonly roomId: string;
  readonly kind: RoomKind | null;
  readonly inviterId: string | null;
}
export interface RoomOverview {
  readonly joined: readonly JoinedRoom[];
  /** Without invitations from people on the ignore list: Synapse leaves those out. */
  readonly invited: readonly InvitedRoom[];
}

/** What the relay can do as one person. */
export interface MatrixSessionActions {
  overview(): Promise<MatrixResult<RoomOverview>>;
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

export interface MatrixClient extends MatrixSessions {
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
// Other people choose what is in an event, so an odd one must not spoil the whole answer. The frame
// around the events is Synapse's own. If that is odd, nothing may be concluded from it.
const roomEvent = z
  .object({
    type: z.string(),
    state_key: z.string().nullable().catch(null).default(null),
    sender: z.string().nullable().catch(null).default(null),
    content: jsonObject.catch({}).default({}),
  })
  .nullable()
  .catch(null);
const roomEvents = z
  .object({ events: z.array(roomEvent) })
  .transform(({ events }) => events.filter((event) => event !== null));
type RoomEvent = z.infer<typeof roomEvents>[number];
const syncAnswer = z.object({
  next_batch: z.string(),
  rooms: z
    .object({
      join: z.record(z.string(), z.object({ state: roomEvents, timeline: roomEvents })).default({}),
      invite: z.record(z.string(), z.object({ invite_state: roomEvents })).default({}),
    })
    .default({ join: {}, invite: {} }),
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

function kindOf(events: readonly RoomEvent[]): RoomKind | null {
  const kind = events.find(({ type }) => type === 'm.room.create')?.content[ROOM_KIND_KEY];
  return kind === 'direct' || kind === 'group' ? kind : null;
}

function readOverview(sync: z.infer<typeof syncAnswer>, userId: string): RoomOverview {
  return {
    joined: Object.entries(sync.rooms.join).map(([roomId, { state, timeline }]) => ({
      roomId,
      // The create event of a small room can be in either list.
      kind: kindOf([...state, ...timeline]),
      members: state.flatMap(({ type, state_key, content }) =>
        type === 'm.room.member' && state_key !== null && typeof content['membership'] === 'string'
          ? [{ userId: state_key, membership: content['membership'] }]
          : [],
      ),
    })),
    invited: Object.entries(sync.rooms.invite).map(([roomId, { invite_state }]) => ({
      roomId,
      kind: kindOf(invite_state),
      inviterId:
        invite_state.find(
          ({ type, state_key, content }) =>
            type === 'm.room.member' && state_key === userId && content['membership'] === 'invite',
        )?.sender ?? null,
    })),
  };
}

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
      timeoutMs = REQUEST_TIMEOUT_MS,
    }: { readonly token?: string; readonly body?: unknown; readonly timeoutMs?: number },
  ): Promise<Response> =>
    fetch(`${config.internalUrl}/_matrix/client/v3/${path}`, {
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
    const res = await send('POST', 'login', {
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

  const logout = (token: string) => confirm('POST', 'logout', { token, body: {} });
  const actionsAs = (userId: string, token: string): MatrixSessionActions => {
    const ignoreList = `user/${encodeURIComponent(userId)}/account_data/${IGNORE_LIST}`;
    return {
      overview: async () => {
        const query = new URLSearchParams({ timeout: '0', filter: OVERVIEW_FILTER });
        const sync = await read(syncAnswer, 'GET', `sync?${query}`, {
          token,
          timeoutMs: SYNC_TIMEOUT_MS,
        });
        return sync.ok ? { ok: true, value: readOverview(sync.value, userId) } : sync;
      },
      // Nothing in the body: a reason would show the others that this was no ordinary leave.
      leave: (roomId) =>
        confirm('POST', `rooms/${encodeURIComponent(roomId)}/leave`, { token, body: {} }),
      ignoredUsers: async () => {
        const list = await read(jsonObject, 'GET', ignoreList, { token });
        const isAbsent = !list.ok && list.status === 404 && list.errcode === 'M_NOT_FOUND';
        return isAbsent ? { ok: true, value: {} } : list;
      },
      setIgnoredUsers: (document) => confirm('PUT', ignoreList, { token, body: document }),
    };
  };

  return {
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
