-- DayFlow Relay — Migration 009: reports about people, and the record of who opened them (ADR-0015).
-- A report holds messages that a person chose to show us, encrypted by the relay. It is the only
-- message content DayFlow has.
--
-- The relay role reaches these tables through the functions below only, as in 008. The one function
-- that returns a report writes the access record in the same transaction, so a failed record means no
-- report. This covers the admin pages. It cannot stop someone who holds the password of the relay
-- role: they could call the function and roll back.
--
-- Every function sets row_security = off, for the reason given in 008.

SET LOCAL lock_timeout = '5s';

-- No foreign keys to accounts, on purpose: a report must outlive an account that is deleted to
-- escape it, and also the account of the person who sent it.
CREATE TABLE IF NOT EXISTS messenger_reports (
  id                  TEXT PRIMARY KEY,
  reporter_account_id TEXT NOT NULL,
  -- Empty when the reported Matrix name belongs to no account.
  reported_account_id TEXT,
  category            TEXT NOT NULL
    CHECK (category IN ('child_safety', 'threat', 'sexual', 'harassment', 'spam', 'other')),
  message_count       INTEGER NOT NULL CHECK (message_count BETWEEN 1 AND 50),
  ciphertext          BYTEA NOT NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  closed_at           TIMESTAMPTZ,
  legal_hold_until    TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS messenger_reports_reporter_ix
  ON messenger_reports(reporter_account_id, created_at);

-- Only ever added to. No foreign key to the report, because the record outlives it.
CREATE TABLE IF NOT EXISTS messenger_report_access (
  id               BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  report_id        TEXT NOT NULL,
  admin_username   TEXT NOT NULL CHECK (admin_username <> ''),
  admin_session_id TEXT NOT NULL CHECK (admin_session_id <> ''),
  action           TEXT NOT NULL CHECK (action IN ('read', 'close', 'hold', 'release')),
  -- With a hold only. A very short hold would otherwise look like any other.
  hold_until       TIMESTAMPTZ,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK ((action = 'hold') = (hold_until IS NOT NULL))
);

-- No policy and no grant. RLS is not forced, because the functions run as the table owner.
ALTER TABLE messenger_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE messenger_report_access ENABLE ROW LEVEL SECURITY;

-- False when the person has reached the limit. Nothing says whether the reported name exists.
CREATE OR REPLACE FUNCTION messenger_submit_report(
  p_id                 TEXT,
  p_reported_localpart TEXT,
  p_category           TEXT,
  p_message_count      INTEGER,
  p_ciphertext         BYTEA,
  p_per_day            INTEGER
)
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
  IF (
    SELECT COUNT(*) FROM messenger_reports
    WHERE reporter_account_id = v_me AND created_at > NOW() - INTERVAL '1 day'
  ) >= COALESCE(p_per_day, 0) THEN
    RETURN FALSE;
  END IF;
  INSERT INTO messenger_reports (
    id, reporter_account_id, reported_account_id, category, message_count, ciphertext
  )
  VALUES (
    p_id,
    v_me,
    (SELECT account_id FROM matrix_identities WHERE localpart = p_reported_localpart),
    p_category,
    p_message_count,
    p_ciphertext
  );
  RETURN TRUE;
END;
$$;

CREATE OR REPLACE FUNCTION messenger_list_reports(
  p_is_closed BOOLEAN,
  p_limit     INTEGER,
  p_offset    INTEGER
)
RETURNS TABLE(
  id                  TEXT,
  reporter_account_id TEXT,
  reported_account_id TEXT,
  category            TEXT,
  message_count       INTEGER,
  created_at          TIMESTAMPTZ,
  closed_at           TIMESTAMPTZ,
  legal_hold_until    TIMESTAMPTZ
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
  SELECT r.id,
         r.reporter_account_id,
         r.reported_account_id,
         r.category,
         r.message_count,
         r.created_at,
         r.closed_at,
         r.legal_hold_until
  FROM messenger_reports r
  WHERE (r.closed_at IS NOT NULL) = p_is_closed
  ORDER BY (r.category = 'child_safety') DESC, r.created_at, r.id
  LIMIT LEAST(GREATEST(p_limit, 1), 100)
  OFFSET GREATEST(p_offset, 0);
$$;

-- The only way to a report. The row lock makes a purge wait, so that the record never names a report
-- that was already gone.
CREATE OR REPLACE FUNCTION messenger_read_report(p_id TEXT, p_admin TEXT, p_session TEXT)
RETURNS BYTEA
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
DECLARE
  v_ciphertext BYTEA;
BEGIN
  SELECT ciphertext INTO v_ciphertext FROM messenger_reports WHERE id = p_id FOR SHARE;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  INSERT INTO messenger_report_access (report_id, admin_username, admin_session_id, action)
  VALUES (p_id, p_admin, p_session, 'read');
  RETURN v_ciphertext;
END;
$$;

-- False when there is no such report, also when a purge has just deleted it.
CREATE OR REPLACE FUNCTION messenger_update_report(
  p_id         TEXT,
  p_action     TEXT,
  p_hold_until TIMESTAMPTZ,
  p_admin      TEXT,
  p_session    TEXT
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
BEGIN
  IF p_action IS NULL OR p_action NOT IN ('close', 'hold', 'release') THEN
    RAISE EXCEPTION 'invalid report action';
  END IF;
  -- A hold that has already ended would protect nothing, while the admin believes it does.
  IF p_action = 'hold' AND (p_hold_until IS NULL OR p_hold_until <= clock_timestamp()) THEN
    RAISE EXCEPTION 'a hold must end in the future';
  END IF;
  UPDATE messenger_reports
  SET closed_at = CASE WHEN p_action = 'close' THEN COALESCE(closed_at, NOW()) ELSE closed_at END,
      legal_hold_until = CASE p_action
        WHEN 'hold' THEN p_hold_until
        WHEN 'release' THEN NULL
        ELSE legal_hold_until
      END
  WHERE id = p_id;
  IF NOT FOUND THEN
    RETURN FALSE;
  END IF;
  INSERT INTO messenger_report_access (
    report_id, admin_username, admin_session_id, action, hold_until
  )
  VALUES (
    p_id, p_admin, p_session, p_action, CASE WHEN p_action = 'hold' THEN p_hold_until END
  );
  RETURN TRUE;
END;
$$;

-- If a hold is being set on a row, the deletion waits for it and then checks the row again. If the
-- deletion comes first, setting the hold returns false. So no hold is confirmed and then ignored.
CREATE OR REPLACE FUNCTION messenger_purge_reports(p_retention_days INTEGER)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
DECLARE
  v_count INTEGER;
BEGIN
  IF p_retention_days IS NULL OR p_retention_days < 180 THEN
    RAISE EXCEPTION 'retention below 180 days';
  END IF;
  DELETE FROM messenger_reports
  WHERE closed_at < NOW() - p_retention_days * INTERVAL '1 day'
    AND (legal_hold_until IS NULL OR legal_hold_until < NOW());
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

DO $$
DECLARE
  c_relay CONSTANT TEXT[] := ARRAY[
    'messenger_submit_report',
    'messenger_list_reports',
    'messenger_read_report',
    'messenger_update_report',
    'messenger_purge_reports'
  ];
  f RECORD;
BEGIN
  FOR f IN
    SELECT p.oid::regprocedure AS signature
    FROM pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace AND p.proname = ANY(c_relay)
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f.signature);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dayflow_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO dayflow_app', f.signature);
    END IF;
  END LOOP;
END;
$$;
