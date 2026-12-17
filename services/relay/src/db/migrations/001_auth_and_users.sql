-- WidgetHub Relay — Migration 001: Auth, Devices, Sessions, Preferences & RLS
-- Normative spec: docs/AUTH-AND-USER-MANAGEMENT-SPEC.md §4.2
-- Zero signal history tables (ADR-0008). M2 ADR-0007 E2EE columns reserved.

CREATE EXTENSION IF NOT EXISTS citext;

-- 1. Accounts (identity root; zero signal history)
CREATE TABLE IF NOT EXISTS accounts (
  id                     TEXT PRIMARY KEY,
  email                  CITEXT NOT NULL UNIQUE,
  email_verified_at      TIMESTAMPTZ,
  display_name           TEXT NOT NULL DEFAULT '',
  wrapped_dek            BYTEA NOT NULL,
  dek_key_version        INTEGER NOT NULL DEFAULT 1,
  -- Reserved for M2 ADR-0007 E2EE sync (null/false in v1)
  e2ee_enabled           BOOLEAN NOT NULL DEFAULT FALSE,
  e2ee_kdf_salt          BYTEA,
  e2ee_kdf_params        JSONB,
  -- 30-day self-service soft-delete grace window (PRD §17.3 #6)
  deletion_requested_at  TIMESTAMPTZ,
  deletion_scheduled_for TIMESTAMPTZ,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at             TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Federated OAuth identities (Google, Apple, GitHub)
CREATE TABLE IF NOT EXISTS auth_identities (
  id                 TEXT PRIMARY KEY,
  account_id         TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  provider           TEXT NOT NULL CHECK (provider IN ('google', 'apple', 'github')),
  provider_subject   TEXT NOT NULL,
  provider_email     CITEXT,
  email_verified     BOOLEAN NOT NULL DEFAULT FALSE,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (provider, provider_subject)
);
CREATE INDEX IF NOT EXISTS auth_identities_account_ix ON auth_identities(account_id);

-- 3. WebAuthn Passkeys (primary auth factor — PRD §17.2)
CREATE TABLE IF NOT EXISTS passkey_credentials (
  id                 TEXT PRIMARY KEY,
  account_id         TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  credential_id      TEXT NOT NULL UNIQUE,
  public_key         BYTEA NOT NULL,
  counter            BIGINT NOT NULL DEFAULT 0,
  device_type        TEXT NOT NULL CHECK (device_type IN ('singleDevice', 'multiDevice')),
  backed_up          BOOLEAN NOT NULL DEFAULT FALSE,
  transports         TEXT[] NOT NULL DEFAULT '{}',
  label              TEXT NOT NULL DEFAULT 'Passkey',
  last_used_at       TIMESTAMPTZ,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS passkey_credentials_account_ix ON passkey_credentials(account_id);

-- 4. Optional TOTP fallback (zero SMS 2FA — PRD §17.2)
CREATE TABLE IF NOT EXISTS totp_factors (
  account_id         TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  encrypted_secret   BYTEA NOT NULL,
  verified_at        TIMESTAMPTZ,
  recovery_hashes    TEXT[] NOT NULL DEFAULT '{}',
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5. Registered devices (WH-141 second-device confirmation & T-6 remote revocation)
CREATE TABLE IF NOT EXISTS devices (
  id                    TEXT PRIMARY KEY,
  account_id            TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  label                 TEXT NOT NULL,
  platform              TEXT NOT NULL DEFAULT 'web' CHECK (platform IN ('web', 'desktop', 'ios', 'android')),
  approval_status       TEXT NOT NULL CHECK (approval_status IN ('approved', 'pending', 'revoked')),
  approved_by_device_id TEXT REFERENCES devices(id) ON DELETE SET NULL,
  approved_at           TIMESTAMPTZ,
  revoked_at            TIMESTAMPTZ,
  -- Reserved for M2 ADR-0007 per-device X25519 keypair
  e2ee_public_key       BYTEA,
  last_seen_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS devices_account_ix ON devices(account_id, approval_status);

-- 6. Rotating device-bound refresh sessions with family reuse detection
CREATE TABLE IF NOT EXISTS refresh_sessions (
  id                 TEXT PRIMARY KEY,
  family_id          TEXT NOT NULL,
  account_id         TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  device_id          TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  token_hash         TEXT NOT NULL UNIQUE,
  expires_at         TIMESTAMPTZ NOT NULL,
  rotated_at         TIMESTAMPTZ,
  revoked_at         TIMESTAMPTZ,
  reuse_detected_at  TIMESTAMPTZ,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS refresh_sessions_family_ix ON refresh_sessions(family_id);
CREATE INDEX IF NOT EXISTS refresh_sessions_device_ix
  ON refresh_sessions(device_id) WHERE revoked_at IS NULL;

-- 7. Synced user tuning & onboarding preferences (M2 ADR-0007 E2EE blob reserved)
CREATE TABLE IF NOT EXISTS account_preferences (
  account_id          TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  ui_mode             TEXT NOT NULL DEFAULT 'simple' CHECK (ui_mode IN ('simple', 'advanced')),
  tuning_code         TEXT NOT NULL DEFAULT 'WH-TUNE-v1::PRE-ORIENT::DEP-BRIEF::HL-72H::DIV-50::CAP-4::MG-0::ESS-0::STL-0',
  alert_preset        TEXT NOT NULL DEFAULT 'important' CHECK (alert_preset IN ('emergencies', 'important', 'keep_me_posted')),
  alert_limit         INTEGER NOT NULL DEFAULT 5 CHECK (alert_limit BETWEEN 1 AND 10),
  quiet_enabled       BOOLEAN NOT NULL DEFAULT TRUE,
  quiet_start         TEXT NOT NULL DEFAULT '22:00',
  quiet_end           TEXT NOT NULL DEFAULT '07:00',
  city                TEXT NOT NULL DEFAULT 'nyc',
  selected_interests  TEXT[] NOT NULL DEFAULT '{}',
  onboarding_done_at  TIMESTAMPTZ,
  -- Reserved for M2 ADR-0007 opaque Yjs E2EE snapshot
  e2ee_envelope_ver   INTEGER,
  sync_blob_v2        BYTEA,
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 8. Security audit log (feeds T0 account-security alerts; zero secret/payload logging)
CREATE TABLE IF NOT EXISTS audit_events (
  id                 TEXT PRIMARY KEY,
  account_id         TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  device_id          TEXT REFERENCES devices(id) ON DELETE SET NULL,
  event_type         TEXT NOT NULL,
  ip_hash            TEXT,
  metadata           JSONB NOT NULL DEFAULT '{}',
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS audit_events_account_ix ON audit_events(account_id, created_at DESC);

-- Enable and FORCE Row-Level Security on every tenant table
ALTER TABLE accounts             ENABLE ROW LEVEL SECURITY;
ALTER TABLE accounts             FORCE ROW LEVEL SECURITY;
ALTER TABLE auth_identities      ENABLE ROW LEVEL SECURITY;
ALTER TABLE auth_identities      FORCE ROW LEVEL SECURITY;
ALTER TABLE passkey_credentials  ENABLE ROW LEVEL SECURITY;
ALTER TABLE passkey_credentials  FORCE ROW LEVEL SECURITY;
ALTER TABLE totp_factors         ENABLE ROW LEVEL SECURITY;
ALTER TABLE totp_factors         FORCE ROW LEVEL SECURITY;
ALTER TABLE devices              ENABLE ROW LEVEL SECURITY;
ALTER TABLE devices              FORCE ROW LEVEL SECURITY;
ALTER TABLE refresh_sessions     ENABLE ROW LEVEL SECURITY;
ALTER TABLE refresh_sessions     FORCE ROW LEVEL SECURITY;
ALTER TABLE account_preferences  ENABLE ROW LEVEL SECURITY;
ALTER TABLE account_preferences  FORCE ROW LEVEL SECURITY;
ALTER TABLE audit_events         ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_events         FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_accounts ON accounts;
CREATE POLICY tenant_accounts ON accounts
  USING (id = current_setting('app.current_account_id', true))
  WITH CHECK (id = current_setting('app.current_account_id', true));

DROP POLICY IF EXISTS tenant_auth_identities ON auth_identities;
CREATE POLICY tenant_auth_identities ON auth_identities
  USING (account_id = current_setting('app.current_account_id', true))
  WITH CHECK (account_id = current_setting('app.current_account_id', true));

DROP POLICY IF EXISTS tenant_passkeys ON passkey_credentials;
CREATE POLICY tenant_passkeys ON passkey_credentials
  USING (account_id = current_setting('app.current_account_id', true))
  WITH CHECK (account_id = current_setting('app.current_account_id', true));

DROP POLICY IF EXISTS tenant_totp ON totp_factors;
CREATE POLICY tenant_totp ON totp_factors
  USING (account_id = current_setting('app.current_account_id', true))
  WITH CHECK (account_id = current_setting('app.current_account_id', true));

DROP POLICY IF EXISTS tenant_devices ON devices;
CREATE POLICY tenant_devices ON devices
  USING (account_id = current_setting('app.current_account_id', true))
  WITH CHECK (account_id = current_setting('app.current_account_id', true));

DROP POLICY IF EXISTS tenant_refresh_sessions ON refresh_sessions;
CREATE POLICY tenant_refresh_sessions ON refresh_sessions
  USING (account_id = current_setting('app.current_account_id', true))
  WITH CHECK (account_id = current_setting('app.current_account_id', true));

DROP POLICY IF EXISTS tenant_preferences ON account_preferences;
CREATE POLICY tenant_preferences ON account_preferences
  USING (account_id = current_setting('app.current_account_id', true))
  WITH CHECK (account_id = current_setting('app.current_account_id', true));

DROP POLICY IF EXISTS tenant_audit ON audit_events;
CREATE POLICY tenant_audit ON audit_events
  USING (account_id = current_setting('app.current_account_id', true))
  WITH CHECK (account_id = current_setting('app.current_account_id', true));

-- Narrow SECURITY DEFINER pre-auth lookup helpers so widgethub_app never holds BYPASSRLS.
CREATE OR REPLACE FUNCTION auth_lookup_account_by_email(p_email CITEXT)
RETURNS TABLE(account_id TEXT, email_verified_at TIMESTAMPTZ, deletion_scheduled_for TIMESTAMPTZ)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT id, email_verified_at, deletion_scheduled_for
  FROM accounts
  WHERE email = p_email
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION auth_lookup_passkey(p_credential_id TEXT)
RETURNS TABLE(account_id TEXT, credential_id TEXT, public_key BYTEA, counter BIGINT, transports TEXT[])
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT account_id, credential_id, public_key, counter, transports
  FROM passkey_credentials
  WHERE credential_id = p_credential_id
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION auth_lookup_oauth_identity(p_provider TEXT, p_subject TEXT)
RETURNS TABLE(account_id TEXT, provider_email CITEXT, email_verified BOOLEAN)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT account_id, provider_email, email_verified
  FROM auth_identities
  WHERE provider = p_provider AND provider_subject = p_subject
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION auth_lookup_refresh_session(p_token_hash TEXT)
RETURNS TABLE(
  id TEXT,
  family_id TEXT,
  account_id TEXT,
  device_id TEXT,
  expires_at TIMESTAMPTZ,
  rotated_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT id, family_id, account_id, device_id, expires_at, rotated_at, revoked_at
  FROM refresh_sessions
  WHERE token_hash = p_token_hash
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION auth_lookup_account_by_email(CITEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION auth_lookup_passkey(TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION auth_lookup_oauth_identity(TEXT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION auth_lookup_refresh_session(TEXT) FROM PUBLIC;

-- Grant minimal DML privileges to the runtime non-DDL role when present.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'widgethub_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON
      accounts,
      auth_identities,
      passkey_credentials,
      totp_factors,
      devices,
      refresh_sessions,
      account_preferences,
      audit_events
    TO widgethub_app;
    GRANT EXECUTE ON FUNCTION auth_lookup_account_by_email(CITEXT) TO widgethub_app;
    GRANT EXECUTE ON FUNCTION auth_lookup_passkey(TEXT) TO widgethub_app;
    GRANT EXECUTE ON FUNCTION auth_lookup_oauth_identity(TEXT, TEXT) TO widgethub_app;
    GRANT EXECUTE ON FUNCTION auth_lookup_refresh_session(TEXT) TO widgethub_app;
  END IF;
END $$;
