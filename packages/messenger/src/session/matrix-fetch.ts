import { MessengerError } from '../errors.js';
import type { IdentityGate } from './identity-gate.js';
import type { TokenKeeper } from './token-keeper.js';

/**
 * The paths that our proxy lets through, copied from `deploy/apache/matrix.dayflow.my.conf.example`.
 * A test compares the two.
 */
export const ALLOWED_PATHS: readonly RegExp[] = [
  /^\/_matrix\/client\/versions$/,
  /^\/_matrix\/client\/v3\/(sync|capabilities|refresh|logout|account\/whoami|joined_rooms|createRoom|delete_devices|notifications)$/,
  /^\/_matrix\/client\/v3\/(rooms|join|user|profile|keys|room_keys|sendToDevice|devices|pushrules)(\/|$)/,
  /^\/_matrix\/client\/v1\/media\/(config$|(download|thumbnail)\/)/,
  /^\/_matrix\/client\/v1\/rooms\//,
  /^\/_matrix\/media\/(v3\/upload(\/[^/]+\/[^/]+)?|v1\/create)$/,
  /^\/_matrix\/client\/v3\/pushers\/set$/,
];
export const REFUSED_PATHS: readonly RegExp[] = [
  /^\/_matrix\/client\/[^/]+\/(rooms|users)(\/.*)?\/report(\/|%2[Ff]|$)/,
];

/**
 * The SDK asks for these at every start or reset. The proxy refuses them, and a refusal looks like a
 * network failure in a browser. Only `M_UNRECOGNIZED` tells the SDK that there is no such thing (D-24).
 */
const NOT_OFFERED =
  /^\/_matrix\/client\/[^/]+(\/[^/]+)?\/(rtc\/transports|dehydrated_device)(\/|$)/;

/** Room events leave encrypted or not at all, whatever the SDK thinks of the room (D-19). */
const READABLE_EVENT = /^\/_matrix\/client\/[^/]+\/rooms\/[^/]+\/send\/(?!m\.room\.encrypted\/)/;

/** The one request that can replace who a person is. */
const IDENTITY_UPLOAD = /^\/_matrix\/client\/[^/]+\/keys\/device_signing\/upload$/;

/** As Apache compares: decoded, but an encoded slash stays encoded. */
function isAllowed(pathname: string): boolean {
  let path: string;
  try {
    path = decodeURIComponent(pathname.replace(/%2f/gi, '%252F'));
  } catch {
    return false;
  }
  if (READABLE_EVENT.test(path)) return false;
  return ALLOWED_PATHS.some((p) => p.test(path)) && !REFUSED_PATHS.some((p) => p.test(path));
}

async function isUnknownToken(response: Response): Promise<boolean> {
  if (response.status !== 401) return false;
  const body: unknown = await response
    .clone()
    .json()
    .catch(() => null);
  return (
    typeof body === 'object' &&
    body !== null &&
    'errcode' in body &&
    body.errcode === 'M_UNKNOWN_TOKEN'
  );
}

/**
 * The SDK's only way to the network: adds the token of the moment and renews it once if the server
 * does not know it any more.
 *
 * If that does not help, it fails like a lost connection. The SDK would take an unknown token for a
 * sign-out and stop syncing for good, although the token keeper may succeed a minute later.
 *
 * For Phase 4: `uploadContent` uses `XMLHttpRequest` and never comes here. It takes the token from
 * `setAccessToken`, so an upload that outlasts the token fails and must be repeated by its caller.
 *
 * An upload of a public identity leaves only through the gate: outside a first setup or a start
 * again it is refused here, whatever the SDK intends (T-03-39).
 */
export function createMatrixFetch(
  homeserverUrl: string,
  tokens: Pick<TokenKeeper, 'accessToken' | 'renewAfter'>,
  stopped: AbortSignal,
  gate: Pick<IdentityGate, 'check' | 'answered'>,
): typeof globalThis.fetch {
  const { origin } = new URL(homeserverUrl);
  const send = sender(origin, tokens, stopped);

  return async (input, init) => {
    const { pathname } = new URL(input instanceof Request ? input.url : input);
    if (!IDENTITY_UPLOAD.test(pathname)) return send(input, init);
    await gate.check(init?.body);
    const response = await send(input, init);
    gate.answered(response.ok);
    return response;
  };
}

function sender(
  origin: string,
  tokens: Pick<TokenKeeper, 'accessToken' | 'renewAfter'>,
  stopped: AbortSignal,
): typeof globalThis.fetch {
  return async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    // Another origin must never see the token.
    if (url.origin !== origin) throw new MessengerError('path_not_allowed');
    if (NOT_OFFERED.test(url.pathname)) {
      return Response.json({ errcode: 'M_UNRECOGNIZED', error: 'Not offered' }, { status: 404 });
    }
    if (!isAllowed(url.pathname)) throw new MessengerError('path_not_allowed');

    // After the end the SDK has no token, and would send what is still queued without one.
    if (stopped.aborted) throw new MessengerError('no_valid_token');

    const headers = new Headers(init?.headers);
    if (!headers.has('Authorization')) return globalThis.fetch(url, init);

    const send = (token: string): Promise<Response> => {
      const withToken = new Headers(headers);
      withToken.set('Authorization', `Bearer ${token}`);
      return globalThis.fetch(url, { ...init, headers: withToken });
    };
    const first = tokens.accessToken();
    if (first === null) throw new MessengerError('no_valid_token');
    const response = await send(first);
    if (!(await isUnknownToken(response))) return response;

    const second = await tokens.renewAfter(first);
    if (second === null) throw new MessengerError('no_valid_token');
    const repeated = await send(second);
    if (await isUnknownToken(repeated)) throw new MessengerError('no_valid_token');
    return repeated;
  };
}
