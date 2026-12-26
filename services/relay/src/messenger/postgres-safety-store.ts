import type { Pool, QueryResultRow } from 'pg';
import { z } from 'zod';
import { newUlid } from '../crypto/ulid.js';
import { withAccountTx } from '../db/pool.js';
import type { SafetySettings } from './config.js';
import { newMatrixIdentifiers } from './identifiers.js';
import { AGE_BANDS, type AgeBand, type ContactMethod, ruleTable } from './pair-rules.js';
import {
  type BandReview,
  type Block,
  type Contact,
  INVITE_TTL_SECONDS,
  type Invite,
  type ListedPerson,
  type MessagingName,
  type MessagingProfile,
  type PeopleAccess,
  type RoomJob,
  type SafetyStore,
  type SetBandResult,
} from './safety-store.js';

/** The policy decides on this, so a changed or partial answer must fail here. */
const factsSchema = z.strictObject({
  people: z.array(
    z.strictObject({
      localpart: z.string(),
      band: z.enum(AGE_BANDS).nullable(),
      isActive: z.boolean(),
    }),
  ),
  contacts: z.array(
    z.strictObject({ a: z.string(), b: z.string(), method: z.enum(['link', 'code']) }),
  ),
  blocks: z.array(z.strictObject({ blocker: z.string(), blocked: z.string() })),
  leaving: z.array(z.strictObject({ who: z.string(), from: z.string() })),
  deleted: z.array(z.string()),
});

const iso = (at: Date): string => at.toISOString();

/**
 * Each method is one call of one function in 008_messenger_contacts.sql, which holds the rules, or in
 * 013_messenger_names.sql. The relay role has no access to the tables, except to the caller's own
 * Matrix name. The caller goes into the transaction setting, and the
 * functions take it only from there.
 */
