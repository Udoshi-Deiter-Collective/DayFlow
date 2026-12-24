import { decryptSecret, hmacDigest, unwrapDek } from '../crypto/envelope.js';
import { normalizeRecoveryCode, verifyTotpCode } from '../crypto/totp.js';
import type { TotpFactorRecord } from '../db/repository.js';
import type { AuthContext } from './sessions.js';

const TOTP_REPLAY_GUARD_SECONDS = 90;

/** The stored authenticator that a code was checked against, as it is after that check. */
export type CheckedFactor = Pick<TotpFactorRecord, 'encryptedSecret' | 'recoveryHashes'>;

export type TotpVerificationResult =
  | { readonly ok: true; readonly method: 'totp' | 'recovery_code'; readonly factor: CheckedFactor }
  | {
      readonly ok: false;
      readonly reason: 'NOT_ENROLLED' | 'NOT_VERIFIED' | 'REPLAYED' | 'INVALID';
    };

export function hashRecoveryCode(hmacKey: Buffer, accountId: string, rawCode: string): string {
  return hmacDigest(hmacKey, `totp_rec:${accountId}:${normalizeRecoveryCode(rawCode)}`);
}

/**
 * Check a six-digit code and use it up. The guard belongs to one secret, so confirming a new
 * authenticator works in the same 30 seconds in which the old one was used.
 */
export async function useTotpCode(
  ctx: AuthContext,
  accountId: string,
  secretBase32: string,
  rawCode: string,
): Promise<'ok' | 'replayed' | 'invalid'> {
  const matchedStep = verifyTotpCode(secretBase32, rawCode);
  if (matchedStep === null) return 'invalid';
  const secretId = hmacDigest(ctx.config.tokenHmacKey, `totp_guard:${secretBase32}`).slice(0, 16);
  const fresh = await ctx.challenges.setIfNotExists(
    `totp_used:${accountId}:${secretId}:${matchedStep}`,
    '1',
    TOTP_REPLAY_GUARD_SECONDS,
  );
  return fresh ? 'ok' : 'replayed';
}

/** Check a code against the confirmed authenticator. One that is not confirmed never counts. */
export async function verifyAccountTotpOrRecovery(
  ctx: AuthContext,
  accountId: string,
  rawCode: string,
  options: { readonly allowTotp: boolean; readonly allowRecovery: boolean },
): Promise<TotpVerificationResult> {
  const [account, factor] = await Promise.all([
    ctx.repo.getAccount(accountId),
    ctx.repo.getTotpFactor(accountId),
  ]);
  if (!account || !factor) return { ok: false, reason: 'NOT_ENROLLED' };
  if (!factor.verifiedAt) return { ok: false, reason: 'NOT_VERIFIED' };

  if (options.allowTotp && /^\d{6}$/.test(rawCode.replace(/[\s-]/g, ''))) {
    const dek = unwrapDek(ctx.config.masterKey, account.wrappedDek, account.id);
    const secret = decryptSecret(dek, factor.encryptedSecret, account.id, 'totp').toString('utf8');
    const used = await useTotpCode(ctx, account.id, secret, rawCode);
    if (used === 'replayed') return { ok: false, reason: 'REPLAYED' };
    if (used === 'ok') return { ok: true, method: 'totp', factor };
  }

  if (options.allowRecovery) {
    const hash = hashRecoveryCode(ctx.config.tokenHmacKey, account.id, rawCode);
    if (await ctx.repo.consumeRecoveryHash(account.id, hash)) {
      const recoveryHashes = factor.recoveryHashes.filter((stored) => stored !== hash);
      return { ok: true, method: 'recovery_code', factor: { ...factor, recoveryHashes } };
    }
  }

  return { ok: false, reason: 'INVALID' };
}
