import { SignJWT } from 'jose';
import { z } from 'zod';
import type { MessengerConfig } from './config.js';
import type { MatrixDevice } from './store.js';

export type MatrixFetch = typeof fetch;

export const MATRIX_JWT_ISSUER = 'dayflow-relay';
export const MATRIX_JWT_AUDIENCE = 'dayflow-synapse';
const JWT_TTL_SECONDS = 60;
const REQUEST_TIMEOUT_MS = 5000;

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

/** Neither method throws. */
export interface MatrixClient {
  startSession(device: MatrixDevice): Promise<MatrixResult<MatrixSession>>;
  /** Ends the device with all its tokens. Succeeds only when Synapse confirmed the logout. */
  endSession(device: MatrixDevice): Promise<MatrixResult<null>>;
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

  const post = (
    endpoint: 'login' | 'logout',
    headers: Readonly<Record<string, string>>,
    body: unknown,
  ): Promise<Response> =>
    fetch(`${config.internalUrl}/_matrix/client/v3/${endpoint}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
      // A redirect would carry the signed token to another address.
      redirect: 'error',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });

  const login = async <T extends z.infer<typeof loginAnswer>>(
    device: MatrixDevice,
    withRefreshToken: boolean,
    schema: z.ZodType<T>,
  ): Promise<MatrixResult<T>> => {
    const res = await post(
      'login',
      {},
      {
        type: 'org.matrix.login.jwt',
        token: await signToken(device.localpart),
        device_id: device.matrixDeviceId,
        refresh_token: withRefreshToken,
      },
    );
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

  return {
    startSession: async (device) => {
      try {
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
      } catch {
        return unavailable(null);
      }
    },
    endSession: async (device) => {
      try {
        const result = await login(device, false, loginAnswer);
        if (!result.ok) return result;
        const res = await post(
          'logout',
          { authorization: `Bearer ${result.value.access_token}` },
          {},
        );
        if (res.status !== 200) return await readFailure(res);
        await readJson(res); // frees the connection
        return { ok: true, value: null };
      } catch {
        return unavailable(null);
      }
    },
  };
}
