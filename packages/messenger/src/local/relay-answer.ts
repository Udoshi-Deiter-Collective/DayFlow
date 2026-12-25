import type { RelaySession, SessionResult } from '../contract.js';

/**
 * What each 401 of the relay means for local data (D-33). Only `DEVICE_REVOKED` is certain. The
 * others can also follow a lost answer, a sign-out in another tab, or a deletion that is cancelled
 * later. `ask_refresh`: only the access token is over; the refresh decides.
 */
export const SIGN_IN_ENDS: Readonly<Record<string, 'ended' | 'signed_out' | 'ask_refresh'>> = {
  DEVICE_REVOKED: 'ended',
  SESSION_REUSE_DETECTED: 'signed_out',
  SESSION_EXPIRED: 'signed_out',
  INVALID_REFRESH_TOKEN: 'signed_out',
  MISSING_REFRESH_TOKEN: 'signed_out',
  MESSENGER_SESSION_ENDED: 'signed_out',
  INVALID_TOKEN: 'ask_refresh',
  UNAUTHORIZED: 'ask_refresh',
};

/** Whether this code of a 401 is a certain end of the sign-in. */
export const isCertainEnd = (code: string): boolean =>
  Object.hasOwn(SIGN_IN_ENDS, code) && SIGN_IN_ENDS[code] === 'ended';

const field = (value: unknown, name: string): unknown =>
  typeof value === 'object' && value !== null
    ? (value as Readonly<Record<string, unknown>>)[name]
    : undefined;

const SESSION_FIELDS = [
  'homeserverUrl',
  'userId',
  'deviceId',
  'accessToken',
  'refreshToken',
  'expiresAt',
] as const satisfies readonly (keyof RelaySession)[];

function readSession(body: unknown): RelaySession | null {
  const [homeserverUrl, userId, deviceId, accessToken, refreshToken, expiresAt] =
    SESSION_FIELDS.map((name) => {
      const value = field(body, name);
      return typeof value === 'string' ? value : '';
    });
  if (!homeserverUrl || !userId || !deviceId || !accessToken || !refreshToken || !expiresAt) {
    return null;
  }
  if (Number.isNaN(Date.parse(expiresAt))) return null;
  return { homeserverUrl, userId, deviceId, accessToken, refreshToken, expiresAt };
}

/**
 * Reads an answer to `POST /v1/messenger/session`. Whoever calls this has refreshed the DayFlow
 * sign-in once after `INVALID_TOKEN` or `UNAUTHORIZED`; if one of them still comes, nothing is
 * decided. A network failure has no answer to read: that is `unreachable` too.
 */
export function readSessionAnswer(status: number, body: unknown): SessionResult {
  const error = field(body, 'error');
  const code = field(error, 'code');
  const seconds = field(error, 'retryAfterSeconds');
  const unreachable: SessionResult = {
    kind: 'unreachable',
    retryAfterMs: typeof seconds === 'number' && seconds >= 0 ? seconds * 1000 : null,
  };
  switch (status) {
    case 200: {
      const session = readSession(body);
      return session === null ? unreachable : { kind: 'session', session };
    }
    case 401: {
      if (typeof code !== 'string') return { kind: 'signed_out' };
      if (isCertainEnd(code)) return { kind: 'ended' };
      const undecided = Object.hasOwn(SIGN_IN_ENDS, code) && SIGN_IN_ENDS[code] === 'ask_refresh';
      return undecided ? unreachable : { kind: 'signed_out' };
    }
    case 403:
      return { kind: 'refused' };
    case 409:
      if (code === 'MESSENGER_DEVICE_MISMATCH') return { kind: 'mismatch' };
      if (code === 'MESSENGER_SESSION_REPLACED') return { kind: 'replaced' };
      return unreachable;
    default:
      return unreachable;
  }
}
