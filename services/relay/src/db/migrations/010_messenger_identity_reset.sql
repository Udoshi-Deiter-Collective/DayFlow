-- DayFlow Relay — Migration 010: permissions to start messages again (ADR-0015).
-- Someone who lost every device and the recovery key replaces their identity keys. Synapse allows
-- that only with a permission from the relay: for one account, for one public identity key, once,
-- for 10 minutes. The relay gives one after a fresh identity check.
--
-- This number is below 013, which was applied earlier. Nothing here needs 013, and 013 needs nothing
-- from here, so both orders work. It needs 007 and 008.
--
-- The relay role reaches the table through the functions below only, as in 008 and 009. They take
-- the caller from app.current_account_id (messenger_me), never from an argument, set
-- row_security = off for the reason given in 008, and take the lock of the account first.

-- The foreign keys lock accounts and devices against writes. See 007.
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS messenger_reset_permissions (
  id         TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  -- The DayFlow device that passed the identity check. Only it may tie the permission to a key.
  device_id  TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  method     TEXT NOT NULL CHECK (method IN ('passkey', 'totp', 'email')),
  -- granted: may be tied and used. used: Synapse was told yes. replaced: Synapse reported that the
  -- keys were replaced. voided: ended, for good.
  state      TEXT NOT NULL DEFAULT 'granted'
    CHECK (state IN ('granted', 'used', 'replaced', 'voided')),
  -- The new public identity key, unpadded base64 of 32 bytes. Set once.
  master_key TEXT CHECK (master_key ~ '^[A-Za-z0-9+/]{43}$'),
  tied_at    TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  CHECK ((master_key IS NULL) = (tied_at IS NULL)),
  CHECK (state IN ('granted', 'voided') OR master_key IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS messenger_reset_permissions_account_ix
  ON messenger_reset_permissions(account_id, created_at);

-- No policy and no grant. RLS is not forced, because the functions run as the table owner.
ALTER TABLE messenger_reset_permissions ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION messenger_epoch_ms(p_at TIMESTAMPTZ)
RETURNS BIGINT
LANGUAGE sql
IMMUTABLE
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
  SELECT FLOOR(EXTRACT(EPOCH FROM p_at) * 1000)::BIGINT;
$$;

-- Everything that decides which proof counts, from one snapshot. Null if the sign-in is unknown.
-- A loss is a passkey removed, or a confirmed authenticator removed or replaced, by the person or by
-- an administrator. A setup that was started and never finished is none.
CREATE OR REPLACE FUNCTION messenger_factor_facts(p_family TEXT)
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
  SELECT jsonb_build_object(
    'now', messenger_epoch_ms(NOW()),
    'sessionStartedAt', messenger_epoch_ms(f.started_at),
    'passkeys', COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object('id', p.credential_id, 'createdAt', messenger_epoch_ms(p.created_at))
        ORDER BY p.created_at, p.id
      )
      FROM passkey_credentials p WHERE p.account_id = a.id
    ), '[]'::jsonb),
    'totpVerifiedAt', (
      SELECT messenger_epoch_ms(t.verified_at) FROM totp_factors t WHERE t.account_id = a.id
    ),
    -- An address cannot be changed today. One that was confirmed later than the account was made
    -- counts as added then; one that came with the account counts as always there.
    'emailSince', CASE
      WHEN a.email_verified_at IS NULL THEN NULL
      WHEN a.email_verified_at > a.created_at + INTERVAL '1 minute'
        THEN messenger_epoch_ms(a.email_verified_at)
      ELSE 0
    END,
    'lostFactors', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('method', l.method, 'at', messenger_epoch_ms(l.at)))
      FROM (
        SELECT CASE e.event_type WHEN 'passkey.removed' THEN 'passkey' ELSE 'totp' END AS method,
               e.created_at AS at
        FROM audit_events e
        WHERE e.account_id = a.id
          AND e.event_type IN ('passkey.removed', 'totp.disabled', 'totp.replaced')
          AND e.created_at > NOW() - INTERVAL '2 days'
        UNION ALL
        SELECT CASE g.action WHEN 'user.passkey_removed' THEN 'passkey' ELSE 'totp' END,
               g.created_at
        FROM admin_audit_log g
        WHERE g.created_at > NOW() - INTERVAL '2 days'
          AND ((g.action = 'user.totp_reset' AND g.target_id = a.id)
            OR (g.action = 'user.passkey_removed' AND g.details ->> 'accountId' = a.id))
      ) l
    ), '[]'::jsonb)
  )
  FROM accounts a
  CROSS JOIN LATERAL (
    SELECT MIN(s.created_at) AS started_at
    FROM refresh_sessions s
    WHERE s.account_id = a.id AND s.family_id = p_family
  ) f
  WHERE a.id = messenger_me() AND f.started_at IS NOT NULL;
