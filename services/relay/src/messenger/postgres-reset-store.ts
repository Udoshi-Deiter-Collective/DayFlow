import type { Pool } from 'pg';
import { z } from 'zod';
import { withAccountTx } from '../db/pool.js';
import type { FactorFacts } from './factors.js';
import type { ResetPermission, ResetStore } from './reset-store.js';

/** `methodFor` decides on this, so a changed or partial answer must fail here. */
const factsSchema = z.strictObject({
  now: z.number().int(),
  sessionStartedAt: z.number().int(),
  passkeys: z.array(z.strictObject({ id: z.string(), createdAt: z.number().int() })),
  totpVerifiedAt: z.number().int().nullable(),
  emailSince: z.number().int().nullable(),
  lostFactors: z.array(
    z.strictObject({ method: z.enum(['passkey', 'totp']), at: z.number().int() }),
  ),
});

/**
 * Each method is one call of one function in 010_messenger_identity_reset.sql, in one transaction.
 * The relay role has no access to the table. The caller goes into the transaction setting, and the
 * functions take it only from there.
 */
export function createPostgresResetStore(pool: Pool): ResetStore {
  const callAs = async <T>(
    accountId: string,
    sql: string,
    values: readonly unknown[],
  ): Promise<T | null> =>
    withAccountTx(
      pool,
      accountId,
      async (client) =>
        (await client.query<{ result: T | null }>(sql, [...values])).rows[0]?.result ?? null,
    );
  const permission = (permissionId: string, expiresAt: Date | null): ResetPermission | null =>
    expiresAt === null ? null : { permissionId, expiresAt: expiresAt.toISOString() };

  return {
    readFacts: async (accountId, familyId): Promise<FactorFacts | null> => {
      const facts = await callAs<unknown>(
        accountId,
        'SELECT messenger_factor_facts($1) AS result',
        [familyId],
      );
      return facts === null ? null : factsSchema.parse(facts);
    },
    grantPermission: async (accountId, { id, deviceId, method }) =>
      permission(
        id,
        await callAs<Date>(
          accountId,
          'SELECT messenger_grant_reset_permission($1, $2, $3) AS result',
          [id, deviceId, method],
        ),
      ),
    tiePermission: async (accountId, { permissionId, deviceId, masterKey }) =>
      permission(
        permissionId,
        await callAs<Date>(
          accountId,
          'SELECT messenger_tie_reset_permission($1, $2, $3) AS result',
          [permissionId, deviceId, masterKey],
        ),
      ),
    voidPermission: async (accountId, permissionId) =>
      (await callAs<boolean>(accountId, 'SELECT messenger_void_reset_permission($1) AS result', [
        permissionId,
      ])) === true,
  };
}
