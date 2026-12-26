-- DayFlow Relay — Migration 017: what happens to messenger data at the end of its life (DF-173).
--
-- Deleting an account removes its rows here through foreign keys. The homeserver keeps its own copy
-- of the account, so the trigger below records, in the same transaction and by whatever path the
-- account is deleted, that the homeserver account has to be erased. The relay then asks Synapse's
-- policy module to do it, and keeps trying until it has.
--
-- Also the export of one person's messenger data, and content-free counts for monitoring.

SET LOCAL lock_timeout = '5s';

-- No foreign key: a row must outlive the account it came from. It holds the random name only.
CREATE TABLE IF NOT EXISTS messenger_erasures (
  localpart       TEXT PRIMARY KEY,
  version         BIGINT NOT NULL DEFAULT 1,
  attempts        INTEGER NOT NULL DEFAULT 0,
  next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS messenger_erasures_due_ix ON messenger_erasures(next_attempt_at);
-- No policy and no grant: the relay role reaches it through the functions below only.
ALTER TABLE messenger_erasures ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION messenger_on_identity_deleted()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
BEGIN
  INSERT INTO messenger_erasures (localpart) VALUES (OLD.localpart)
  ON CONFLICT (localpart) DO UPDATE
  SET version = messenger_erasures.version + 1, next_attempt_at = NOW();
  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS messenger_identity_deleted ON matrix_identities;
CREATE TRIGGER messenger_identity_deleted
  BEFORE DELETE ON matrix_identities
  FOR EACH ROW
  EXECUTE FUNCTION messenger_on_identity_deleted();

CREATE OR REPLACE FUNCTION messenger_claim_erasures(p_limit INTEGER, p_lease_ms INTEGER)
RETURNS TABLE(localpart TEXT, version BIGINT, attempts INTEGER)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
  WITH due AS (
    SELECT e.localpart FROM messenger_erasures e
    WHERE e.next_attempt_at <= NOW()
    ORDER BY e.next_attempt_at, e.localpart
    LIMIT p_limit
    FOR UPDATE SKIP LOCKED
  )
  UPDATE messenger_erasures e
  SET attempts = e.attempts + 1,
      next_attempt_at = NOW() + p_lease_ms * INTERVAL '1 millisecond'
  FROM due
  WHERE e.localpart = due.localpart
  RETURNING e.localpart, e.version, e.attempts;
$$;

-- An erased account has no sessions and is in no room, and it can never sign in again. Work queued
-- to act as it would fail for ever, so it goes too.
CREATE OR REPLACE FUNCTION messenger_complete_erasure(p_localpart TEXT, p_version BIGINT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
BEGIN
  DELETE FROM messenger_erasures WHERE localpart = p_localpart AND version = p_version;
  IF FOUND THEN
    DELETE FROM matrix_revocations WHERE localpart = p_localpart;
    DELETE FROM messenger_room_jobs WHERE actor_localpart = p_localpart;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION messenger_reschedule_erasure(
  p_localpart TEXT,
  p_version   BIGINT,
  p_delay_ms  INTEGER
)
RETURNS VOID
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
  UPDATE messenger_erasures
  SET next_attempt_at = NOW() + p_delay_ms * INTERVAL '1 millisecond'
  WHERE localpart = p_localpart AND version = p_version;
$$;

-- Everything the relay holds about the caller's messaging, as the caller is shown it. Blocks by
-- others and reports about the caller are not theirs to see. Reports they sent are, and stay sealed
-- here: the relay opens them.
CREATE OR REPLACE FUNCTION messenger_export()
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
  WITH me AS (SELECT messenger_me() AS id)
  SELECT jsonb_build_object(
    'matrixName', (SELECT i.localpart FROM matrix_identities i, me WHERE i.account_id = me.id),
    'profile', (
      SELECT jsonb_build_object(
        'ageBand', p.age_band,
        'displayName', p.display_name,
        'isReviewPending', p.review_since IS NOT NULL,
        'createdAt', p.created_at
      )
      FROM messaging_profiles p, me WHERE p.account_id = me.id
    ),
    'ageBandChanges', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'from', b.old_band, 'to', b.new_band,
        'byAdmin', b.admin_username IS NOT NULL, 'at', b.created_at
      ) ORDER BY b.id)
      FROM messaging_band_changes b, me WHERE b.account_id = me.id
    ), '[]'),
    'contacts', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'name', c.display_name, 'matrixName', c.localpart,
        'status', c.status, 'updatedAt', c.updated_at
      ))
      FROM messenger_list_contacts() c
    ), '[]'),
    'openInvites', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'kind', i.kind, 'createdAt', i.created_at, 'expiresAt', i.expires_at
      ))
      FROM messenger_list_invites() i
    ), '[]'),
    'blocks', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'name', b.display_name, 'matrixName', b.localpart, 'at', b.created_at
      ))
      FROM messenger_list_blocks() b
    ), '[]'),
    'reports', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', r.id, 'category', r.category, 'createdAt', r.created_at,
        'closedAt', r.closed_at, 'sealed', encode(r.ciphertext, 'base64')
      ) ORDER BY r.created_at)
      FROM messenger_reports r, me WHERE r.reporter_account_id = me.id
    ), '[]')
  );
$$;

-- Counts and ages only: nothing that names a person, a room or a report.
CREATE OR REPLACE FUNCTION messenger_health()
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
  SELECT jsonb_build_object(
    'people', (SELECT COUNT(*) FROM messaging_profiles),
    'matrixDevices', (SELECT COUNT(*) FROM matrix_devices),
    'ageReviews', (SELECT COUNT(*) FROM messaging_profiles WHERE review_since IS NOT NULL),
    'openReports', (SELECT COUNT(*) FROM messenger_reports WHERE closed_at IS NULL),
    'openChildSafetyReports', (
      SELECT COUNT(*) FROM messenger_reports WHERE closed_at IS NULL AND category = 'child_safety'
    ),
    'oldestOpenReportSeconds', (
      SELECT FLOOR(EXTRACT(EPOCH FROM NOW() - MIN(created_at)))::BIGINT
      FROM messenger_reports WHERE closed_at IS NULL
    ),
    'pendingRevocations', (SELECT COUNT(*) FROM matrix_revocations),
    'oldestRevocationSeconds', (
      SELECT FLOOR(EXTRACT(EPOCH FROM NOW() - MIN(created_at)))::BIGINT FROM matrix_revocations
    ),
    'pendingRoomJobs', (SELECT COUNT(*) FROM messenger_room_jobs),
    'pendingErasures', (SELECT COUNT(*) FROM messenger_erasures),
    'oldestErasureSeconds', (
      SELECT FLOOR(EXTRACT(EPOCH FROM NOW() - MIN(created_at)))::BIGINT FROM messenger_erasures
    )
  );
$$;

DO $$
DECLARE
  c_relay CONSTANT TEXT[] := ARRAY[
    'messenger_claim_erasures',
    'messenger_complete_erasure',
    'messenger_reschedule_erasure',
    'messenger_export',
    'messenger_health'
  ];
  f RECORD;
BEGIN
  FOR f IN
    SELECT p.oid::regprocedure AS signature, p.proname
    FROM pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace
      AND p.proname = ANY(c_relay || 'messenger_on_identity_deleted'::TEXT)
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f.signature);
    IF f.proname = ANY(c_relay)
      AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dayflow_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO dayflow_app', f.signature);
    END IF;
  END LOOP;
END;
$$;
