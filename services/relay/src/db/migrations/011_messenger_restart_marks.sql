-- DayFlow Relay — Migration 011: using a permission to start messages again (ADR-0015, D-31, D-35).
-- Synapse asks the relay before it lets someone replace their identity keys, and reports afterwards
-- what became of it. The yes writes the audit entry, the mark for the other devices and the job for
-- the email in one transaction, so that a browser which is closed, or in the wrong hands, cannot
-- keep the warning from being sent. A refusal that Synapse reports ends the permission, whichever
-- of the two arrives first.
--
-- This number is below 013, which was applied earlier. It needs 007, 008 and 010, and nothing of 013.
--
-- The relay role reaches the tables through the functions below only. The two that Synapse's
-- questions lead to name the person by their Matrix name, as messenger_policy_facts does; the two
-- for the mark take the caller from app.current_account_id (messenger_me). All of them take the
-- lock of the account first.

-- The foreign keys lock accounts and devices against writes. See 007.
SET LOCAL lock_timeout = '5s';

ALTER TABLE messenger_reset_permissions ADD COLUMN IF NOT EXISTS used_at TIMESTAMPTZ;

-- A mark: messages of this account were started again, or may have been. The newest one counts.
-- Its ID is that of the permission. No foreign key to it: the permission goes with its device, and
-- the mark must stay.
CREATE TABLE IF NOT EXISTS messenger_restart_marks (
  id         TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  -- The DayFlow device that passed the identity check.
  device_id  TEXT REFERENCES devices(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS messenger_restart_marks_account_ix
  ON messenger_restart_marks(account_id, created_at DESC);

-- What each other device said to "Was that you?". An answer belongs to one mark, so a newer mark
-- asks everyone again.
CREATE TABLE IF NOT EXISTS messenger_restart_answers (
  mark_id     TEXT NOT NULL REFERENCES messenger_restart_marks(id) ON DELETE CASCADE,
  device_id   TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  answer      TEXT NOT NULL CHECK (answer IN ('me', 'not_me')),
  answered_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (mark_id, device_id)
);

-- One email for each permission that reached Synapse. `outcome` is null until Synapse reports;
-- the email then says that nobody can tell yet. `sent_as` is what the email said.
CREATE TABLE IF NOT EXISTS messenger_security_notices (
  id          TEXT PRIMARY KEY,
  account_id  TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  happened_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  outcome     TEXT CHECK (outcome IN ('replaced', 'refused')),
  due_at      TIMESTAMPTZ NOT NULL,
  attempts    INTEGER NOT NULL DEFAULT 0,
  sent_at     TIMESTAMPTZ,
  sent_as     TEXT CHECK (sent_as IN ('replaced', 'refused', 'unknown')),
  CHECK ((sent_at IS NULL) = (sent_as IS NULL))
);
CREATE INDEX IF NOT EXISTS messenger_security_notices_due_ix
  ON messenger_security_notices(due_at) WHERE sent_at IS NULL;

-- No policy and no grant. RLS is not forced, because the functions run as the table owner.
ALTER TABLE messenger_restart_marks ENABLE ROW LEVEL SECURITY;
ALTER TABLE messenger_restart_answers ENABLE ROW LEVEL SECURITY;
ALTER TABLE messenger_security_notices ENABLE ROW LEVEL SECURITY;

-- The newest permission of this person that is tied to this key, locked. Synapse knows people by
-- their Matrix name and the key by its value, and nothing else.
CREATE OR REPLACE FUNCTION messenger_lock_tied_permission(p_localpart TEXT, p_master_key TEXT)
RETURNS messenger_reset_permissions
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
DECLARE
  v_account    TEXT;
  v_permission messenger_reset_permissions%ROWTYPE;
BEGIN
  SELECT account_id INTO v_account FROM matrix_identities WHERE localpart = p_localpart;
  IF v_account IS NULL OR p_master_key IS NULL THEN
    RETURN NULL;
  END IF;
  PERFORM messenger_lock_account(v_account);
  SELECT * INTO v_permission
  FROM messenger_reset_permissions
  WHERE account_id = v_account AND master_key = p_master_key
  ORDER BY created_at DESC, id DESC
  LIMIT 1
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  RETURN v_permission;
END;
$$;

-- Synapse asks: may this person replace their identity keys with this one? Yes once, for a
-- permission that is tied to exactly this key, not ended and not expired, while its device is still
-- approved and the account may act. The yes is stored with its audit entry, its mark and the job
-- for its email before Synapse hears it.
CREATE OR REPLACE FUNCTION messenger_use_reset_permission(
  p_localpart  TEXT,
  p_master_key TEXT,
  p_audit_id   TEXT
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
DECLARE
  v_permission messenger_reset_permissions%ROWTYPE;
BEGIN
  v_permission := messenger_lock_tied_permission(p_localpart, p_master_key);
  IF v_permission.id IS NULL
    OR v_permission.state <> 'granted'
    OR v_permission.expires_at <= NOW()
    OR NOT EXISTS (
      SELECT 1
      FROM devices d
      JOIN accounts a ON a.id = d.account_id
      WHERE d.id = v_permission.device_id
        AND d.account_id = v_permission.account_id
        AND d.approval_status = 'approved'
        AND a.suspended_at IS NULL
        AND a.deletion_scheduled_for IS NULL
    )
  THEN
    RETURN FALSE;
  END IF;

  UPDATE messenger_reset_permissions SET state = 'used', used_at = NOW()
  WHERE id = v_permission.id;
  INSERT INTO audit_events (id, account_id, device_id, event_type, metadata)
  VALUES (p_audit_id, v_permission.account_id, v_permission.device_id, 'messenger.restarted',
          jsonb_build_object('method', v_permission.method));
  INSERT INTO messenger_restart_marks (id, account_id, device_id)
  VALUES (v_permission.id, v_permission.account_id, v_permission.device_id);
  -- If Synapse says nothing for a minute, the email says so.
  INSERT INTO messenger_security_notices (id, account_id, due_at)
  VALUES (v_permission.id, v_permission.account_id, NOW() + INTERVAL '60 seconds');
  RETURN TRUE;
END;
$$;

-- Synapse reports what became of the upload. False if no permission of this person is tied to this
-- key; otherwise true, also when the report changes nothing.
--
--   now       'replaced'              'refused'
--   tied      ignored                 voided: audit, email "refused", no mark
--   used      replaced: email is due  voided: mark removed, audit, email "refused" unless one went out
--   replaced  ignored                 ignored
--   voided    ignored                 ignored
--
-- The relay may take 3 seconds for its yes while the module gave up after 2 and refused (D-35). The
-- report then waits here for the lock and turns `used` into `voided`; or it comes first, and the
-- late question finds the permission voided.
CREATE OR REPLACE FUNCTION messenger_report_reset_outcome(
  p_localpart  TEXT,
  p_master_key TEXT,
  p_outcome    TEXT,
  p_audit_id   TEXT
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
DECLARE
  v_permission messenger_reset_permissions%ROWTYPE;
BEGIN
  IF p_outcome IS NULL OR p_outcome NOT IN ('replaced', 'refused') THEN
    RAISE EXCEPTION 'unknown outcome' USING ERRCODE = '22023';
  END IF;
  v_permission := messenger_lock_tied_permission(p_localpart, p_master_key);
  IF v_permission.id IS NULL THEN
    RETURN FALSE;
  END IF;

  IF p_outcome = 'replaced' AND v_permission.state = 'used' THEN
    UPDATE messenger_reset_permissions SET state = 'replaced' WHERE id = v_permission.id;
    UPDATE messenger_security_notices SET outcome = 'replaced', due_at = NOW()
    WHERE id = v_permission.id AND sent_at IS NULL;
  ELSIF p_outcome = 'refused' AND v_permission.state IN ('granted', 'used') THEN
    UPDATE messenger_reset_permissions SET state = 'voided' WHERE id = v_permission.id;
    DELETE FROM messenger_restart_marks WHERE id = v_permission.id;
    -- The time of the clock, not of the transaction's start: a refusal that waited for the yes
    -- began before it, and the security log must still show it after it.
    INSERT INTO audit_events (id, account_id, device_id, event_type, metadata, created_at)
    VALUES (p_audit_id, v_permission.account_id, v_permission.device_id,
            'messenger.restart_refused', jsonb_build_object('method', v_permission.method),
            clock_timestamp());
    INSERT INTO messenger_security_notices (id, account_id, outcome, due_at)
    VALUES (v_permission.id, v_permission.account_id, 'refused', NOW())
    ON CONFLICT (id) DO UPDATE SET outcome = 'refused', due_at = NOW()
    WHERE messenger_security_notices.sent_at IS NULL;
  END IF;
  RETURN TRUE;
END;
$$;

-- The newest mark of the caller's account, as one of its approved devices sees it. Null without a
-- mark, and for a device that is not an approved one of the account. `approvedBefore` says whether
-- this device was approved before the mark; only such a device is asked "Was that you?". Both times
-- are those of the database, so no clock of a browser takes part.
CREATE OR REPLACE FUNCTION messenger_restart_mark(p_device TEXT)
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
  SELECT jsonb_build_object(
    'markId', m.id,
    'at', messenger_epoch_ms(m.created_at),
    'deviceId', m.device_id,
    'byThisDevice', m.device_id IS NOT NULL AND m.device_id = d.id,
    'approvedBefore', d.approved_at IS NOT NULL AND d.approved_at < m.created_at,
    'answer', (
      SELECT a.answer FROM messenger_restart_answers a
      WHERE a.mark_id = m.id AND a.device_id = d.id
    )
  )
  FROM messenger_restart_marks m
  JOIN devices d
    ON d.id = p_device AND d.account_id = m.account_id AND d.approval_status = 'approved'
  WHERE m.account_id = messenger_me()
  ORDER BY m.created_at DESC, m.id DESC
  LIMIT 1;
$$;

-- One device answers the newest mark. Only a device that is asked may answer: approved before the
-- mark, and not the one that started again. The answer is the device's own and can be changed, also
-- from "not_me" to "me" ("It was me after all"). True if it was stored.
CREATE OR REPLACE FUNCTION messenger_answer_restart_mark(
  p_device TEXT,
  p_mark   TEXT,
  p_answer TEXT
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
  IF p_answer IS NULL OR p_answer NOT IN ('me', 'not_me') OR NOT EXISTS (
    SELECT 1
    FROM messenger_restart_marks m
    JOIN devices d
      ON d.id = p_device AND d.account_id = m.account_id AND d.approval_status = 'approved'
    WHERE m.id = p_mark
      AND m.account_id = v_me
      AND m.id = (
        SELECT n.id FROM messenger_restart_marks n
        WHERE n.account_id = v_me
        ORDER BY n.created_at DESC, n.id DESC
        LIMIT 1
      )
      AND d.approved_at < m.created_at
      AND m.device_id IS DISTINCT FROM d.id
  ) THEN
    RETURN FALSE;
  END IF;
  INSERT INTO messenger_restart_answers (mark_id, device_id, answer)
  VALUES (p_mark, p_device, p_answer)
  ON CONFLICT (mark_id, device_id) DO UPDATE
    SET answer = EXCLUDED.answer, answered_at = NOW()
    WHERE messenger_restart_answers.answer <> EXCLUDED.answer;
  RETURN TRUE;
END;
$$;

-- The emails that are due, each with what is known by now. Claiming one moves it into the future,
-- so a relay that crashes while sending tries again: an email may go out twice, never not at all.
-- The pauses grow from 1 minute to 1 hour, and the tries go on for 7 days.
CREATE OR REPLACE FUNCTION messenger_claim_security_notices(p_limit INTEGER)
RETURNS TABLE(id TEXT, email TEXT, kind TEXT, happened_at_ms BIGINT, attempts INTEGER)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
  WITH due AS (
    SELECT n.id
    FROM messenger_security_notices n
    WHERE n.sent_at IS NULL
      AND n.due_at <= NOW()
      AND n.happened_at > NOW() - INTERVAL '7 days'
    ORDER BY n.due_at, n.id
    LIMIT GREATEST(p_limit, 0)
    FOR UPDATE SKIP LOCKED
  ),
  claimed AS (
    UPDATE messenger_security_notices n
    SET attempts = n.attempts + 1,
        due_at = NOW() + LEAST(INTERVAL '1 minute' * POWER(2, LEAST(n.attempts, 10)),
                               INTERVAL '1 hour')
    FROM due
    WHERE n.id = due.id
    RETURNING n.id, n.account_id, n.outcome, n.happened_at, n.attempts
  )
  SELECT c.id, a.email, COALESCE(c.outcome, 'unknown'), messenger_epoch_ms(c.happened_at),
         c.attempts
  FROM claimed c
  JOIN accounts a ON a.id = c.account_id
  ORDER BY c.happened_at, c.id;
$$;

-- The email went out, and said this. A later outcome changes the mark and sends nothing more.
CREATE OR REPLACE FUNCTION messenger_finish_security_notice(p_id TEXT, p_kind TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
BEGIN
  UPDATE messenger_security_notices SET sent_at = NOW(), sent_as = p_kind
  WHERE id = p_id AND sent_at IS NULL;
  RETURN FOUND;
END;
$$;

DO $$
DECLARE
  c_helpers CONSTANT TEXT[] := ARRAY['messenger_lock_tied_permission'];
  c_relay CONSTANT TEXT[] := ARRAY[
    'messenger_use_reset_permission',
    'messenger_report_reset_outcome',
    'messenger_restart_mark',
    'messenger_answer_restart_mark',
    'messenger_claim_security_notices',
    'messenger_finish_security_notice'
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
