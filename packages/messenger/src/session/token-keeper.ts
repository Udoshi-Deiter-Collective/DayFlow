import type { RelayPort, RelaySession } from '../contract.js';
import { askRelay } from './ask-relay.js';

/** Why the session cannot go on. An outage is never one of these. */
export type SessionEnd = 'ended' | 'signed_out' | 'mismatch' | 'refused';

export interface TokenKeeper {
  /** Null once the session is over or the keeper is stopped. */
  accessToken(): string | null;
  /**
   * A token that works in place of `used`, or null if there is none now. Many callers at once cause
   * one renewal.
   */
  renewAfter(used: string): Promise<string | null>;
  /** Forgets the tokens. */
  stop(): void;
}

export interface TokenKeeperOptions {
  readonly session: RelaySession;
  readonly relay: RelayPort;
  readonly now: () => number;
  readonly onToken: (accessToken: string) => void;
  /** Called at most once; the keeper has stopped by then. */
  readonly onEnd: (end: SessionEnd) => void;
}

interface Tokens {
  readonly access: string;
  readonly refresh: string;
}
interface Renewed extends Tokens {
  readonly lifetimeMs: number;
}

const REFRESH_PATH = '/_matrix/client/v3/refresh';
const REQUEST_TIMEOUT_MS = 20_000;
/** Bounds for the next renewal, in case this browser's clock is wrong. */
const MIN_WAIT_MS = 30_000;
const MAX_WAIT_MS = 10 * 60_000;
const FIRST_RETRY_MS = 5_000;
const MAX_RETRY_MS = 60_000;

/** `refused`: the server does not accept the refresh token. `later`: anything that may pass. */
async function refresh(
  homeserverUrl: string,
  tokens: Tokens,
): Promise<Renewed | 'refused' | 'later'> {
  let response: Response;
  let body: unknown;
  try {
    response = await globalThis.fetch(new URL(REFRESH_PATH, homeserverUrl), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh_token: tokens.refresh }),
      credentials: 'omit',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    body = await response.json().catch(() => null);
  } catch {
    return 'later';
  }
  if (response.ok) {
    const { access_token, refresh_token, expires_in_ms } = (body ?? {}) as Readonly<
      Record<string, unknown>
    >;
    if (typeof access_token !== 'string' || access_token === '') return 'later';
    return {
      access: access_token,
      refresh: typeof refresh_token === 'string' ? refresh_token : tokens.refresh,
      lifetimeMs: typeof expires_in_ms === 'number' ? expires_in_ms : MAX_WAIT_MS,
    };
  }
  const mayPass = response.status >= 500 || response.status === 429 || response.status === 408;
  return mayPass ? 'later' : 'refused';
}

/** Keeps the Matrix tokens, in memory only, and renews them before they end (D-06). */
export function createTokenKeeper(options: TokenKeeperOptions): TokenKeeper {
  const { session, relay, now, onToken, onEnd } = options;
  const { homeserverUrl, userId, deviceId } = session;
  const remaining = (expiresAt: string): number => Date.parse(expiresAt) - now();

  let tokens: Tokens | null = { access: session.accessToken, refresh: session.refreshToken };
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running: Promise<void> | null = null;
  let failures = 0;
  let notBefore = 0;

  const schedule = (delayMs: number): void => {
    clearTimeout(timer);
    timer = setTimeout(() => void renew(), delayMs);
  };
  const scheduleRenewal = (lifetimeMs: number): void =>
    schedule(Math.min(MAX_WAIT_MS, Math.max(MIN_WAIT_MS, (lifetimeMs * 2) / 3)));

  const stop = (): void => {
    clearTimeout(timer);
    tokens = null;
  };
  const end = (kind: SessionEnd): void => {
    stop();
    onEnd(kind);
  };
  const accept = ({ access, refresh: next, lifetimeMs }: Renewed): void => {
    tokens = { access, refresh: next };
    failures = 0;
    notBefore = 0;
    scheduleRenewal(lifetimeMs);
    onToken(access);
  };
  const tryLater = (askedMs: number | null): void => {
    const delayMs = Math.max(askedMs ?? 0, Math.min(MAX_RETRY_MS, FIRST_RETRY_MS * 2 ** failures));
    failures += 1;
    notBefore = now() + delayMs;
    schedule(delayMs);
  };

  const attempt = async (before: Tokens): Promise<void> => {
    const renewed = await refresh(homeserverUrl, before);
    if (tokens === null) return;
    if (renewed === 'later') return tryLater(null);
    if (renewed !== 'refused') return accept(renewed);

    const answer = await askRelay(relay, deviceId);
    if (tokens === null) return;
    if (answer.kind === 'unreachable') return tryLater(answer.retryAfterMs);
    if (answer.kind !== 'session') return end(answer.kind);
    const next = answer.session;
    // The running client is bound to this device and address.
    if (
      next.deviceId !== deviceId ||
      next.userId !== userId ||
      next.homeserverUrl !== homeserverUrl
    ) {
      return end('mismatch');
    }
    accept({
      access: next.accessToken,
      refresh: next.refreshToken,
      lifetimeMs: remaining(next.expiresAt),
    });
  };

  const renew = (): Promise<void> => {
    if (tokens === null) return Promise.resolve();
    running ??= attempt(tokens).finally(() => {
      running = null;
    });
    return running;
  };

  scheduleRenewal(remaining(session.expiresAt));
  return {
    accessToken: () => tokens?.access ?? null,
    renewAfter: async (used) => {
      if (tokens?.access === used) {
        if (running === null && now() < notBefore) return null;
        await renew();
      }
      const access = tokens?.access ?? null;
      return access === used ? null : access;
    },
    stop,
  };
}
