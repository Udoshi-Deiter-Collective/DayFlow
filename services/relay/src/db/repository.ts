import type { Pool } from 'pg';
import type { DeviceApprovalStatus } from '../crypto/tokens.js';
import { lockAccountSessions, withAccountTx } from './pool.js';

export type OAuthProviderName = 'google' | 'apple' | 'github' | 'microsoft';
export type DevicePlatform = 'web' | 'desktop' | 'ios' | 'android';

export interface AccountRecord {
  readonly id: string;
  readonly email: string;
  readonly emailVerifiedAt: string | null;
  readonly displayName: string;
  readonly wrappedDek: Buffer;
  readonly dekKeyVersion: number;
  readonly e2eeEnabled: boolean;
  readonly deletionRequestedAt: string | null;
  readonly deletionScheduledFor: string | null;
  readonly suspendedAt: string | null;
  readonly suspendedReason: string | null;
  readonly lastActiveAt: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface OAuthIdentityRecord {
  readonly id: string;
  readonly accountId: string;
  readonly provider: OAuthProviderName;
  readonly providerSubject: string;
  readonly providerEmail: string | null;
  readonly emailVerified: boolean;
  readonly createdAt: string;
}

export interface PasskeyRecord {
  readonly id: string;
  readonly accountId: string;
  readonly credentialId: string;
  readonly publicKey: Buffer;
  readonly counter: number;
  readonly deviceType: 'singleDevice' | 'multiDevice';
  readonly backedUp: boolean;
  readonly transports: readonly string[];
  readonly label: string;
  readonly lastUsedAt: string | null;
  readonly createdAt: string;
}

export interface TotpFactorRecord {
  readonly accountId: string;
  readonly encryptedSecret: Buffer;
  readonly verifiedAt: string | null;
  readonly recoveryHashes: readonly string[];
  readonly createdAt: string;
}

export interface DeviceRecord {
  readonly id: string;
  readonly accountId: string;
  readonly label: string;
  readonly platform: DevicePlatform;
  readonly approvalStatus: DeviceApprovalStatus;
  readonly approvedByDeviceId: string | null;
  readonly approvedAt: string | null;
  readonly revokedAt: string | null;
  readonly lastSeenAt: string;
  readonly createdAt: string;
}

export interface RefreshSessionLookup {
  readonly id: string;
  readonly familyId: string;
  readonly accountId: string;
  readonly deviceId: string;
  readonly expiresAt: string;
  readonly rotatedAt: string | null;
  readonly revokedAt: string | null;
}

export interface PreferencesRecord {
  readonly accountId: string;
  readonly uiMode: 'simple' | 'advanced';
  readonly tuningCode: string;
  readonly alertPreset: 'emergencies' | 'important' | 'keep_me_posted';
  readonly alertLimit: number;
  readonly quietEnabled: boolean;
  readonly quietStart: string;
  readonly quietEnd: string;
  readonly city: string;
  readonly selectedInterests: readonly string[];
  readonly onboardingDoneAt: string | null;
  readonly updatedAt: string;
}

export interface OAuthTokenRecord {
  readonly accountId: string;
  readonly provider: string;
  readonly ciphertext: Buffer;
  readonly scopes: readonly string[];
  readonly updatedAt: string;
}

export interface AuditEventRecord {
  readonly id: string;
  readonly accountId: string;
  readonly deviceId: string | null;
  readonly eventType: string;
  readonly ipHash: string | null;
  readonly metadata: Readonly<Record<string, unknown>>;
  readonly createdAt: string;
}

export const DEFAULT_TUNING_CODE =
  'DF-TUNE-v1::PRE-ORIENT::DEP-BRIEF::HL-72H::DIV-50::CAP-4::MG-0::ESS-0::STL-0';

export function defaultPreferences(accountId: string, nowIso: string): PreferencesRecord {
  return {
    accountId,
    uiMode: 'simple',
    tuningCode: DEFAULT_TUNING_CODE,
    alertPreset: 'important',
    alertLimit: 5,
    quietEnabled: true,
    quietStart: '22:00',
    quietEnd: '07:00',
    city: 'nyc',
    selectedInterests: [],
    onboardingDoneAt: null,
    updatedAt: nowIso,
  };
}

export interface RelayRepository {
  // Pre-auth lookups (SECURITY DEFINER in Postgres)
  lookupAccountByEmail(email: string): Promise<{
    readonly accountId: string;
    readonly emailVerifiedAt: string | null;
    readonly deletionScheduledFor: string | null;
  } | null>;
  lookupPasskeyByCredentialId(credentialId: string): Promise<{
    readonly accountId: string;
    readonly credentialId: string;
    readonly publicKey: Buffer;
    readonly counter: number;
    readonly transports: readonly string[];
  } | null>;
  lookupOAuthIdentity(
    provider: OAuthProviderName,
    subject: string,
  ): Promise<{
    readonly accountId: string;
    readonly providerEmail: string | null;
    readonly emailVerified: boolean;
  } | null>;
  lookupRefreshSessionByHash(tokenHash: string): Promise<RefreshSessionLookup | null>;

  // Accounts
  createAccount(input: {
    readonly id: string;
    readonly email: string;
    readonly displayName: string;
    readonly emailVerifiedAt: string | null;
    readonly wrappedDek: Buffer;
  }): Promise<AccountRecord>;
  getAccount(accountId: string): Promise<AccountRecord | null>;
  markEmailVerified(accountId: string): Promise<void>;
  updateDisplayName(accountId: string, displayName: string): Promise<AccountRecord | null>;
  requestAccountDeletion(accountId: string, scheduledFor: Date): Promise<AccountRecord | null>;
  cancelAccountDeletion(accountId: string): Promise<AccountRecord | null>;

  // OAuth identities
  linkOAuthIdentity(
    accountId: string,
    input: {
      readonly id: string;
      readonly provider: OAuthProviderName;
      readonly providerSubject: string;
      readonly providerEmail: string | null;
      readonly emailVerified: boolean;
    },
  ): Promise<void>;
  listOAuthIdentities(accountId: string): Promise<readonly OAuthIdentityRecord[]>;

  // Passkeys
  insertPasskey(
    accountId: string,
    input: {
      readonly id: string;
      readonly credentialId: string;
      readonly publicKey: Buffer;
      readonly counter: number;
      readonly deviceType: 'singleDevice' | 'multiDevice';
      readonly backedUp: boolean;
      readonly transports: readonly string[];
      readonly label: string;
    },
  ): Promise<PasskeyRecord>;
  listPasskeys(accountId: string): Promise<readonly PasskeyRecord[]>;
  updatePasskeyCounter(accountId: string, credentialId: string, counter: number): Promise<void>;
  deletePasskey(accountId: string, passkeyId: string): Promise<boolean>;

