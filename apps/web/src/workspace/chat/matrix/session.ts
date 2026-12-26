/**
 * One Matrix session per browser, shared by its tabs. A second sign-in would end the first, so the
 * tabs take turns: whoever holds the lock reads what another may just have stored.
 */

import { RelayApiError, relayClient } from '../../api/relayClient';
import { sessionKey } from '../transport';

export interface MatrixSession {
  readonly homeserverUrl: string;
  readonly userId: string;
  readonly deviceId: string;
  readonly accessToken: string;
  readonly refreshToken: string;
}

export interface SessionDeps {
  readonly fetch: typeof fetch;
  readonly storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
  readonly locked: <T>(name: string, work: () => Promise<T>) => Promise<T>;
  /** The relay's session broker. */
  readonly start: (resumeDeviceId: string | null) => Promise<MatrixSession>;
}

const browserDeps = (): SessionDeps => ({
  fetch: (...args) => fetch(...args),
  storage: localStorage,
  locked: (name, work) =>
    navigator.locks ? (navigator.locks.request(name, work) as ReturnType<typeof work>) : work(),
  start: (resumeDeviceId) =>
    relayClient.post<MatrixSession>(
      '/v1/messenger/session',
      resumeDeviceId ? { resumeDeviceId } : undefined,
    ),
});

export function createSessions(accountId: string, deps: SessionDeps = browserDeps()) {
  const key = sessionKey(accountId);

  const stored = (): MatrixSession | null => {
    try {
      return JSON.parse(deps.storage.getItem(key) ?? 'null') as MatrixSession | null;
    } catch {
      return null;
    }
  };
  const keep = (session: MatrixSession): MatrixSession => {
    deps.storage.setItem(key, JSON.stringify(session));
    return session;
  };

  const signIn = async (old: MatrixSession | null): Promise<MatrixSession> => {
    try {
      return keep(await deps.start(old?.deviceId ?? null));
    } catch (error) {
      // The device of before has ended: a new one.
      if (!old || !(error instanceof RelayApiError) || error.status !== 409) throw error;
      return keep(await deps.start(null));
    }
  };

  const works = async (session: MatrixSession): Promise<boolean> => {
    const res = await deps.fetch(`${session.homeserverUrl}/_matrix/client/v3/account/whoami`, {
      headers: { authorization: `Bearer ${session.accessToken}` },
    });
    if (res.ok) return true;
    if (res.status === 401) return false;
    throw new Error(`Matrix answered ${res.status}`);
  };

  const refreshed = async (session: MatrixSession): Promise<MatrixSession | null> => {
    const res = await deps.fetch(`${session.homeserverUrl}/_matrix/client/v3/refresh`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ refresh_token: session.refreshToken }),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { access_token: string; refresh_token?: string };
    return keep({
      ...session,
      accessToken: body.access_token,
      refreshToken: body.refresh_token ?? session.refreshToken,
    });
  };

  return {
    /** A session that the homeserver accepts now. */
    open: (): Promise<MatrixSession> =>
      deps.locked(key, async () => {
        const old = stored();
        if (old && (await works(old))) return old;
        return (old && (await refreshed(old))) || signIn(old);
      }),

    /** New tokens for the session whose refresh token is `refreshToken`. */
    renew: (refreshToken: string): Promise<MatrixSession> =>
      deps.locked(key, async () => {
        const old = stored();
        // Another tab has done it.
        if (old && old.refreshToken !== refreshToken) return old;
        const next = old && (await refreshed(old));
        if (!next) {
          deps.storage.removeItem(key);
          throw new Error('The Matrix session has ended');
        }
        return next;
      }),
  };
}

/**
 * For the SDK, which renews only sessions of another kind: every request carries the token of now,
 * and one that is refused for being old is sent again with a new one.
 */
export function authorizedFetch(
  sessions: Pick<ReturnType<typeof createSessions>, 'open' | 'renew'>,
  first: MatrixSession,
  send: typeof fetch = (...args) => fetch(...args),
): typeof fetch {
  let session = first;
  let renewing: Promise<MatrixSession> | null = null;

  const renewed = (): Promise<MatrixSession> => {
    // Another tab's tokens, new ones, or a new session, in that order.
    renewing ??= sessions
      .renew(session.refreshToken)
      .catch(() => sessions.open())
      .then((next) => {
        session = next;
        return next;
      })
      .finally(() => {
        renewing = null;
      });
    return renewing;
  };
  const as = (token: string, init: RequestInit | undefined): RequestInit => {
    const headers = new Headers(init?.headers);
    headers.set('authorization', `Bearer ${token}`);
    return { ...init, headers };
  };

  return async (input, init) => {
    const res = await send(input, as(session.accessToken, init));
    if (res.status !== 401) return res;
    return send(input, as((await renewed()).accessToken, init));
  };
}
