-- DayFlow Relay — Migration 007: Matrix sessions for the messenger (ADR-0015).
-- Matrix identifiers are random. Only these tables link them to an account, and the revocation
-- queue does not even do that.
--
-- Triggers record every revocation, so no code path can forget one: whatever ends a DayFlow session
-- deletes the mapping of its device, and deleting a mapping queues the Matrix session, all in the
-- same transaction. With the messenger off these tables stay empty and the triggers do nothing.

CREATE TABLE IF NOT EXISTS matrix_identities (
  account_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  localpart  TEXT NOT NULL UNIQUE CHECK (localpart ~ '^u[0-9a-f]{32}$'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- localpart is repeated here: a purge may delete the identity row first.
CREATE TABLE IF NOT EXISTS matrix_devices (
  device_id        TEXT PRIMARY KEY REFERENCES devices(id) ON DELETE CASCADE,
  account_id       TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  localpart        TEXT NOT NULL,
  matrix_device_id TEXT NOT NULL UNIQUE CHECK (matrix_device_id ~ '^[0-9a-f]{32}$'),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS matrix_devices_account_ix ON matrix_devices(account_id);

-- This table names no owner and has no foreign key: a row must outlive the account it came from.
CREATE TABLE IF NOT EXISTS matrix_revocations (
  id               BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  localpart        TEXT NOT NULL,
  matrix_device_id TEXT NOT NULL,
  version          BIGINT NOT NULL DEFAULT 1,
  attempts         INTEGER NOT NULL DEFAULT 0,
  next_attempt_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (localpart, matrix_device_id)
);
CREATE INDEX IF NOT EXISTS matrix_revocations_due_ix ON matrix_revocations(next_attempt_at);

ALTER TABLE matrix_identities ENABLE ROW LEVEL SECURITY;
ALTER TABLE matrix_identities FORCE ROW LEVEL SECURITY;
ALTER TABLE matrix_devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE matrix_devices FORCE ROW LEVEL SECURITY;
-- No policy and no grant: the relay role reaches the queue through the functions below only. RLS is
-- not forced, because those functions run as the table owner.
ALTER TABLE matrix_revocations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_matrix_identities ON matrix_identities;
CREATE POLICY tenant_matrix_identities ON matrix_identities
  USING (account_id = current_setting('app.current_account_id', true))
  WITH CHECK (account_id = current_setting('app.current_account_id', true));
DROP POLICY IF EXISTS tenant_matrix_devices ON matrix_devices;
CREATE POLICY tenant_matrix_devices ON matrix_devices
  USING (account_id = current_setting('app.current_account_id', true))
  WITH CHECK (account_id = current_setting('app.current_account_id', true));

CREATE OR REPLACE FUNCTION messenger_enqueue_revocation(p_localpart TEXT, p_matrix_device_id TEXT)
RETURNS VOID
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  INSERT INTO matrix_revocations (localpart, matrix_device_id)
  VALUES (p_localpart, p_matrix_device_id)
  ON CONFLICT (localpart, matrix_device_id) DO UPDATE
  SET version = matrix_revocations.version + 1, next_attempt_at = NOW();
$$;

CREATE OR REPLACE FUNCTION messenger_claim_revocations(p_limit INTEGER, p_lease_ms INTEGER)
RETURNS TABLE(id BIGINT, localpart TEXT, matrix_device_id TEXT, version BIGINT, attempts INTEGER)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  WITH due AS (
    SELECT r.id, r.next_attempt_at
    FROM matrix_revocations r
    WHERE r.next_attempt_at <= NOW()
    ORDER BY r.next_attempt_at, r.id
    LIMIT p_limit
    FOR UPDATE SKIP LOCKED
  ),
  claimed AS (
    UPDATE matrix_revocations r
    SET attempts = r.attempts + 1,
        next_attempt_at = NOW() + p_lease_ms * INTERVAL '1 millisecond'
    FROM due
    WHERE r.id = due.id
    RETURNING r.id, r.localpart, r.matrix_device_id, r.version, r.attempts,
              due.next_attempt_at AS was_due
  )
  -- RETURNING has no order of its own.
  SELECT c.id, c.localpart, c.matrix_device_id, c.version, c.attempts
  FROM claimed c
  ORDER BY c.was_due, c.id;
$$;

CREATE OR REPLACE FUNCTION messenger_complete_revocation(p_id BIGINT, p_version BIGINT)
RETURNS VOID
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  DELETE FROM matrix_revocations WHERE id = p_id AND version = p_version;
$$;

CREATE OR REPLACE FUNCTION messenger_reschedule_revocation(
  p_id       BIGINT,
  p_version  BIGINT,
  p_delay_ms INTEGER
)
RETURNS VOID
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  UPDATE matrix_revocations
  SET next_attempt_at = NOW() + p_delay_ms * INTERVAL '1 millisecond'
  WHERE id = p_id AND version = p_version;
$$;

CREATE OR REPLACE FUNCTION messenger_on_mapping_deleted()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  PERFORM messenger_enqueue_revocation(OLD.localpart, OLD.matrix_device_id);
  RETURN OLD;
END;
$$;

-- A sign-out locks refresh sessions and then the mapping. The next functions run before their
-- transaction reaches the refresh sessions, so they lock those first too. Otherwise a sign-out at
-- the same moment could deadlock with them.
CREATE OR REPLACE FUNCTION messenger_on_device_revoked()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  PERFORM 1 FROM refresh_sessions
  WHERE device_id = NEW.id AND revoked_at IS NULL
  FOR NO KEY UPDATE;
  DELETE FROM matrix_devices WHERE device_id = NEW.id;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION messenger_on_refresh_revoked()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  DELETE FROM matrix_devices WHERE device_id = NEW.device_id;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION messenger_on_account_closed()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  PERFORM 1 FROM refresh_sessions
  WHERE account_id = NEW.id AND revoked_at IS NULL
  FOR NO KEY UPDATE;
  DELETE FROM matrix_devices WHERE account_id = NEW.id;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS messenger_mapping_deleted ON matrix_devices;
CREATE TRIGGER messenger_mapping_deleted
  BEFORE DELETE ON matrix_devices
  FOR EACH ROW
  EXECUTE FUNCTION messenger_on_mapping_deleted();

DROP TRIGGER IF EXISTS messenger_device_revoked ON devices;
CREATE TRIGGER messenger_device_revoked
  AFTER UPDATE OF approval_status ON devices
  FOR EACH ROW
  WHEN (NEW.approval_status = 'revoked' AND OLD.approval_status <> 'revoked')
  EXECUTE FUNCTION messenger_on_device_revoked();

DROP TRIGGER IF EXISTS messenger_refresh_revoked ON refresh_sessions;
CREATE TRIGGER messenger_refresh_revoked
  AFTER UPDATE OF revoked_at ON refresh_sessions
  FOR EACH ROW
  WHEN (OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL)
  EXECUTE FUNCTION messenger_on_refresh_revoked();

DROP TRIGGER IF EXISTS messenger_account_closed ON accounts;
CREATE TRIGGER messenger_account_closed
  AFTER UPDATE OF suspended_at, deletion_scheduled_for ON accounts
  FOR EACH ROW
  WHEN (NEW.suspended_at IS NOT NULL OR NEW.deletion_scheduled_for IS NOT NULL)
  EXECUTE FUNCTION messenger_on_account_closed();

REVOKE ALL ON FUNCTION messenger_enqueue_revocation(TEXT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION messenger_claim_revocations(INTEGER, INTEGER) FROM PUBLIC;
REVOKE ALL ON FUNCTION messenger_complete_revocation(BIGINT, BIGINT) FROM PUBLIC;
REVOKE ALL ON FUNCTION messenger_reschedule_revocation(BIGINT, BIGINT, INTEGER) FROM PUBLIC;
REVOKE ALL ON FUNCTION messenger_on_mapping_deleted() FROM PUBLIC;
REVOKE ALL ON FUNCTION messenger_on_device_revoked() FROM PUBLIC;
REVOKE ALL ON FUNCTION messenger_on_refresh_revoked() FROM PUBLIC;
REVOKE ALL ON FUNCTION messenger_on_account_closed() FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dayflow_app') THEN
    GRANT SELECT, INSERT, DELETE ON matrix_identities, matrix_devices TO dayflow_app;
    GRANT EXECUTE ON FUNCTION messenger_enqueue_revocation(TEXT, TEXT) TO dayflow_app;
    GRANT EXECUTE ON FUNCTION messenger_claim_revocations(INTEGER, INTEGER) TO dayflow_app;
    GRANT EXECUTE ON FUNCTION messenger_complete_revocation(BIGINT, BIGINT) TO dayflow_app;
    GRANT EXECUTE ON FUNCTION messenger_reschedule_revocation(BIGINT, BIGINT, INTEGER) TO dayflow_app;
  END IF;
END $$;
