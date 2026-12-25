import type { FastifyReply } from 'fastify';
import type { ChallengeStore } from '../redis/stores.js';
import type { AuthContext, AuthenticatedPrincipal } from './sessions.js';

/**
 * Limits for the identity check. Each device has its own, so a thief on one device cannot use up what
 * the owner needs on another. They count per device and not per sign-in, because signing out and in
 * again on an approved device gives a new session at once. The higher limit for the whole account
 * stops someone who has several devices.
 *
 * A guess at an authenticator code is right 3 times in 1,000,000, because three codes are valid at a
 * time. That makes 0.006 % a day for one device and 0.03 % a day for an account.
 */

interface Window {
  readonly max: number;
  readonly seconds: number;
}
interface Limit {
  readonly name: string;
  readonly device: readonly Window[];
  readonly account?: Window;
}

const QUARTER = 15 * 60;
const HOUR = 60 * 60;
const DAY = 24 * HOUR;

export const STEP_UP_LIMITS = {
  /** Everything that can be guessed shares this: authenticator, recovery and email codes. */
  code: {
    name: 'step_up_code',
    device: [
      { max: 10, seconds: QUARTER },
      { max: 20, seconds: DAY },
    ],
    account: { max: 100, seconds: DAY },
  },
  open: {
    name: 'step_up_open',
    device: [{ max: 40, seconds: QUARTER }],
    account: { max: 200, seconds: QUARTER },
  },
  passkey: {
    name: 'step_up_passkey',
    device: [{ max: 20, seconds: QUARTER }],
    account: { max: 100, seconds: QUARTER },
  },
  email: {
    name: 'step_up_email',
    device: [{ max: 5, seconds: HOUR }],
    account: { max: 15, seconds: HOUR },
  },
  /** Confirming a new authenticator. Its secret is already on the screen of this device. */
  confirm: { name: 'totp_confirm', device: [{ max: 10, seconds: QUARTER }] },
} as const satisfies Readonly<Record<string, Limit>>;

type Who = Pick<AuthenticatedPrincipal, 'accountId' | 'deviceId'>;

const deviceKey = (limit: Limit, who: Who, window: Window): string =>
  `rl:${limit.name}:${who.accountId}:${who.deviceId}:${window.seconds}`;
const accountKey = (limit: Limit, accountId: string, window: Window): string =>
  `rl:${limit.name}:${accountId}:${window.seconds}`;

const allKeys = (limit: Limit, who: Who): readonly (readonly [string, Window])[] => [
  ...limit.device.map((window) => [deviceKey(limit, who, window), window] as const),
  ...(limit.account
    ? [[accountKey(limit, who.accountId, limit.account), limit.account] as const]
    : []),
];

/**
 * Count first, compare after, so requests that arrive together cannot all slip under a limit. What a
 * device may no longer do is not counted against the account.
 */
export async function withinLimit(
  ctx: AuthContext,
  reply: FastifyReply,
  who: Who,
  limit: Limit,
): Promise<boolean> {
  for (const [key, window] of allKeys(limit, who)) {
    if ((await ctx.challenges.incrementWithTtl(key, window.seconds)) > window.max) {
      reply.code(429).send({
        error: {
          code: 'RATE_LIMITED',
          message: 'Too many attempts. Please wait before trying again.',
          retryAfterSeconds: window.seconds,
        },
      });
      return false;
    }
  }
  return true;
}

/** A code that was right is not a guess. */
export async function takeBackAttempt(ctx: AuthContext, who: Who, limit: Limit): Promise<void> {
  await Promise.all(allKeys(limit, who).map(([key]) => ctx.challenges.decrement(key)));
}

/** Forget what a revoked device has used up. */
export async function clearAttempts(
  challenges: ChallengeStore,
  accountId: string,
  deviceId: string,
): Promise<void> {
  const keys = Object.values(STEP_UP_LIMITS).flatMap((limit: Limit) =>
    limit.device.map((window) => deviceKey(limit, { accountId, deviceId }, window)),
  );
  await Promise.all(keys.map((key) => challenges.delete(key)));
}

/**
 * Give the whole account its attempts back. Only for an administrator: any session can revoke
 * devices, so doing this there would let a thief guess without an end.
 */
export async function clearAccountAttempts(
  challenges: ChallengeStore,
  accountId: string,
): Promise<void> {
  const keys = Object.values(STEP_UP_LIMITS).flatMap((limit: Limit) =>
    limit.account ? [accountKey(limit, accountId, limit.account)] : [],
  );
  await Promise.all(keys.map((key) => challenges.delete(key)));
}
