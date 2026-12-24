import { createPublicKey, type KeyObject, randomBytes, randomInt } from 'node:crypto';
import { jwtVerify, SignJWT } from 'jose';
import { newUlid } from './ulid.js';

export const ACCESS_TOKEN_TTL_SECONDS = 15 * 60; // 15 minutes (PRD §17.2)
export const REFRESH_TOKEN_TTL_SECONDS = 30 * 24 * 60 * 60; // 30 days
export const JWT_ISSUER = 'dayflow-relay';
export const JWT_AUDIENCE = 'dayflow-client';

export type DeviceApprovalStatus = 'approved' | 'pending' | 'revoked';

export interface AccessTokenClaims {
  readonly accountId: string;
  readonly deviceId: string;
  /**
   * The refresh family of the sign-in this token belongs to. Null in tokens from before the claim
   * existed; the next refresh replaces them.
   */
  readonly familyId: string | null;
  readonly approvalStatus: DeviceApprovalStatus;
  readonly jti: string;
}

export async function signAccessToken(
  privateKey: KeyObject,
  claims: Omit<AccessTokenClaims, 'jti' | 'familyId'> & { readonly familyId: string },
): Promise<{ readonly token: string; readonly jti: string; readonly expiresInSeconds: number }> {
  const jti = newUlid();
  const token = await new SignJWT({
    did: claims.deviceId,
    fid: claims.familyId,
    apv: claims.approvalStatus,
  })
    .setProtectedHeader({ alg: 'EdDSA' })
    .setIssuer(JWT_ISSUER)
    .setAudience(JWT_AUDIENCE)
    .setSubject(claims.accountId)
    .setJti(jti)
    .setIssuedAt()
    .setExpirationTime(`${ACCESS_TOKEN_TTL_SECONDS}s`)
    .sign(privateKey);

  return { token, jti, expiresInSeconds: ACCESS_TOKEN_TTL_SECONDS };
}

export async function verifyAccessToken(
  privateKey: KeyObject,
  token: string,
): Promise<AccessTokenClaims | null> {
  try {
    const publicKey = createPublicKey(privateKey);
    const { payload } = await jwtVerify(token, publicKey, {
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
      algorithms: ['EdDSA'],
    });
    const accountId = payload.sub;
    const deviceId = payload['did'];
    const familyId = payload['fid'];
    const approvalStatus = payload['apv'];
    const jti = payload.jti;
    if (
      typeof accountId !== 'string' ||
      typeof deviceId !== 'string' ||
      typeof jti !== 'string' ||
      (approvalStatus !== 'approved' &&
        approvalStatus !== 'pending' &&
        approvalStatus !== 'revoked')
    ) {
      return null;
    }
    return {
      accountId,
      deviceId,
      familyId: typeof familyId === 'string' && familyId !== '' ? familyId : null,
      approvalStatus,
      jti,
    };
  } catch {
    return null;
  }
}

export function generateOpaqueToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}

export function generateOtp6(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, '0');
}

export function formatCode6(code: string): string {
  const clean = code.replace(/\D/g, '').slice(0, 6);
  return clean.length === 6 ? `${clean.slice(0, 3)}-${clean.slice(3)}` : clean;
}

export function normalizeCode6(raw: string): string {
  return raw.replace(/[\s-]/g, '').trim();
}
