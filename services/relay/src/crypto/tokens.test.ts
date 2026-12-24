import { generateKeyPairSync } from 'node:crypto';
import { decodeJwt, SignJWT } from 'jose';
import { describe, expect, it } from 'vitest';
import {
  ACCESS_TOKEN_TTL_SECONDS,
  JWT_AUDIENCE,
  JWT_ISSUER,
  signAccessToken,
  verifyAccessToken,
} from './tokens.js';

const { privateKey } = generateKeyPairSync('ed25519');
const claims = {
  accountId: 'acct_1',
  deviceId: 'dev_1',
  familyId: 'fam_1',
  approvalStatus: 'approved',
} as const;

describe('access token', () => {
  it('carries the account, device, approval and refresh family, and nothing else', async () => {
    const { token, jti } = await signAccessToken(privateKey, claims);
    const payload = decodeJwt(token);
    expect(payload).toEqual({
      iss: JWT_ISSUER,
      aud: JWT_AUDIENCE,
      sub: 'acct_1',
      did: 'dev_1',
      fid: 'fam_1',
      apv: 'approved',
      jti,
      iat: expect.any(Number),
      exp: (payload.iat ?? 0) + ACCESS_TOKEN_TTL_SECONDS,
    });
    expect(await verifyAccessToken(privateKey, token)).toEqual({ ...claims, jti });
  });

  it.each([
    ['without', {}],
    ['with an unusable', { fid: 7 }],
    ['with an empty', { fid: '' }],
  ])('stays valid %s family claim, but then names no family', async (_name, extra) => {
    const token = await new SignJWT({ did: 'dev_1', apv: 'approved', ...extra })
      .setProtectedHeader({ alg: 'EdDSA' })
      .setIssuer(JWT_ISSUER)
      .setAudience(JWT_AUDIENCE)
      .setSubject('acct_1')
      .setJti('jti_1')
      .setExpirationTime('5m')
      .sign(privateKey);
    expect(await verifyAccessToken(privateKey, token)).toEqual({
      ...claims,
      familyId: null,
      jti: 'jti_1',
    });
  });
});
