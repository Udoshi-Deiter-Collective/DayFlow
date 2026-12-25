import {
  type AuthenticationResponseJSON,
  type AuthenticatorTransportFuture,
  verifyAuthenticationResponse,
} from '@simplewebauthn/server';
import type { FastifyRequest } from 'fastify';
import { newUlid } from '../crypto/ulid.js';
import type { PasskeyRecord, RelayRepository } from '../db/repository.js';
import { notifyOwner } from './owner-notice.js';
import { type AuthContext, hashClientIp } from './sessions.js';

export const WEBAUTHN_CHALLENGE_TTL_SECONDS = 5 * 60; // 5 minutes

export interface StoredWebAuthnChallenge {
  readonly challenge: string;
}

export function getRpConfig(webOrigin: string): {
  readonly rpID: string;
  readonly expectedOrigin: string;
  readonly rpName: string;
} {
  const url = new URL(webOrigin);
  return { rpID: url.hostname, expectedOrigin: url.origin, rpName: 'DayFlow' };
}

/**
 * Omit empty transport lists and 'internal'-only hints so remote machines can still present synced
 * passkeys or hybrid/QR cross-device sign-in.
 */
export function describePasskeys(
  passkeys: readonly PasskeyRecord[],
): { id: string; transports?: AuthenticatorTransportFuture[] }[] {
  return passkeys.map((pk) => {
    const transports = pk.transports.filter(Boolean) as AuthenticatorTransportFuture[];
    const include =
      transports.length > 0 && !(transports.length === 1 && transports[0] === 'internal');
    return { id: pk.credentialId, ...(include ? { transports } : {}) };
  });
}

export type PasskeyCheck =
  | { readonly ok: true; readonly userVerified: boolean }
  | { readonly ok: false; readonly reason: 'counter' | 'invalid' };

/** Verify a passkey answer and move its counter on. A counter that went back is reported. */
export async function checkPasskeyAnswer(
  ctx: AuthContext,
  request: FastifyRequest,
  input: {
    readonly answer: AuthenticationResponseJSON;
    readonly challenge: string;
    readonly passkey: NonNullable<
      Awaited<ReturnType<RelayRepository['lookupPasskeyByCredentialId']>>
    >;
    readonly requireUserVerification: boolean;
  },
): Promise<PasskeyCheck> {
  const { rpID, expectedOrigin } = getRpConfig(ctx.config.webOrigin);
  const { passkey } = input;
  let verification: Awaited<ReturnType<typeof verifyAuthenticationResponse>>;
  try {
    verification = await verifyAuthenticationResponse({
      response: input.answer,
      expectedChallenge: input.challenge,
      expectedOrigin,
      expectedRPID: rpID,
      requireUserVerification: input.requireUserVerification,
      credential: {
        id: passkey.credentialId,
        publicKey: new Uint8Array(passkey.publicKey),
        counter: passkey.counter,
        transports: passkey.transports as AuthenticatorTransportFuture[],
      },
    });
  } catch (err) {
    if (!(err instanceof Error && /counter/i.test(err.message))) {
      return { ok: false, reason: 'invalid' };
    }
    await ctx.repo.appendAuditEvent(passkey.accountId, {
      id: newUlid(),
      deviceId: null,
      eventType: 'passkey.counter_anomaly',
      ipHash: hashClientIp(ctx.config, request.ip),
      metadata: { storedCounter: passkey.counter },
    });
    const account = await ctx.repo.getAccount(passkey.accountId);
    if (account) {
      notifyOwner(ctx, request.log, account, {
        event: 'passkey.counter_anomaly',
        subject: 'Blocked suspicious passkey sign-in (counter anomaly)',
        summary:
          'A passkey sign-in was blocked because the authenticator sign counter did not advance as expected, which can indicate a cloned credential.',
      });
    }
    return { ok: false, reason: 'counter' };
  }
  if (!verification.verified) return { ok: false, reason: 'invalid' };

  const { newCounter, userVerified } = verification.authenticationInfo;
  await ctx.repo.updatePasskeyCounter(passkey.accountId, passkey.credentialId, newCounter);
  return { ok: true, userVerified };
}