  // TOTP
  /**
   * Store a confirmed authenticator in one statement. With `replaces`, that authenticator must still
   * be there; without it, there must be none. False means that this changed and nothing was stored.
   */
  activateTotpFactor(
    accountId: string,
    input: {
      readonly encryptedSecret: Buffer;
      readonly recoveryHashes: readonly string[];
      readonly replaces: Buffer | null;
    },
  ): Promise<boolean>;
  getTotpFactor(accountId: string): Promise<TotpFactorRecord | null>;
  consumeRecoveryHash(accountId: string, hash: string): Promise<boolean>;
  /** Remove the authenticator whose stored secret this is, and no other. */
  deleteTotpFactor(accountId: string, encryptedSecret: Buffer): Promise<boolean>;

  // Devices
  countApprovedDevices(accountId: string): Promise<number>;
  createDevice(
    accountId: string,
    input: {
      readonly id: string;
      readonly label: string;
      readonly platform: DevicePlatform;
      readonly approvalStatus: DeviceApprovalStatus;
      readonly approvedAt: string | null;
    },
  ): Promise<DeviceRecord>;
  getDevice(accountId: string, deviceId: string): Promise<DeviceRecord | null>;
  listDevices(accountId: string): Promise<readonly DeviceRecord[]>;
  touchDevice(accountId: string, deviceId: string): Promise<void>;
  approveDevice(
    accountId: string,
    deviceId: string,
    approvedByDeviceId: string | null,
  ): Promise<DeviceRecord | null>;
  revokeDevice(accountId: string, deviceId: string): Promise<boolean>;

  // Refresh sessions
  createRefreshSession(
    accountId: string,
    input: {
      readonly id: string;
      readonly familyId: string;
      readonly deviceId: string;
      readonly tokenHash: string;
      readonly expiresAt: Date;
    },
  ): Promise<void>;
  rotateRefreshSession(
    accountId: string,
    input: {
      readonly oldSessionId: string;
      readonly newSessionId: string;
      readonly familyId: string;
      readonly deviceId: string;
      readonly newTokenHash: string;
      readonly newExpiresAt: Date;
    },
  ): Promise<boolean>;
  revokeRefreshFamily(accountId: string, familyId: string, reuseDetected: boolean): Promise<void>;
  /** Whether this sign-in still has a usable refresh token. An access token outlives a sign-out. */
  isRefreshFamilyActive(accountId: string, familyId: string): Promise<boolean>;

  // Preferences
  getPreferences(accountId: string): Promise<PreferencesRecord>;
  upsertPreferences(
    accountId: string,
    input: Omit<PreferencesRecord, 'accountId' | 'updatedAt'>,
  ): Promise<PreferencesRecord>;

  // Assistant memory (envelope-encrypted blob per account)
  getAssistantMemory(accountId: string): Promise<{ ciphertext: Buffer; updatedAt: string } | null>;
  upsertAssistantMemory(
    accountId: string,
    ciphertext: Buffer,
  ): Promise<{ ciphertext: Buffer; updatedAt: string }>;

  // Connected integration OAuth tokens (envelope-encrypted per account + provider)
  getOAuthToken(accountId: string, provider: string): Promise<OAuthTokenRecord | null>;
  upsertOAuthToken(
    accountId: string,
    input: {
      readonly provider: string;
      readonly ciphertext: Buffer;
      readonly scopes: readonly string[];
    },
  ): Promise<OAuthTokenRecord>;
  deleteOAuthToken(accountId: string, provider: string): Promise<boolean>;

