import type { Pool } from 'pg';
import { z } from 'zod';
import { newUlid } from '../crypto/ulid.js';
import { withAccountTx } from '../db/pool.js';
import type { FactorFacts } from './factors.js';
import type {
  MessagingDevice,
  NoticeKind,
  ResetPermission,
  ResetStore,
  WaitBegun,
  WaitCreated,
  WaitOverview,
} from './reset-store.js';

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

const markSchema = z.strictObject({
  markId: z.string(),
  at: z.number().int(),
  deviceId: z.string().nullable(),
  byThisDevice: z.boolean(),
  approvedBefore: z.boolean(),
  answer: z.enum(['me', 'not_me']).nullable(),
});

const WAIT_ENDS = [
  'stopped',
  'factor_changed',
  'account',
  'stronger_used',
  'expired',
  'continued',
] as const;
const waitSchema = z.strictObject({
  id: z.string(),
  state: z.enum(['waiting', 'ready', 'over']),
  method: z.enum(['totp', 'email']),
  lost: z.array(z.enum(['passkey', 'totp'])),
  step: z.strictObject({ at: z.number().int(), of: z.number().int() }),
  startedAt: z.number().int(),
  endsAt: z.number().int(),
  usableUntil: z.number().int(),
  earliestAt: z.number().int(),
  startedHere: z.boolean(),
  used: z.boolean(),
  reason: z.enum(WAIT_ENDS).nullable(),
});
/** The routes decide on this, so a changed or partial answer must fail here. */
const overviewSchema = z.strictObject({
  now: z.number().int(),
  starts: z.array(z.strictObject({ at: z.number().int(), weight: z.number().int() })),
  wait: z.union([waitSchema, z.strictObject({ state: z.literal('starting') })]).nullable(),
  firstSetupRefused: z.boolean(),
});
const stoppedSchema = z.strictObject({ stopped: z.boolean(), used: z.boolean() });

interface DeviceRecord {
  readonly device_id: string;
  readonly label: string;
  readonly matrix_device_id: string;
  readonly last_seen_at: Date;
  readonly approved_at: Date | null;
}

interface NoticeRecord {
  readonly id: string;
  readonly email: string;
  readonly kind: NoticeKind;
  readonly happened_at_ms: string;
  readonly attempts: number;
}

