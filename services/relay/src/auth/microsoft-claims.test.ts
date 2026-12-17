import { describe, expect, it } from 'vitest';
import { checkMicrosoftIdTokenClaims, MICROSOFT_CONSUMER_TENANT_ID } from './oauth.js';

const WORK_TID = '72f988bf-86f1-41af-91ab-2d7cd011db47';
const iss = (tid: string) => `https://login.microsoftonline.com/${tid}/v2.0`;

describe('checkMicrosoftIdTokenClaims', () => {
  it('treats personal-account emails as verified', () => {
    const out = checkMicrosoftIdTokenClaims(
      { tid: MICROSOFT_CONSUMER_TENANT_ID, iss: iss(MICROSOFT_CONSUMER_TENANT_ID) },
      'common',
    );
    expect(out).toEqual({ tenantId: MICROSOFT_CONSUMER_TENANT_ID, emailVerified: true });
  });

  it('does not trust a work-account email without the xms_edov claim (nOAuth)', () => {
    expect(checkMicrosoftIdTokenClaims({ tid: WORK_TID, iss: iss(WORK_TID) }, 'common')).toEqual({
      tenantId: WORK_TID,
      emailVerified: false,
    });
    expect(
      checkMicrosoftIdTokenClaims({ tid: WORK_TID, iss: iss(WORK_TID), xms_edov: true }, 'common')
        .emailVerified,
    ).toBe(true);
  });

  it('rejects an issuer that does not match the token tenant', () => {
    expect(() =>
      checkMicrosoftIdTokenClaims(
        { tid: WORK_TID, iss: iss(MICROSOFT_CONSUMER_TENANT_ID) },
        'common',
      ),
    ).toThrow(/issuer/);
    expect(() => checkMicrosoftIdTokenClaims({ iss: iss(WORK_TID) }, 'common')).toThrow(
      /tenant id/,
    );
  });

  it('enforces the configured tenant restriction', () => {
    const work = { tid: WORK_TID, iss: iss(WORK_TID) };
    const msa = { tid: MICROSOFT_CONSUMER_TENANT_ID, iss: iss(MICROSOFT_CONSUMER_TENANT_ID) };
    expect(() => checkMicrosoftIdTokenClaims(work, 'consumers')).toThrow(/personal/);
    expect(() => checkMicrosoftIdTokenClaims(msa, 'organizations')).toThrow(/work or school/);
    expect(() => checkMicrosoftIdTokenClaims(work, '00000000-0000-0000-0000-000000000001')).toThrow(
      /does not accept/,
    );
    expect(checkMicrosoftIdTokenClaims(work, WORK_TID.toUpperCase()).tenantId).toBe(WORK_TID);
  });
});