  // Audit
  appendAuditEvent(
    accountId: string,
    input: {
      readonly id: string;
      readonly deviceId: string | null;
      readonly eventType: string;
      readonly ipHash: string | null;
      readonly metadata: Readonly<Record<string, unknown>>;
    },
  ): Promise<void>;
  listAuditEvents(accountId: string, limit?: number): Promise<readonly AuditEventRecord[]>;
}

function iso(val: Date | string | null | undefined): string | null {
  if (val === null || val === undefined) return null;
  return val instanceof Date ? val.toISOString() : String(val);
}

function isoReq(val: Date | string): string {
  return val instanceof Date ? val.toISOString() : String(val);
}

interface PgAccountRow {
  id: string;
  email: string;
  email_verified_at: Date | null;
  display_name: string;
  wrapped_dek: Buffer;
  dek_key_version: number;
  e2ee_enabled: boolean;
  deletion_requested_at: Date | null;
  deletion_scheduled_for: Date | null;
  suspended_at?: Date | null;
  suspended_reason?: string | null;
  last_active_at?: Date | null;
  created_at: Date;
  updated_at: Date;
}

function mapAccount(r: PgAccountRow): AccountRecord {
  return {
    id: r.id,
    email: r.email,
    emailVerifiedAt: iso(r.email_verified_at),
    displayName: r.display_name,
    wrappedDek: Buffer.from(r.wrapped_dek),
    dekKeyVersion: r.dek_key_version,
    e2eeEnabled: r.e2ee_enabled,
    deletionRequestedAt: iso(r.deletion_requested_at),
    deletionScheduledFor: iso(r.deletion_scheduled_for),
    suspendedAt: iso(r.suspended_at ?? null),
    suspendedReason: r.suspended_reason ?? null,
    lastActiveAt: iso(r.last_active_at ?? null),
    createdAt: isoReq(r.created_at),
    updatedAt: isoReq(r.updated_at),
  };
}

interface PgDeviceRow {
  id: string;
  account_id: string;
  label: string;
  platform: DevicePlatform;
  approval_status: DeviceApprovalStatus;
  approved_by_device_id: string | null;
  approved_at: Date | null;
  revoked_at: Date | null;
  last_seen_at: Date;
  created_at: Date;
}

function mapDevice(r: PgDeviceRow): DeviceRecord {
  return {
    id: r.id,
    accountId: r.account_id,
    label: r.label,
    platform: r.platform,
    approvalStatus: r.approval_status,
    approvedByDeviceId: r.approved_by_device_id,
    approvedAt: iso(r.approved_at),
    revokedAt: iso(r.revoked_at),
    lastSeenAt: isoReq(r.last_seen_at),
    createdAt: isoReq(r.created_at),
  };
}

interface PgPreferencesRow {
  account_id: string;
  ui_mode: 'simple' | 'advanced';
  tuning_code: string;
  alert_preset: 'emergencies' | 'important' | 'keep_me_posted';
  alert_limit: number;
  quiet_enabled: boolean;
  quiet_start: string;
  quiet_end: string;
  city: string;
  selected_interests: string[];
  onboarding_done_at: Date | null;
  updated_at: Date;
}

function mapPreferences(r: PgPreferencesRow): PreferencesRecord {
  return {
    accountId: r.account_id,
    uiMode: r.ui_mode,
    tuningCode: r.tuning_code,
    alertPreset: r.alert_preset,
    alertLimit: r.alert_limit,
    quietEnabled: r.quiet_enabled,
    quietStart: r.quiet_start,
    quietEnd: r.quiet_end,
    city: r.city,
    selectedInterests: r.selected_interests,
    onboardingDoneAt: iso(r.onboarding_done_at),
    updatedAt: isoReq(r.updated_at),
  };
}

export function createPostgresRepository(pool: Pool): RelayRepository {
  return {
    async lookupAccountByEmail(email) {
      const res = await pool.query<{
        account_id: string;
        email_verified_at: Date | null;
        deletion_scheduled_for: Date | null;
      }>('SELECT * FROM auth_lookup_account_by_email($1)', [email]);
      const row = res.rows[0];
      if (!row) return null;
      return {
        accountId: row.account_id,
        emailVerifiedAt: iso(row.email_verified_at),
        deletionScheduledFor: iso(row.deletion_scheduled_for),
      };
    },

    async lookupPasskeyByCredentialId(credentialId) {
      const res = await pool.query<{
        account_id: string;
        credential_id: string;
        public_key: Buffer;
        counter: string | number;
        transports: string[];
      }>('SELECT * FROM auth_lookup_passkey($1)', [credentialId]);
      const row = res.rows[0];
      if (!row) return null;
      return {
        accountId: row.account_id,
        credentialId: row.credential_id,
        publicKey: Buffer.from(row.public_key),
        counter: Number(row.counter),
        transports: row.transports,
      };
    },

    async lookupOAuthIdentity(provider, subject) {
      const res = await pool.query<{
        account_id: string;
        provider_email: string | null;
        email_verified: boolean;
      }>('SELECT * FROM auth_lookup_oauth_identity($1, $2)', [provider, subject]);
      const row = res.rows[0];
      if (!row) return null;
      return {
        accountId: row.account_id,
        providerEmail: row.provider_email,
        emailVerified: row.email_verified,
      };
    },

    async lookupRefreshSessionByHash(tokenHash) {
      const res = await pool.query<{
        id: string;
        family_id: string;
        account_id: string;
        device_id: string;
        expires_at: Date;
        rotated_at: Date | null;
        revoked_at: Date | null;
      }>('SELECT * FROM auth_lookup_refresh_session($1)', [tokenHash]);
      const row = res.rows[0];
      if (!row) return null;
      return {
        id: row.id,
        familyId: row.family_id,
        accountId: row.account_id,
        deviceId: row.device_id,
        expiresAt: isoReq(row.expires_at),
        rotatedAt: iso(row.rotated_at),
        revokedAt: iso(row.revoked_at),
      };
    },

    async createAccount(input) {
      return withAccountTx(pool, input.id, async (c) => {
        const res = await c.query<PgAccountRow>(
          `INSERT INTO accounts (id, email, display_name, email_verified_at, wrapped_dek)
           VALUES ($1, $2, $3, $4, $5)
           RETURNING *`,
          [input.id, input.email, input.displayName, input.emailVerifiedAt, input.wrappedDek],
        );
        await c.query(
          'INSERT INTO account_preferences (account_id) VALUES ($1) ON CONFLICT DO NOTHING',
          [input.id],
        );
        const row = res.rows[0];
        if (!row) throw new Error('Failed to create account');
        return mapAccount(row);
      });
    },

    async getAccount(accountId) {
      return withAccountTx(pool, accountId, async (c) => {
        const res = await c.query<PgAccountRow>('SELECT * FROM accounts WHERE id = $1', [
          accountId,
        ]);
        const row = res.rows[0];
        return row ? mapAccount(row) : null;
      });
    },

    async markEmailVerified(accountId) {
      await withAccountTx(pool, accountId, async (c) => {
        await c.query(
          'UPDATE accounts SET email_verified_at = COALESCE(email_verified_at, NOW()), updated_at = NOW() WHERE id = $1',
          [accountId],
        );
      });
    },

    async updateDisplayName(accountId, displayName) {
      return withAccountTx(pool, accountId, async (c) => {
        const res = await c.query<PgAccountRow>(
          'UPDATE accounts SET display_name = $2, updated_at = NOW() WHERE id = $1 RETURNING *',
          [accountId, displayName],
        );
        const row = res.rows[0];
        return row ? mapAccount(row) : null;
      });
    },

    async requestAccountDeletion(accountId, scheduledFor) {
      return withAccountTx(pool, accountId, async (c) => {
        const res = await c.query<PgAccountRow>(
          `UPDATE accounts
           SET deletion_requested_at = NOW(), deletion_scheduled_for = $2, updated_at = NOW()
           WHERE id = $1
           RETURNING *`,
          [accountId, scheduledFor],
        );
        const row = res.rows[0];
        return row ? mapAccount(row) : null;
      });
    },

    async cancelAccountDeletion(accountId) {
      return withAccountTx(pool, accountId, async (c) => {
        const res = await c.query<PgAccountRow>(
          `UPDATE accounts
           SET deletion_requested_at = NULL, deletion_scheduled_for = NULL, updated_at = NOW()
           WHERE id = $1
           RETURNING *`,
          [accountId],
        );
        const row = res.rows[0];
        return row ? mapAccount(row) : null;
      });
    },

    async linkOAuthIdentity(accountId, input) {
      await withAccountTx(pool, accountId, async (c) => {
        await c.query(
          `INSERT INTO auth_identities (id, account_id, provider, provider_subject, provider_email, email_verified)
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (provider, provider_subject) DO NOTHING`,
          [
            input.id,
            accountId,
            input.provider,
            input.providerSubject,
            input.providerEmail,
            input.emailVerified,
          ],
        );
      });
    },

    async listOAuthIdentities(accountId) {
      return withAccountTx(pool, accountId, async (c) => {
        const res = await c.query<{
          id: string;
          account_id: string;
          provider: OAuthProviderName;
          provider_subject: string;
          provider_email: string | null;
          email_verified: boolean;
          created_at: Date;
        }>('SELECT * FROM auth_identities WHERE account_id = $1 ORDER BY created_at ASC', [
          accountId,
        ]);
        return res.rows.map((r) => ({
          id: r.id,
          accountId: r.account_id,
          provider: r.provider,
          providerSubject: r.provider_subject,
          providerEmail: r.provider_email,
          emailVerified: r.email_verified,
          createdAt: isoReq(r.created_at),
        }));
      });
    },

    async insertPasskey(accountId, input) {
      return withAccountTx(pool, accountId, async (c) => {
        const res = await c.query<{
          id: string;
          account_id: string;
          credential_id: string;
          public_key: Buffer;
          counter: string | number;
          device_type: 'singleDevice' | 'multiDevice';
          backed_up: boolean;
          transports: string[];
          label: string;
          last_used_at: Date | null;
          created_at: Date;
        }>(
          `INSERT INTO passkey_credentials
             (id, account_id, credential_id, public_key, counter, device_type, backed_up, transports, label)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
           RETURNING *`,
          [
            input.id,
            accountId,
            input.credentialId,
            input.publicKey,
            input.counter,
            input.deviceType,
            input.backedUp,
            [...input.transports],
            input.label,
          ],
        );
        const r = res.rows[0];
        if (!r) throw new Error('Failed to insert passkey');
        return {
          id: r.id,
          accountId: r.account_id,
          credentialId: r.credential_id,
          publicKey: Buffer.from(r.public_key),
          counter: Number(r.counter),
          deviceType: r.device_type,
          backedUp: r.backed_up,
          transports: r.transports,
          label: r.label,
          lastUsedAt: iso(r.last_used_at),
          createdAt: isoReq(r.created_at),
        };
      });
    },

    async listPasskeys(accountId) {
      return withAccountTx(pool, accountId, async (c) => {
        const res = await c.query<{
          id: string;
          account_id: string;
          credential_id: string;
          public_key: Buffer;
          counter: string | number;
          device_type: 'singleDevice' | 'multiDevice';
          backed_up: boolean;
          transports: string[];
          label: string;
          last_used_at: Date | null;
          created_at: Date;
        }>('SELECT * FROM passkey_credentials WHERE account_id = $1 ORDER BY created_at ASC', [
          accountId,
        ]);
        return res.rows.map((r) => ({
          id: r.id,
          accountId: r.account_id,
          credentialId: r.credential_id,
          publicKey: Buffer.from(r.public_key),
          counter: Number(r.counter),
          deviceType: r.device_type,
          backedUp: r.backed_up,
          transports: r.transports,
          label: r.label,
          lastUsedAt: iso(r.last_used_at),
          createdAt: isoReq(r.created_at),
        }));
      });
    },

    async updatePasskeyCounter(accountId, credentialId, counter) {
      await withAccountTx(pool, accountId, async (c) => {
        await c.query(
          'UPDATE passkey_credentials SET counter = $3, last_used_at = NOW() WHERE account_id = $1 AND credential_id = $2',
          [accountId, credentialId, counter],
        );
      });
    },

    async deletePasskey(accountId, passkeyId) {
      return withAccountTx(pool, accountId, async (c) => {
        const res = await c.query(
          'DELETE FROM passkey_credentials WHERE account_id = $1 AND id = $2',
          [accountId, passkeyId],
        );
        return (res.rowCount ?? 0) > 0;
      });
    },

    async activateTotpFactor(accountId, input) {
      return withAccountTx(pool, accountId, async (c) => {
        if (input.replaces) {
          const swapped = await c.query(
            `UPDATE totp_factors
             SET encrypted_secret = $2, verified_at = NOW(), recovery_hashes = $3, created_at = NOW()
             WHERE account_id = $1 AND encrypted_secret = $4 AND verified_at IS NOT NULL`,
            [accountId, input.encryptedSecret, [...input.recoveryHashes], input.replaces],
          );
          return (swapped.rowCount ?? 0) > 0;
        }
        const res = await c.query(
          `INSERT INTO totp_factors (account_id, encrypted_secret, verified_at, recovery_hashes)
           VALUES ($1, $2, NOW(), $3)
           ON CONFLICT (account_id) DO UPDATE
             SET encrypted_secret = EXCLUDED.encrypted_secret,
                 verified_at = EXCLUDED.verified_at,
                 recovery_hashes = EXCLUDED.recovery_hashes,
                 created_at = NOW()
             WHERE totp_factors.verified_at IS NULL`,
          [accountId, input.encryptedSecret, [...input.recoveryHashes]],
        );
        return (res.rowCount ?? 0) > 0;
      });
    },

    async getTotpFactor(accountId) {
      return withAccountTx(pool, accountId, async (c) => {
        const res = await c.query<{
          account_id: string;
          encrypted_secret: Buffer;
          verified_at: Date | null;
          recovery_hashes: string[];
          created_at: Date;
        }>('SELECT * FROM totp_factors WHERE account_id = $1', [accountId]);
        const r = res.rows[0];
        if (!r) return null;
        return {
          accountId: r.account_id,
          encryptedSecret: Buffer.from(r.encrypted_secret),
          verifiedAt: iso(r.verified_at),
          recoveryHashes: r.recovery_hashes,
          createdAt: isoReq(r.created_at),
        };
      });
    },

    async consumeRecoveryHash(accountId, hash) {
      return withAccountTx(pool, accountId, async (c) => {
        const res = await c.query(
          `UPDATE totp_factors
           SET recovery_hashes = array_remove(recovery_hashes, $2)
           WHERE account_id = $1 AND $2 = ANY(recovery_hashes)`,
          [accountId, hash],
        );
        return (res.rowCount ?? 0) > 0;
      });
    },

    async deleteTotpFactor(accountId, encryptedSecret) {
      return withAccountTx(pool, accountId, async (c) => {
        const res = await c.query(
          'DELETE FROM totp_factors WHERE account_id = $1 AND encrypted_secret = $2',
          [accountId, encryptedSecret],
        );
        return (res.rowCount ?? 0) > 0;
      });
    },

    async countApprovedDevices(accountId) {
      return withAccountTx(pool, accountId, async (c) => {
        const res = await c.query<{ cnt: string }>(
          "SELECT COUNT(*)::text AS cnt FROM devices WHERE account_id = $1 AND approval_status = 'approved'",
          [accountId],
        );
        return Number(res.rows[0]?.cnt ?? '0');
      });
    },

    async createDevice(accountId, input) {
      return withAccountTx(pool, accountId, async (c) => {
        const res = await c.query<PgDeviceRow>(
          `INSERT INTO devices (id, account_id, label, platform, approval_status, approved_at)
           VALUES ($1, $2, $3, $4, $5, $6)
           RETURNING *`,
          [
            input.id,
            accountId,
            input.label,
            input.platform,
            input.approvalStatus,
            input.approvedAt,
          ],
        );
        const row = res.rows[0];
        if (!row) throw new Error('Failed to create device');
        return mapDevice(row);
      });
    },

    async getDevice(accountId, deviceId) {
      return withAccountTx(pool, accountId, async (c) => {
        const res = await c.query<PgDeviceRow>(
          'SELECT * FROM devices WHERE account_id = $1 AND id = $2',
          [accountId, deviceId],
        );
        const row = res.rows[0];
        return row ? mapDevice(row) : null;
      });
    },

    async listDevices(accountId) {
      return withAccountTx(pool, accountId, async (c) => {
        const res = await c.query<PgDeviceRow>(
          "SELECT * FROM devices WHERE account_id = $1 AND approval_status != 'revoked' ORDER BY created_at DESC",
          [accountId],
        );
        return res.rows.map(mapDevice);
      });
    },

    async touchDevice(accountId, deviceId) {
      await withAccountTx(pool, accountId, async (c) => {
        await c.query('UPDATE devices SET last_seen_at = NOW() WHERE account_id = $1 AND id = $2', [
          accountId,
          deviceId,
        ]);
      });
    },

    async approveDevice(accountId, deviceId, approvedByDeviceId) {
      return withAccountTx(pool, accountId, async (c) => {
        const res = await c.query<PgDeviceRow>(
          `UPDATE devices
           SET approval_status = 'approved',
               approved_by_device_id = $3,
               approved_at = NOW(),
               last_seen_at = NOW()
           WHERE account_id = $1 AND id = $2 AND approval_status = 'pending'
           RETURNING *`,
          [accountId, deviceId, approvedByDeviceId],
        );
        const row = res.rows[0];
        return row ? mapDevice(row) : null;
      });
    },

    async revokeDevice(accountId, deviceId) {
      return withAccountTx(pool, accountId, async (c) => {
        await lockAccountSessions(c, accountId);
        const res = await c.query(
          `UPDATE devices
           SET approval_status = 'revoked', revoked_at = NOW()
           WHERE account_id = $1 AND id = $2 AND approval_status != 'revoked'`,
          [accountId, deviceId],
        );
        if ((res.rowCount ?? 0) === 0) return false;
        await c.query(
          'UPDATE refresh_sessions SET revoked_at = NOW() WHERE account_id = $1 AND device_id = $2 AND revoked_at IS NULL',
          [accountId, deviceId],
        );
        return true;
      });
    },

    async createRefreshSession(accountId, input) {
      await withAccountTx(pool, accountId, async (c) => {
        await c.query(
          `INSERT INTO refresh_sessions (id, family_id, account_id, device_id, token_hash, expires_at)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [input.id, input.familyId, accountId, input.deviceId, input.tokenHash, input.expiresAt],
        );
      });
    },

    async rotateRefreshSession(accountId, input) {
      return withAccountTx(pool, accountId, async (c) => {
        await lockAccountSessions(c, accountId);
        const upd = await c.query(
          `UPDATE refresh_sessions
           SET rotated_at = NOW()
           WHERE account_id = $1 AND id = $2 AND rotated_at IS NULL AND revoked_at IS NULL`,
          [accountId, input.oldSessionId],
        );
        if ((upd.rowCount ?? 0) !== 1) return false;
        await c.query(
          `INSERT INTO refresh_sessions (id, family_id, account_id, device_id, token_hash, expires_at)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [
            input.newSessionId,
            input.familyId,
            accountId,
            input.deviceId,
            input.newTokenHash,
            input.newExpiresAt,
          ],
        );
        return true;
      });
    },

    async isRefreshFamilyActive(accountId, familyId) {
      return withAccountTx(pool, accountId, async (c) => {
        const res = await c.query(
          `SELECT 1 FROM refresh_sessions
           WHERE account_id = $1 AND family_id = $2 AND rotated_at IS NULL
             AND revoked_at IS NULL AND expires_at > NOW()
           LIMIT 1`,
          [accountId, familyId],
        );
        return (res.rowCount ?? 0) > 0;
      });
    },

    async revokeRefreshFamily(accountId, familyId, reuseDetected) {
      await withAccountTx(pool, accountId, async (c) => {
        await lockAccountSessions(c, accountId);
        await c.query(
          `UPDATE refresh_sessions
           SET revoked_at = COALESCE(revoked_at, NOW()),
               reuse_detected_at = CASE WHEN $3 THEN COALESCE(reuse_detected_at, NOW()) ELSE reuse_detected_at END
           WHERE account_id = $1 AND family_id = $2`,
          [accountId, familyId, reuseDetected],
        );
      });
    },

    async getPreferences(accountId) {
      return withAccountTx(pool, accountId, async (c) => {
        const res = await c.query<PgPreferencesRow>(
          'SELECT * FROM account_preferences WHERE account_id = $1',
          [accountId],
        );
        const row = res.rows[0];
        return row ? mapPreferences(row) : defaultPreferences(accountId, new Date().toISOString());
      });
    },

    async upsertPreferences(accountId, input) {
      return withAccountTx(pool, accountId, async (c) => {
        const res = await c.query<PgPreferencesRow>(
          `INSERT INTO account_preferences (
             account_id, ui_mode, tuning_code, alert_preset, alert_limit,
             quiet_enabled, quiet_start, quiet_end, city, selected_interests,
             onboarding_done_at, updated_at
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,NOW())
           ON CONFLICT (account_id) DO UPDATE SET
             ui_mode = EXCLUDED.ui_mode,
             tuning_code = EXCLUDED.tuning_code,
             alert_preset = EXCLUDED.alert_preset,
             alert_limit = EXCLUDED.alert_limit,
             quiet_enabled = EXCLUDED.quiet_enabled,
             quiet_start = EXCLUDED.quiet_start,
             quiet_end = EXCLUDED.quiet_end,
             city = EXCLUDED.city,
             selected_interests = EXCLUDED.selected_interests,
             onboarding_done_at = COALESCE(EXCLUDED.onboarding_done_at, account_preferences.onboarding_done_at),
             updated_at = NOW()
           RETURNING *`,
          [
            accountId,
            input.uiMode,
            input.tuningCode,
            input.alertPreset,
            input.alertLimit,
            input.quietEnabled,
            input.quietStart,
            input.quietEnd,
            input.city,
            [...input.selectedInterests],
            input.onboardingDoneAt,
          ],
        );
        const row = res.rows[0];
        if (!row) throw new Error('Failed to save preferences');
        return mapPreferences(row);
      });
    },

    async getAssistantMemory(accountId) {
      return withAccountTx(pool, accountId, async (c) => {
        const res = await c.query<{ ciphertext: Buffer; updated_at: Date }>(
          'SELECT ciphertext, updated_at FROM account_assistant_memory WHERE account_id = $1',
          [accountId],
        );
        const row = res.rows[0];
        if (!row) return null;
        return {
          ciphertext: Buffer.from(row.ciphertext),
          updatedAt: row.updated_at.toISOString(),
        };
      });
    },

    async upsertAssistantMemory(accountId, ciphertext) {
      return withAccountTx(pool, accountId, async (c) => {
        const res = await c.query<{ ciphertext: Buffer; updated_at: Date }>(
          `INSERT INTO account_assistant_memory (account_id, ciphertext, updated_at)
           VALUES ($1, $2, NOW())
           ON CONFLICT (account_id) DO UPDATE SET
             ciphertext = EXCLUDED.ciphertext,
             updated_at = NOW()
           RETURNING ciphertext, updated_at`,
          [accountId, ciphertext],
        );
        const row = res.rows[0];
        if (!row) throw new Error('Failed to save assistant memory');
        return {
          ciphertext: Buffer.from(row.ciphertext),
          updatedAt: row.updated_at.toISOString(),
        };
      });
    },

    async getOAuthToken(accountId, provider) {
      return withAccountTx(pool, accountId, async (c) => {
        const res = await c.query<{
          account_id: string;
          provider: string;
          ciphertext: Buffer;
          scopes: string[];
          updated_at: Date;
        }>(
          'SELECT account_id, provider, ciphertext, scopes, updated_at FROM account_oauth_tokens WHERE account_id = $1 AND provider = $2',
          [accountId, provider],
        );
        const row = res.rows[0];
        if (!row) return null;
        return {
          accountId: row.account_id,
          provider: row.provider,
          ciphertext: Buffer.from(row.ciphertext),
          scopes: row.scopes,
          updatedAt: row.updated_at.toISOString(),
        };
      });
    },

    async upsertOAuthToken(accountId, input) {
      return withAccountTx(pool, accountId, async (c) => {
        const res = await c.query<{
          account_id: string;
          provider: string;
          ciphertext: Buffer;
          scopes: string[];
          updated_at: Date;
        }>(
          `INSERT INTO account_oauth_tokens (account_id, provider, ciphertext, scopes, updated_at)
           VALUES ($1, $2, $3, $4, NOW())
           ON CONFLICT (account_id, provider) DO UPDATE SET
             ciphertext = EXCLUDED.ciphertext,
             scopes = EXCLUDED.scopes,
             updated_at = NOW()
           RETURNING account_id, provider, ciphertext, scopes, updated_at`,
          [accountId, input.provider, input.ciphertext, [...input.scopes]],
        );
        const row = res.rows[0];
        if (!row) throw new Error('Failed to save OAuth token');
        return {
          accountId: row.account_id,
          provider: row.provider,
          ciphertext: Buffer.from(row.ciphertext),
          scopes: row.scopes,
          updatedAt: row.updated_at.toISOString(),
        };
      });
    },

    async deleteOAuthToken(accountId, provider) {
      return withAccountTx(pool, accountId, async (c) => {
        const res = await c.query(
          'DELETE FROM account_oauth_tokens WHERE account_id = $1 AND provider = $2',
          [accountId, provider],
        );
        return (res.rowCount ?? 0) > 0;
      });
    },

    async appendAuditEvent(accountId, input) {
      await withAccountTx(pool, accountId, async (c) => {
        await c.query(
          `INSERT INTO audit_events (id, account_id, device_id, event_type, ip_hash, metadata)
           VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
          [
            input.id,
            accountId,
            input.deviceId,
            input.eventType,
            input.ipHash,
            JSON.stringify(input.metadata),
          ],
        );
      });
    },

    async listAuditEvents(accountId, limit = 50) {
      return withAccountTx(pool, accountId, async (c) => {
        const res = await c.query<{
          id: string;
          account_id: string;
          device_id: string | null;
          event_type: string;
          ip_hash: string | null;
          metadata: Record<string, unknown>;
          created_at: Date;
        }>('SELECT * FROM audit_events WHERE account_id = $1 ORDER BY created_at DESC LIMIT $2', [
          accountId,
          limit,
        ]);
        return res.rows.map((r) => ({
          id: r.id,
          accountId: r.account_id,
          deviceId: r.device_id,
          eventType: r.event_type,
          ipHash: r.ip_hash,
          metadata: r.metadata,
          createdAt: isoReq(r.created_at),
        }));
      });
    },
  };
}

export interface MemoryRelayStore {
  readonly accounts: Map<string, AccountRecord>;
  readonly identities: OAuthIdentityRecord[];
  readonly passkeys: Map<string, PasskeyRecord>;
  readonly totpFactors: Map<string, TotpFactorRecord>;
  readonly devices: Map<string, DeviceRecord>;
  readonly refreshSessions: Map<
    string,
    RefreshSessionLookup & {
      readonly tokenHash: string;
      reuseDetectedAt: string | null;
      readonly createdAt: string;
    }
  >;
  readonly preferences: Map<string, PreferencesRecord>;
  readonly assistantMemory: Map<string, { ciphertext: Buffer; updatedAt: string }>;
  readonly oauthTokens: Map<string, OAuthTokenRecord>;
  readonly audits: AuditEventRecord[];
}

export function createMemoryRelayStore(): MemoryRelayStore {
  return {
    accounts: new Map(),
    identities: [],
    passkeys: new Map(),
    totpFactors: new Map(),
    devices: new Map(),
    refreshSessions: new Map(),
    preferences: new Map(),
    assistantMemory: new Map(),
    oauthTokens: new Map(),
    audits: [],
  };
}

/** In-memory behavioral mirror of Postgres repository for deterministic unit tests. */
export function createMemoryRepository(
  store: MemoryRelayStore = createMemoryRelayStore(),
): RelayRepository {
  const {
    accounts,
    identities,
    passkeys,
    totpFactors,
    devices,
    refreshSessions,
    preferences,
    assistantMemory,
    oauthTokens,
    audits,
  } = store;

  return {
    async lookupAccountByEmail(email) {
      const needle = email.trim().toLowerCase();
      for (const a of accounts.values()) {
        if (a.email.toLowerCase() === needle) {
          return {
            accountId: a.id,
            emailVerifiedAt: a.emailVerifiedAt,
            deletionScheduledFor: a.deletionScheduledFor,
          };
        }
      }
      return null;
    },

    async lookupPasskeyByCredentialId(credentialId) {
      for (const pk of passkeys.values()) {
        if (pk.credentialId === credentialId) {
          return {
            accountId: pk.accountId,
            credentialId: pk.credentialId,
            publicKey: pk.publicKey,
            counter: pk.counter,
            transports: pk.transports,
          };
        }
      }
      return null;
    },

    async lookupOAuthIdentity(provider, subject) {
      const found = identities.find(
        (i) => i.provider === provider && i.providerSubject === subject,
      );
      if (!found) return null;
      return {
        accountId: found.accountId,
        providerEmail: found.providerEmail,
        emailVerified: found.emailVerified,
      };
    },

    async lookupRefreshSessionByHash(tokenHash) {
      for (const s of refreshSessions.values()) {
        if (s.tokenHash === tokenHash) {
          return {
            id: s.id,
            familyId: s.familyId,
            accountId: s.accountId,
            deviceId: s.deviceId,
            expiresAt: s.expiresAt,
            rotatedAt: s.rotatedAt,
            revokedAt: s.revokedAt,
          };
        }
      }
      return null;
    },

    async createAccount(input) {
      const now = new Date().toISOString();
      const rec: AccountRecord = {
        id: input.id,
        email: input.email.trim().toLowerCase(),
        emailVerifiedAt: input.emailVerifiedAt,
        displayName: input.displayName,
        wrappedDek: Buffer.from(input.wrappedDek),
        dekKeyVersion: 1,
        e2eeEnabled: false,
        deletionRequestedAt: null,
        deletionScheduledFor: null,
        suspendedAt: null,
        suspendedReason: null,
        lastActiveAt: now,
        createdAt: now,
        updatedAt: now,
      };
      accounts.set(rec.id, rec);
      preferences.set(rec.id, defaultPreferences(rec.id, now));
      return rec;
    },

    async getAccount(accountId) {
      return accounts.get(accountId) ?? null;
    },

    async markEmailVerified(accountId) {
      const cur = accounts.get(accountId);
      if (!cur) return;
      const now = new Date().toISOString();
      accounts.set(accountId, {
        ...cur,
        emailVerifiedAt: cur.emailVerifiedAt ?? now,
        updatedAt: now,
      });
    },

    async updateDisplayName(accountId, displayName) {
      const cur = accounts.get(accountId);
      if (!cur) return null;
      const next: AccountRecord = { ...cur, displayName, updatedAt: new Date().toISOString() };
      accounts.set(accountId, next);
      return next;
    },

    async requestAccountDeletion(accountId, scheduledFor) {
      const cur = accounts.get(accountId);
      if (!cur) return null;
      const now = new Date().toISOString();
      const next: AccountRecord = {
        ...cur,
        deletionRequestedAt: now,
        deletionScheduledFor: scheduledFor.toISOString(),
        updatedAt: now,
      };
      accounts.set(accountId, next);
      return next;
    },

    async cancelAccountDeletion(accountId) {
      const cur = accounts.get(accountId);
      if (!cur) return null;
      const next: AccountRecord = {
        ...cur,
        deletionRequestedAt: null,
        deletionScheduledFor: null,
        updatedAt: new Date().toISOString(),
      };
      accounts.set(accountId, next);
      return next;
    },

    async linkOAuthIdentity(accountId, input) {
      if (
        identities.some(
          (i) => i.provider === input.provider && i.providerSubject === input.providerSubject,
        )
      ) {
        return;
      }
      identities.push({
        id: input.id,
        accountId,
        provider: input.provider,
        providerSubject: input.providerSubject,
        providerEmail: input.providerEmail,
        emailVerified: input.emailVerified,
        createdAt: new Date().toISOString(),
      });
    },

    async listOAuthIdentities(accountId) {
      return identities.filter((i) => i.accountId === accountId);
    },

    async insertPasskey(accountId, input) {
      const rec: PasskeyRecord = {
        id: input.id,
        accountId,
        credentialId: input.credentialId,
        publicKey: Buffer.from(input.publicKey),
        counter: input.counter,
        deviceType: input.deviceType,
        backedUp: input.backedUp,
        transports: [...input.transports],
        label: input.label,
        lastUsedAt: null,
        createdAt: new Date().toISOString(),
      };
      passkeys.set(rec.id, rec);
      return rec;
    },

    async listPasskeys(accountId) {
      return [...passkeys.values()].filter((p) => p.accountId === accountId);
    },

    async updatePasskeyCounter(accountId, credentialId, counter) {
      for (const [id, p] of passkeys.entries()) {
        if (p.accountId === accountId && p.credentialId === credentialId) {
          passkeys.set(id, { ...p, counter, lastUsedAt: new Date().toISOString() });
        }
      }
    },

    async deletePasskey(accountId, passkeyId) {
      const cur = passkeys.get(passkeyId);
      if (!cur || cur.accountId !== accountId) return false;
      passkeys.delete(passkeyId);
      return true;
    },

    async activateTotpFactor(accountId, input) {
      const cur = totpFactors.get(accountId);
      const inUse = cur?.verifiedAt ? cur.encryptedSecret : null;
      if (input.replaces ? !inUse?.equals(input.replaces) : inUse) return false;
      const now = new Date().toISOString();
      totpFactors.set(accountId, {
        accountId,
        encryptedSecret: Buffer.from(input.encryptedSecret),
        verifiedAt: now,
        recoveryHashes: [...input.recoveryHashes],
        createdAt: now,
      });
      return true;
    },

    async getTotpFactor(accountId) {
      return totpFactors.get(accountId) ?? null;
    },

    async consumeRecoveryHash(accountId, hash) {
      const cur = totpFactors.get(accountId);
      if (!cur?.recoveryHashes.includes(hash)) return false;
      totpFactors.set(accountId, {
        ...cur,
        recoveryHashes: cur.recoveryHashes.filter((h) => h !== hash),
      });
      return true;
    },

    async deleteTotpFactor(accountId, encryptedSecret) {
      if (!totpFactors.get(accountId)?.encryptedSecret.equals(encryptedSecret)) return false;
      return totpFactors.delete(accountId);
    },

    async countApprovedDevices(accountId) {
      let count = 0;
      for (const d of devices.values()) {
        if (d.accountId === accountId && d.approvalStatus === 'approved') count += 1;
      }
      return count;
    },

    async createDevice(accountId, input) {
      const now = new Date().toISOString();
      const rec: DeviceRecord = {
        id: input.id,
        accountId,
        label: input.label,
        platform: input.platform,
        approvalStatus: input.approvalStatus,
        approvedByDeviceId: null,
        approvedAt: input.approvedAt,
        revokedAt: null,
        lastSeenAt: now,
        createdAt: now,
      };
      devices.set(rec.id, rec);
      return rec;
    },

    async getDevice(accountId, deviceId) {
      const d = devices.get(deviceId);
      return d && d.accountId === accountId ? d : null;
    },

    async listDevices(accountId) {
      return [...devices.values()]
        .filter((d) => d.accountId === accountId && d.approvalStatus !== 'revoked')
        .reverse();
    },

    async touchDevice(accountId, deviceId) {
      const cur = devices.get(deviceId);
      if (!cur || cur.accountId !== accountId) return;
      devices.set(deviceId, { ...cur, lastSeenAt: new Date().toISOString() });
    },

    async approveDevice(accountId, deviceId, approvedByDeviceId) {
      const cur = devices.get(deviceId);
      if (!cur || cur.accountId !== accountId || cur.approvalStatus !== 'pending') return null;
      const now = new Date().toISOString();
      const next: DeviceRecord = {
        ...cur,
        approvalStatus: 'approved',
        approvedByDeviceId,
        approvedAt: now,
        lastSeenAt: now,
      };
      devices.set(deviceId, next);
      return next;
    },

    async revokeDevice(accountId, deviceId) {
      const cur = devices.get(deviceId);
      if (!cur || cur.accountId !== accountId || cur.approvalStatus === 'revoked') return false;
      const now = new Date().toISOString();
      devices.set(deviceId, { ...cur, approvalStatus: 'revoked', revokedAt: now });
      for (const [sid, s] of refreshSessions.entries()) {
        if (s.accountId === accountId && s.deviceId === deviceId && s.revokedAt === null) {
          refreshSessions.set(sid, { ...s, revokedAt: now });
        }
      }
      return true;
    },

    async createRefreshSession(accountId, input) {
      refreshSessions.set(input.id, {
        id: input.id,
        familyId: input.familyId,
        accountId,
        deviceId: input.deviceId,
        tokenHash: input.tokenHash,
        expiresAt: input.expiresAt.toISOString(),
        rotatedAt: null,
        revokedAt: null,
        reuseDetectedAt: null,
        createdAt: new Date().toISOString(),
      });
    },

    async rotateRefreshSession(accountId, input) {
      const cur = refreshSessions.get(input.oldSessionId);
      if (!cur || cur.accountId !== accountId || cur.rotatedAt !== null || cur.revokedAt !== null) {
        return false;
      }
      const now = new Date().toISOString();
      refreshSessions.set(input.oldSessionId, { ...cur, rotatedAt: now });
      refreshSessions.set(input.newSessionId, {
        id: input.newSessionId,
        familyId: input.familyId,
        accountId,
        deviceId: input.deviceId,
        tokenHash: input.newTokenHash,
        expiresAt: input.newExpiresAt.toISOString(),
        rotatedAt: null,
        revokedAt: null,
        reuseDetectedAt: null,
        createdAt: now,
      });
      return true;
    },

    async isRefreshFamilyActive(accountId, familyId) {
      return [...refreshSessions.values()].some(
        (s) =>
          s.accountId === accountId &&
          s.familyId === familyId &&
          s.rotatedAt === null &&
          s.revokedAt === null &&
          new Date(s.expiresAt).getTime() > Date.now(),
      );
    },

    async revokeRefreshFamily(accountId, familyId, reuseDetected) {
      const now = new Date().toISOString();
      for (const [sid, s] of refreshSessions.entries()) {
        if (s.accountId === accountId && s.familyId === familyId) {
          refreshSessions.set(sid, {
            ...s,
            revokedAt: s.revokedAt ?? now,
            reuseDetectedAt: reuseDetected ? (s.reuseDetectedAt ?? now) : s.reuseDetectedAt,
          });
        }
      }
    },

    async getPreferences(accountId) {
      return preferences.get(accountId) ?? defaultPreferences(accountId, new Date().toISOString());
    },

    async upsertPreferences(accountId, input) {
      const prev = preferences.get(accountId);
      const next: PreferencesRecord = {
        accountId,
        ...input,
        onboardingDoneAt: input.onboardingDoneAt ?? prev?.onboardingDoneAt ?? null,
        updatedAt: new Date().toISOString(),
      };
      preferences.set(accountId, next);
      return next;
    },

    async getAssistantMemory(accountId) {
      const rec = assistantMemory.get(accountId);
      return rec ? { ciphertext: Buffer.from(rec.ciphertext), updatedAt: rec.updatedAt } : null;
    },

    async upsertAssistantMemory(accountId, ciphertext) {
      const next = { ciphertext: Buffer.from(ciphertext), updatedAt: new Date().toISOString() };
      assistantMemory.set(accountId, next);
      return { ciphertext: Buffer.from(next.ciphertext), updatedAt: next.updatedAt };
    },

    async getOAuthToken(accountId, provider) {
      const rec = oauthTokens.get(`${accountId}:${provider}`);
      return rec ? { ...rec, ciphertext: Buffer.from(rec.ciphertext) } : null;
    },

    async upsertOAuthToken(accountId, input) {
      const next: OAuthTokenRecord = {
        accountId,
        provider: input.provider,
        ciphertext: Buffer.from(input.ciphertext),
        scopes: [...input.scopes],
        updatedAt: new Date().toISOString(),
      };
      oauthTokens.set(`${accountId}:${input.provider}`, next);
      return { ...next, ciphertext: Buffer.from(next.ciphertext) };
    },

    async deleteOAuthToken(accountId, provider) {
      return oauthTokens.delete(`${accountId}:${provider}`);
    },

    async appendAuditEvent(accountId, input) {
      audits.unshift({
        id: input.id,
        accountId,
        deviceId: input.deviceId,
        eventType: input.eventType,
        ipHash: input.ipHash,
        metadata: input.metadata,
        createdAt: new Date().toISOString(),
      });
    },

    async listAuditEvents(accountId, limit = 50) {
      return audits.filter((e) => e.accountId === accountId).slice(0, limit);
    },
  };
}