/**
 * Each method is one call of one function in 010_messenger_identity_reset.sql or
 * 011_messenger_restart_marks.sql, in one transaction. The relay role has no access to the tables.
 * For a person the caller goes into the transaction setting, and the functions take it only from
 * there. What Synapse asks names the person by their Matrix name, and runs for no account.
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
  const call = async <T>(sql: string, values: readonly unknown[]): Promise<T | null> =>
    (await pool.query<{ result: T | null }>(sql, [...values])).rows[0]?.result ?? null;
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
    grantPermission: async (accountId, { id, deviceId, method, way = { way: 'now' } }) =>
      permission(
        id,
        await callAs<Date>(
          accountId,
          'SELECT messenger_grant_reset_permission($1, $2, $3, $4, $5) AS result',
          [id, deviceId, method, way.way, way.way === 'after_wait' ? way.waitId : null],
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

    usePermission: async ({ localpart, masterKey, recoverySetup = 'unknown' }) =>
      (await call<boolean>('SELECT messenger_use_reset_permission($1, $2, $3, $4) AS result', [
        localpart,
        masterKey,
        newUlid(),
        recoverySetup,
      ])) === true,
    reportOutcome: async ({ localpart, masterKey, outcome }) =>
      (await call<boolean>('SELECT messenger_report_reset_outcome($1, $2, $3, $4) AS result', [
        localpart,
        masterKey,
        outcome,
        newUlid(),
      ])) === true,
    readMark: async (accountId, deviceId) => {
      const found = await callAs<unknown>(
        accountId,
        'SELECT messenger_restart_mark($1) AS result',
        [deviceId],
      );
      if (found === null) return null;
      const mark = markSchema.parse(found);
      return { ...mark, at: new Date(mark.at).toISOString() };
    },
    answerMark: async (accountId, { deviceId, markId, answer }) =>
      (await callAs<boolean>(
        accountId,
        'SELECT messenger_answer_restart_mark($1, $2, $3) AS result',
        [deviceId, markId, answer],
      )) === true,
    readWaits: async (accountId, deviceId): Promise<WaitOverview> =>
      overviewSchema.parse(
        await callAs<unknown>(accountId, 'SELECT messenger_reset_wait_overview($1) AS result', [
          deviceId,
        ]),
      ),
    createWait: async (accountId, wait): Promise<WaitCreated> =>
      z
        .enum(['created', 'exists', 'limit', 'refused'])
        .parse(
          await callAs<string>(
            accountId,
            'SELECT messenger_create_reset_wait($1, $2, $3, $4, $5, $6, $7) AS result',
            [
              wait.id,
              wait.deviceId,
              wait.method,
              [...wait.lost],
              wait.steps,
              wait.previousId,
              wait.tokenHash,
            ],
          ),
        ),
    beginWait: async (accountId, waitId): Promise<WaitBegun> =>
      z
        .enum(['begun', 'refused', 'gone'])
        .parse(
          await callAs<string>(accountId, 'SELECT messenger_begin_reset_wait($1) AS result', [
            waitId,
          ]),
        ),
    dropWait: async (accountId, waitId) =>
      (await callAs<boolean>(accountId, 'SELECT messenger_drop_reset_wait($1) AS result', [
        waitId,
      ])) === true,
    stopWait: async (by) => {
      const sql = 'SELECT messenger_stop_reset_wait($1, $2, $3) AS result';
      // The token names no account, so that call runs for none.
      const stopped =
        'tokenHash' in by
          ? await call<unknown>(sql, [null, null, by.tokenHash])
          : await callAs<unknown>(by.accountId, sql, [by.waitId, by.deviceId, null]);
      return stoppedSchema.parse(stopped);
    },
    markWaitShown: async (accountId, { waitId, deviceId }) =>
      (await callAs<boolean>(accountId, 'SELECT messenger_reset_wait_shown($1, $2) AS result', [
        waitId,
        deviceId,
      ])) === true,

    // Both tables are open to the relay role under RLS, for the caller's account only (001, 007).
    listDevices: async (accountId) =>
      withAccountTx(pool, accountId, async (client): Promise<readonly MessagingDevice[]> => {
        const res = await client.query<DeviceRecord>(
          `SELECT d.id AS device_id, d.label, m.matrix_device_id, d.last_seen_at, d.approved_at
           FROM matrix_devices m
           JOIN devices d ON d.id = m.device_id AND d.account_id = m.account_id
           WHERE m.account_id = $1 AND d.approval_status = 'approved'
           ORDER BY d.created_at, d.id`,
          [accountId],
        );
        return res.rows.map((row) => ({
          deviceId: row.device_id,
          label: row.label,
          matrixDeviceId: row.matrix_device_id,
          lastSeenAt: row.last_seen_at.toISOString(),
          approvedAt: row.approved_at?.toISOString() ?? null,
        }));
      }),
    claimNotices: async (limit) => {
      const res = await pool.query<NoticeRecord>(
        'SELECT id, email, kind, happened_at_ms, attempts FROM messenger_claim_security_notices($1)',
        [limit],
      );
      return res.rows.map(({ id, email, kind, happened_at_ms, attempts }) => ({
        id,
        to: email,
        kind,
        at: new Date(Number(happened_at_ms)).toISOString(),
        attempts,
      }));
    },
    finishNotice: async (id, kind) => {
      await pool.query('SELECT messenger_finish_security_notice($1, $2)', [id, kind]);
    },
  };
}
