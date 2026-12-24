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
}

export const FAKE_RETRY_AFTER_MS = 2500;

const loginBody = z.strictObject({
  type: z.literal('org.matrix.login.jwt'),
  token: z.string(),
  device_id: z.string(),
  refresh_token: z.boolean(),
});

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
  now = Date.now,
}: {
  readonly serverName: string;
  readonly publicKey: KeyObject;
  readonly now?: () => number;
}): FakeMatrix {
  const requests: FakeMatrixRequest[] = [];
  /** Token to the device it belongs to. */
  const tokens = new Map<string, string>();
  let mode: FakeMatrixMode = 'up';
  let hook: (() => Promise<void>) | null = null;
  let issued = 0;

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
      return json(404, { errcode: 'M_UNRECOGNIZED' });
    },
    setMode: (next) => {
      mode = next;
    },
    isLive: (token) => tokens.has(token),
    beforeNextLogin: (next) => {
      hook = next;
    },
  };
}