export function createPostgresSafetyStore(pool: Pool, settings: SafetySettings): SafetyStore {
  const rules = JSON.stringify(ruleTable(settings.minorsEnabled));

  const queryAs = async <R extends QueryResultRow>(
    accountId: string,
    sql: string,
    values: readonly unknown[] = [],
  ): Promise<readonly R[]> =>
    withAccountTx(
      pool,
      accountId,
      async (client) => (await client.query<R>(sql, [...values])).rows,
    );
  /** For functions that return one value, named `result` in the query. */
  const callAs = async <T>(
    accountId: string,
    sql: string,
    values: readonly unknown[] = [],
  ): Promise<T | null> =>
    (await queryAs<{ result: T | null }>(accountId, sql, values))[0]?.result ?? null;
  const call = async <T>(sql: string, values: readonly unknown[] = []): Promise<T | null> =>
    (await pool.query<{ result: T | null }>(sql, [...values])).rows[0]?.result ?? null;

  return {
    peopleAccess: async (accountId) =>
      (await callAs<PeopleAccess>(
        accountId,
        'SELECT messenger_people_access($1::jsonb) AS result',
        [rules],
      )) ?? 'refused',
    joinPeople: async (accountId) =>
      (await callAs<boolean>(accountId, 'SELECT messenger_join_people($1::jsonb) AS result', [
        rules,
      ])) === true,
    leavePeople: async (accountId) => {
      await callAs(accountId, 'SELECT messenger_leave_people() AS result', []);
    },
    listPeople: async (accountId) => {
      const rows = await queryAs<{
        accountId: string;
        listingId: string;
        displayName: string;
        contactId: string | null;
        status: 'requested' | 'accepted' | null;
        isMineToAnswer: boolean | null;
        localpart: string | null;
      }>(
        accountId,
        `SELECT account_id AS "accountId", listing_id AS "listingId",
                display_name AS "displayName", contact_id AS "contactId", status,
                is_mine_to_answer AS "isMineToAnswer", localpart
         FROM messenger_list_people($1::jsonb)`,
        [rules],
      );
      return rows.map(
        ({ contactId, status, isMineToAnswer, localpart, ...person }): ListedPerson => ({
          ...person,
          contact:
            contactId === null || status === null
              ? null
              : { id: contactId, status, isMineToAnswer: isMineToAnswer === true, localpart },
        }),
      );
    },
    requestPerson: (accountId, listingId) =>
      callAs<string>(
        accountId,
        'SELECT messenger_request_person($1, $2::jsonb, $3, $4, $5, $6) AS result',
        [
          listingId,
          rules,
          settings.invitesPerDay,
          settings.newAccountInvitesPerDay,
          settings.newAccountDays,
          settings.pendingRequestsMax,
        ],
      ),
    getProfile: async (accountId) => {
      const [row] = await queryAs<MessagingProfile>(
        accountId,
        `SELECT age_band AS "ageBand", display_name AS "displayName",
                is_review_pending AS "isReviewPending", is_available AS "isAvailable"
         FROM messenger_get_profile($1::jsonb)`,
        [rules],
      );
      return row ?? null;
    },
    setProfile: async (accountId, { ageBand, displayName }) => {
      const result = await callAs<SetBandResult>(
        accountId,
        'SELECT messenger_set_profile($1, $2, $3) AS result',
        // Used only if the account has no Matrix name yet.
        [ageBand, displayName, newMatrixIdentifiers().localpart],
      );
      return result ?? 'refused';
    },
    requireReview: async (accountId) =>
      (await callAs<boolean>(accountId, 'SELECT messenger_require_review() AS result')) === true,
    adminSetAgeBand: async (accountId, band, adminUsername) =>
      (await call<boolean>('SELECT messenger_admin_set_age_band($1, $2, $3, $4::jsonb) AS result', [
        accountId,
        band,
        adminUsername,
        rules,
      ])) === true,
    listBandReviews: async (limit) => {
      const res = await pool.query<{
        accountId: string;
        displayName: string;
        ageBand: AgeBand;
        previousBand: AgeBand | null;
        reviewSince: Date;
      }>(
        `SELECT account_id AS "accountId", display_name AS "displayName", age_band AS "ageBand",
                previous_band AS "previousBand", review_since AS "reviewSince"
         FROM messenger_list_band_reviews($1)`,
        [limit],
      );
      return res.rows.map((row): BandReview => ({ ...row, reviewSince: iso(row.reviewSince) }));
    },
    endDisallowedSessions: async () =>
      (await call<number>('SELECT messenger_end_disallowed_sessions($1::jsonb) AS result', [
        rules,
      ])) ?? 0,

    createInvite: async (accountId, kind, tokenHmac) => {
      const id = newUlid();
      const expiresAt = await callAs<Date>(
        accountId,
        'SELECT messenger_create_invite($1, $2, $3, $4, $5::jsonb, $6, $7, $8) AS result',
        [
          id,
          kind,
          tokenHmac,
          INVITE_TTL_SECONDS[kind],
          rules,
          settings.invitesPerDay,
          settings.newAccountInvitesPerDay,
          settings.newAccountDays,
        ],
      );
      return expiresAt && { id, expiresAt: iso(expiresAt) };
    },
    listInvites: async (accountId) => {
      const rows = await queryAs<{
        id: string;
        kind: ContactMethod;
        createdAt: Date;
        expiresAt: Date;
      }>(
        accountId,
        `SELECT id, kind, created_at AS "createdAt", expires_at AS "expiresAt"
         FROM messenger_list_invites()`,
      );
      return rows.map(
        (row): Invite => ({
          ...row,
          createdAt: iso(row.createdAt),
          expiresAt: iso(row.expiresAt),
        }),
      );
    },
    revokeInvite: async (accountId, inviteId) =>
      (await callAs<boolean>(accountId, 'SELECT messenger_revoke_invite($1) AS result', [
        inviteId,
      ])) === true,
    redeemInvite: (accountId, tokenHmac) =>
      callAs<string>(accountId, 'SELECT messenger_redeem_invite($1, $2::jsonb, $3, $4) AS result', [
        tokenHmac,
        rules,
        settings.wrongCodesPerHour,
        settings.pendingRequestsMax,
      ]),

    listContacts: async (accountId) => {
      const rows = await queryAs<Omit<Contact, 'updatedAt'> & { updatedAt: Date }>(
        accountId,
        `SELECT id, status, is_mine_to_answer AS "isMineToAnswer", display_name AS "displayName",
                localpart, updated_at AS "updatedAt"
         FROM messenger_list_contacts()`,
      );
      return rows.map((row): Contact => ({ ...row, updatedAt: iso(row.updatedAt) }));
    },
    answerRequest: async (accountId, contactId, accept) =>
      (await callAs<boolean>(
        accountId,
        'SELECT messenger_answer_request($1, $2, $3::jsonb) AS result',
        [contactId, accept, rules],
      )) === true,
    removeContact: async (accountId, contactId) =>
      (await callAs<boolean>(accountId, 'SELECT messenger_remove_contact($1) AS result', [
        contactId,
      ])) === true,
    block: async (accountId, target) => {
      const [contactId, localpart] =
        'contactId' in target ? [target.contactId, null] : [null, target.localpart];
      await callAs(accountId, 'SELECT messenger_block($1, $2) AS result', [contactId, localpart]);
    },
    unblock: async (accountId, blockId) =>
      (await callAs<boolean>(accountId, 'SELECT messenger_unblock($1) AS result', [blockId])) ===
      true,
    listBlocks: async (accountId) => {
      const rows = await queryAs<Omit<Block, 'createdAt'> & { createdAt: Date }>(
        accountId,
        `SELECT id, display_name AS "displayName", localpart, created_at AS "createdAt"
         FROM messenger_list_blocks()`,
      );
      return rows.map((row): Block => ({ ...row, createdAt: iso(row.createdAt) }));
    },

    localpartOf: async (accountId) => {
      const [row] = await queryAs<{ localpart: string }>(
        accountId,
        'SELECT localpart FROM matrix_identities WHERE account_id = $1',
        [accountId],
      );
      return row?.localpart ?? null;
    },
    messagingNames: async (localparts) => {
      const res = await pool.query<MessagingName>(
        'SELECT localpart, display_name AS "displayName" FROM messenger_names($1)',
        [[...localparts]],
      );
      return res.rows;
    },
    policyFacts: async (localparts) =>
      factsSchema.parse(
        await call<unknown>('SELECT messenger_policy_facts($1) AS result', [[...localparts]]),
      ),
    claimRoomJobs: async (limit, leaseMs, busy = []) => {
      const res = await pool.query<RoomJob>(
        `SELECT id, version, attempts, failures, actor_localpart AS "actorLocalpart",
                other_localpart AS "otherLocalpart", matrix_device_id AS "matrixDeviceId",
                is_blocked AS "isBlocked", is_contact AS "isContact", unignore AS "isUnignore"
         FROM messenger_claim_room_jobs($1, $2, $3)`,
        [limit, leaseMs, [...busy]],
      );
      return res.rows;
    },
    completeRoomJob: async (id, version) => {
      await pool.query('SELECT messenger_complete_room_job($1, $2)', [id, version]);
    },
    rescheduleRoomJob: async (id, version, delayMs, isOwnFailure) => {
      await pool.query('SELECT messenger_reschedule_room_job($1, $2, $3, $4)', [
        id,
        version,
        delayMs,
        isOwnFailure,
      ]);
    },
  };
}