$$;

-- When the permission ends, or null if the device is not an approved one of this account, or the
-- account is suspended or about to be deleted. Earlier permissions that were not used end here.
CREATE OR REPLACE FUNCTION messenger_grant_reset_permission(
  p_id     TEXT,
  p_device TEXT,
  p_method TEXT
)
RETURNS TIMESTAMPTZ
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
DECLARE
  v_me      TEXT := messenger_me();
  v_expires TIMESTAMPTZ;
BEGIN
  PERFORM messenger_lock_account(v_me);
  IF NOT EXISTS (
    SELECT 1
    FROM devices d
    JOIN accounts a ON a.id = d.account_id
    WHERE d.id = p_device
      AND d.account_id = v_me
      AND d.approval_status = 'approved'
      AND a.suspended_at IS NULL
      AND a.deletion_scheduled_for IS NULL
  ) THEN
    RETURN NULL;
  END IF;
  UPDATE messenger_reset_permissions
  SET state = 'voided'
  WHERE account_id = v_me AND state = 'granted';
  INSERT INTO messenger_reset_permissions (id, account_id, device_id, method, expires_at)
  VALUES (p_id, v_me, p_device, p_method, NOW() + INTERVAL '10 minutes')
  RETURNING expires_at INTO v_expires;
  RETURN v_expires;
END;
$$;

-- Ties a permission to the new public identity key, once. The same key from the same device again
-- answers the same and changes nothing, because the answer to the first try can be lost. Null for
-- every refusal: unknown, of another account or device, ended, expired, or tied to another key.
CREATE OR REPLACE FUNCTION messenger_tie_reset_permission(
  p_id         TEXT,
  p_device     TEXT,
  p_master_key TEXT
)
RETURNS TIMESTAMPTZ
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
DECLARE
  v_me         TEXT := messenger_me();
  v_permission messenger_reset_permissions%ROWTYPE;
BEGIN
  PERFORM messenger_lock_account(v_me);
  SELECT * INTO v_permission
  FROM messenger_reset_permissions
  WHERE id = p_id AND account_id = v_me
  FOR UPDATE;
  IF NOT FOUND
    OR p_master_key IS NULL
    OR v_permission.device_id <> p_device
    OR v_permission.state <> 'granted'
    OR v_permission.expires_at <= NOW()
    OR v_permission.master_key <> p_master_key
  THEN
    RETURN NULL;
  END IF;
  IF v_permission.master_key IS NULL THEN
    UPDATE messenger_reset_permissions
    SET master_key = p_master_key, tied_at = NOW()
    WHERE id = p_id;
  END IF;
  RETURN v_permission.expires_at;
END;
$$;

-- Ends a permission that was not used. False if there is none of this account that could end.
CREATE OR REPLACE FUNCTION messenger_void_reset_permission(p_id TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
DECLARE
  v_me TEXT := messenger_me();
BEGIN
  PERFORM messenger_lock_account(v_me);
  UPDATE messenger_reset_permissions
  SET state = 'voided'
  WHERE id = p_id AND account_id = v_me AND state = 'granted';
  RETURN FOUND;
END;
$$;

DO $$
DECLARE
  c_helpers CONSTANT TEXT[] := ARRAY['messenger_epoch_ms'];
  c_relay CONSTANT TEXT[] := ARRAY[
    'messenger_factor_facts',
    'messenger_grant_reset_permission',
    'messenger_tie_reset_permission',
    'messenger_void_reset_permission'
  ];
  f RECORD;
BEGIN
  FOR f IN
    SELECT p.oid::regprocedure AS signature, p.proname
    FROM pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace AND p.proname = ANY(c_helpers || c_relay)
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f.signature);
    IF f.proname = ANY(c_relay)
      AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dayflow_app')
    THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO dayflow_app', f.signature);
    END IF;
  END LOOP;
END;
$$;
