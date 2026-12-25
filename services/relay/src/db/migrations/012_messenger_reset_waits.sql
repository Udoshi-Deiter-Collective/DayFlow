-- DayFlow Relay — Migration 012: the wait before a weaker proof counts (ADR-0015, D-40, D-41, D-44),
-- and the permission for an interrupted first setup (D-46).
-- An account with nothing stronger than email, and a person whose strongest factor is lost, begin
-- with 24 hours of waiting. The owner hears of it by email first and can stop it. A wait is no
-- proof: after it the person proves the weaker factor again, and only that gives a permission.
--
-- This number is below 013, which was applied earlier. It needs 007, 008, 010 and 011, and nothing
-- of 013.
--
-- The relay role reaches the tables through the functions below only, as in 010 and 011. All times
-- are those of the database, and every function takes the lock of the account first. Whether a wait
-- still holds is decided anew at every reading and every use, from what the tables say then: an
-- event alone never keeps it alive.

-- The foreign keys lock accounts and devices against writes. See 007.
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS messenger_reset_waits (
  id              TEXT PRIMARY KEY,
  account_id      TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  -- The DayFlow device that started it. Only it is shown the end once.
  device_id       TEXT REFERENCES devices(id) ON DELETE SET NULL,
  -- The proof that counts when the wait is over.
  method          TEXT NOT NULL CHECK (method IN ('totp', 'email')),
  -- The factors the person said they lost, strongest first.
  lost            TEXT[] NOT NULL DEFAULT '{}' CHECK (lost <@ ARRAY['passkey', 'totp']),
  step            SMALLINT NOT NULL CHECK (step IN (1, 2)),
  steps           SMALLINT NOT NULL CHECK (steps IN (1, 2)),
  -- The wait before it, for a second step.
  previous_id     TEXT REFERENCES messenger_reset_waits(id) ON DELETE SET NULL,
  -- How many of the 3 starts in 30 days it takes: 2 for the first of two steps, which keeps one for
  -- the second, and 0 for that second one.
  weight          SMALLINT NOT NULL CHECK (weight IN (0, 1, 2)),
  -- announcing: the email is on its way, nothing has begun. waiting: begun; it is ready once
  -- ends_at has passed. over: ended, for the reason. failed: the email went out and no wait began.
  state           TEXT NOT NULL DEFAULT 'announcing'
    CHECK (state IN ('announcing', 'waiting', 'over', 'failed')),
  reason          TEXT CHECK (reason IN
    ('stopped', 'factor_changed', 'account', 'stronger_used', 'expired', 'continued')),
  -- HMAC of the token in the email. Whoever holds the token can stop the wait, and nothing else.
  stop_token_hash TEXT NOT NULL UNIQUE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- Set when the mail server has taken the email. From then on the start counts towards the 3.
  counted_at      TIMESTAMPTZ,
  started_at      TIMESTAMPTZ,
  ends_at         TIMESTAMPTZ,
  usable_until    TIMESTAMPTZ,
  ended_at        TIMESTAMPTZ,
  -- The device that started it has seen that it is over.
  shown_at        TIMESTAMPTZ,
  CHECK (step <= steps),
  CHECK ((state = 'over') = (reason IS NOT NULL)),
  CHECK ((started_at IS NULL) = (ends_at IS NULL) AND (started_at IS NULL) = (usable_until IS NULL)),
  CHECK (state <> 'waiting' OR started_at IS NOT NULL),
  CHECK (state NOT IN ('announcing', 'failed') OR started_at IS NULL)
);
CREATE INDEX IF NOT EXISTS messenger_reset_waits_account_ix
  ON messenger_reset_waits(account_id, created_at DESC);
-- One wait per account, and one start at a time.
CREATE UNIQUE INDEX IF NOT EXISTS messenger_reset_waits_waiting_ux
  ON messenger_reset_waits(account_id) WHERE state = 'waiting';
CREATE UNIQUE INDEX IF NOT EXISTS messenger_reset_waits_announcing_ux
  ON messenger_reset_waits(account_id) WHERE state = 'announcing';

-- The wait a permission rests on, and what it may be used for. `first_setup_only` is allowed only
-- while Synapse's records show that there never was a recovery setup.
ALTER TABLE messenger_reset_permissions
  ADD COLUMN IF NOT EXISTS wait_id TEXT REFERENCES messenger_reset_waits(id) ON DELETE CASCADE;
ALTER TABLE messenger_reset_permissions
  ADD COLUMN IF NOT EXISTS scope TEXT NOT NULL DEFAULT 'any'
    CHECK (scope IN ('any', 'first_setup_only'));
CREATE INDEX IF NOT EXISTS messenger_reset_permissions_wait_ix
  ON messenger_reset_permissions(wait_id) WHERE wait_id IS NOT NULL;

-- A device whose claim of an interrupted first setup was refused. The app then knows that this was
-- no outage, and offers the normal way.
CREATE TABLE IF NOT EXISTS messenger_reset_first_setup_refusals (
  device_id  TEXT PRIMARY KEY REFERENCES devices(id) ON DELETE CASCADE,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  refused_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- No policy and no grant. RLS is not forced, because the functions run as the table owner.
ALTER TABLE messenger_reset_waits ENABLE ROW LEVEL SECURITY;
ALTER TABLE messenger_reset_first_setup_refusals ENABLE ROW LEVEL SECURITY;

-- Whether a passkey, an authenticator or the address was added, removed or replaced since then.
-- A change that was undone still counts: the removal leaves its event.
CREATE OR REPLACE FUNCTION messenger_factors_changed(p_account TEXT, p_since TIMESTAMPTZ)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
  SELECT EXISTS (
      SELECT 1 FROM passkey_credentials p WHERE p.account_id = p_account AND p.created_at >= p_since
    ) OR EXISTS (
      SELECT 1 FROM totp_factors t WHERE t.account_id = p_account AND t.verified_at >= p_since
    ) OR EXISTS (
      SELECT 1 FROM accounts a WHERE a.id = p_account AND a.email_verified_at >= p_since
    ) OR EXISTS (
      SELECT 1 FROM audit_events e
      WHERE e.account_id = p_account
        AND e.event_type IN ('passkey.added', 'passkey.removed', 'totp.disabled', 'totp.replaced')
        AND e.created_at >= p_since
    ) OR EXISTS (
      SELECT 1 FROM admin_audit_log g
      WHERE g.created_at >= p_since
        AND ((g.action IN ('user.totp_reset', 'user.force_verified') AND g.target_id = p_account)
          OR (g.action = 'user.passkey_removed' AND g.details ->> 'accountId' = p_account))
    );
$$;

-- Whether the account is suspended or due for deletion, or was since then. A deletion that was
-- cancelled, and a suspension that was lifted, leave their events.
CREATE OR REPLACE FUNCTION messenger_account_stopped(p_account TEXT, p_since TIMESTAMPTZ)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
  SELECT NOT EXISTS (
      SELECT 1 FROM accounts a
      WHERE a.id = p_account AND a.suspended_at IS NULL AND a.deletion_scheduled_for IS NULL
    ) OR EXISTS (
      SELECT 1 FROM audit_events e
      WHERE e.account_id = p_account
        AND e.event_type = 'account.deletion_requested'
        AND e.created_at >= p_since
    ) OR EXISTS (
      SELECT 1 FROM admin_audit_log g
      WHERE g.created_at >= p_since
        AND g.action IN ('user.suspended', 'user.deletion_schedule')
        AND g.target_id = p_account
    );
$$;

-- Until when a wait that is over can be used: 7 days, and only 24 hours more from the first use
-- whose outcome is "replaced" or not known. A certain refusal does not shorten it.
CREATE OR REPLACE FUNCTION messenger_wait_usable_until(p_wait TEXT)
RETURNS TIMESTAMPTZ
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
  SELECT LEAST(w.usable_until, (
    SELECT MIN(p.used_at) + INTERVAL '24 hours'
    FROM messenger_reset_permissions p
    WHERE p.wait_id = w.id AND p.state IN ('used', 'replaced')
  ))
  FROM messenger_reset_waits w WHERE w.id = p_wait;
$$;

-- Ends a wait, with its entry in the security log. Permissions that rest on it and were not used
-- end with it. The caller holds the lock of the account.
CREATE OR REPLACE FUNCTION messenger_end_reset_wait(p_wait TEXT, p_reason TEXT, p_device TEXT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
DECLARE
  v_wait messenger_reset_waits%ROWTYPE;
BEGIN
  UPDATE messenger_reset_waits
  SET state = 'over', reason = p_reason, ended_at = NOW()
  WHERE id = p_wait AND state = 'waiting'
  RETURNING * INTO v_wait;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  UPDATE messenger_reset_permissions SET state = 'voided'
  WHERE wait_id = p_wait AND state = 'granted';
  IF p_reason = 'stopped' THEN
    INSERT INTO audit_events (id, account_id, device_id, event_type, metadata)
    VALUES (gen_random_uuid()::text, v_wait.account_id, p_device, 'messenger.wait_stopped',
            jsonb_build_object('by', CASE WHEN p_device IS NULL THEN 'link' ELSE 'device' END));
  ELSE
    INSERT INTO audit_events (id, account_id, device_id, event_type, metadata)
    VALUES (gen_random_uuid()::text, v_wait.account_id, NULL, 'messenger.wait_ended',
            jsonb_build_object('reason', p_reason));
  END IF;
END;
$$;

-- Brings the waits of an account up to date: a start that never began is dropped after 30 seconds,
-- and a wait ends if the account may not act, a factor changed since the row was made (not only
-- since the wait began: up to 10 seconds of sending lie between), or its time is over. The caller
-- holds the lock of the account.
CREATE OR REPLACE FUNCTION messenger_settle_reset_waits(p_account TEXT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
DECLARE
  v_wait   messenger_reset_waits%ROWTYPE;
  v_reason TEXT;
BEGIN
  DELETE FROM messenger_reset_waits
  WHERE account_id = p_account AND state = 'announcing'
    AND created_at <= NOW() - INTERVAL '30 seconds';
  SELECT * INTO v_wait FROM messenger_reset_waits
  WHERE account_id = p_account AND state = 'waiting'
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  v_reason := CASE
    WHEN messenger_account_stopped(p_account, v_wait.created_at) THEN 'account'
    WHEN messenger_factors_changed(p_account, v_wait.created_at) THEN 'factor_changed'
    WHEN NOW() >= messenger_wait_usable_until(v_wait.id) THEN 'expired'
  END;
  IF v_reason IS NOT NULL THEN
    PERFORM messenger_end_reset_wait(v_wait.id, v_reason, NULL);
  END IF;
END;
$$;

-- Whether this is an approved device of an account that may act.
CREATE OR REPLACE FUNCTION messenger_device_may_act(p_account TEXT, p_device TEXT)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM devices d
    JOIN accounts a ON a.id = d.account_id
    WHERE d.id = p_device
      AND d.account_id = p_account
      AND d.approval_status = 'approved'
      AND a.suspended_at IS NULL
      AND a.deletion_scheduled_for IS NULL
  );
$$;

-- A wait as an approved device of the account is told of it. `used` is true if a permission of
-- this wait reached Synapse and its outcome is "replaced" or not known.
CREATE OR REPLACE FUNCTION messenger_reset_wait_json(p_wait TEXT, p_device TEXT)
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
  SELECT jsonb_build_object(
    'id', w.id,
    'state', CASE
      WHEN w.state = 'over' THEN 'over'
      WHEN NOW() >= w.ends_at THEN 'ready'
      ELSE 'waiting'
    END,
    'method', w.method,
    'lost', to_jsonb(w.lost),
    'step', jsonb_build_object('at', w.step, 'of', w.steps),
    'startedAt', messenger_epoch_ms(w.started_at),
    'endsAt', messenger_epoch_ms(w.ends_at),
    'usableUntil', messenger_epoch_ms(messenger_wait_usable_until(w.id)),
    'earliestAt', messenger_epoch_ms(w.ends_at + (w.steps - w.step) * INTERVAL '24 hours'),
    'startedHere', w.device_id IS NOT NULL AND w.device_id = p_device,
    'used', EXISTS (
      SELECT 1 FROM messenger_reset_permissions p
      WHERE p.wait_id = w.id AND p.state IN ('used', 'replaced')
    ),
    'reason', w.reason
  )
  FROM messenger_reset_waits w WHERE w.id = p_wait;
$$;

-- What a device of the caller's account is told: the time, the starts of the last 30 days that
-- count, the wait, and whether a claimed first setup of this device was refused. `wait` is null,
-- "starting" while the first email is on its way, a wait that runs or is ready for every approved
-- device, or one that is over, for the device that started it, until it has seen that, another
-- wait began or messages were started again.
CREATE OR REPLACE FUNCTION messenger_reset_wait_overview(p_device TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
DECLARE
  v_me     TEXT := messenger_me();
  v_wait   JSONB;
  v_newest messenger_reset_waits%ROWTYPE;
BEGIN
  PERFORM messenger_lock_account(v_me);
  PERFORM messenger_settle_reset_waits(v_me);
  IF EXISTS (
    SELECT 1 FROM devices d
    WHERE d.id = p_device AND d.account_id = v_me AND d.approval_status = 'approved'
  ) THEN
    SELECT * INTO v_newest FROM messenger_reset_waits
    WHERE account_id = v_me AND state IN ('announcing', 'waiting', 'over')
    ORDER BY (state = 'announcing') DESC, (state = 'waiting') DESC, created_at DESC, id DESC
    LIMIT 1;
    IF v_newest.state = 'announcing' THEN
      v_wait := jsonb_build_object('state', 'starting');
    ELSIF v_newest.state = 'waiting' THEN
      v_wait := messenger_reset_wait_json(v_newest.id, p_device);
    ELSIF v_newest.state = 'over'
      AND v_newest.device_id = p_device
      AND v_newest.shown_at IS NULL
      AND NOT EXISTS (
        SELECT 1 FROM messenger_reset_permissions p
        WHERE p.account_id = v_me AND p.state = 'replaced' AND p.used_at >= v_newest.created_at
      )
    THEN
      v_wait := messenger_reset_wait_json(v_newest.id, p_device);
    END IF;
  END IF;
  RETURN jsonb_build_object(
    'now', messenger_epoch_ms(NOW()),
    'starts', COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object('at', messenger_epoch_ms(w.counted_at), 'weight', w.weight)
        ORDER BY w.counted_at, w.id
      )
      FROM messenger_reset_waits w
      WHERE w.account_id = v_me AND w.weight > 0
        AND w.counted_at > NOW() - INTERVAL '30 days'
    ), '[]'::jsonb),
    'wait', v_wait,
    'firstSetupRefused', EXISTS (
      SELECT 1 FROM messenger_reset_first_setup_refusals r
      WHERE r.device_id = p_device AND r.account_id = v_me
    )
  );
END;
$$;

-- The first half of a start: a row that is no wait yet. The relay then sends the email, and only
-- messenger_begin_reset_wait makes a wait of it.
--   created  the row is there
--   exists   a wait runs, is ready or is being started; nothing changed
--   limit    not enough of the 3 starts in 30 days are free
--   refused  the device or the account may not act, or the wait to continue is not ready
-- A second step (p_previous) can only follow that wait while it is ready.
CREATE OR REPLACE FUNCTION messenger_create_reset_wait(
  p_id         TEXT,
  p_device     TEXT,
  p_method     TEXT,
  p_lost       TEXT[],
  p_steps      INTEGER,
  p_previous   TEXT,
  p_token_hash TEXT
)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
DECLARE
  v_me       TEXT := messenger_me();
  v_previous messenger_reset_waits%ROWTYPE;
  v_weight   INTEGER;
  v_taken    INTEGER;
BEGIN
  PERFORM messenger_lock_account(v_me);
  PERFORM messenger_settle_reset_waits(v_me);
  IF NOT messenger_device_may_act(v_me, p_device) OR p_steps NOT IN (1, 2) THEN
    RETURN 'refused';
  END IF;
  IF EXISTS (
    SELECT 1 FROM messenger_reset_waits WHERE account_id = v_me AND state = 'announcing'
  ) THEN
    RETURN 'exists';
  END IF;
  SELECT * INTO v_previous FROM messenger_reset_waits
  WHERE account_id = v_me AND state = 'waiting';
  IF p_previous IS NULL THEN
    IF v_previous.id IS NOT NULL THEN
      RETURN 'exists';
    END IF;
    v_weight := p_steps;
  ELSE
    IF v_previous.id IS NULL OR v_previous.id <> p_previous OR NOW() < v_previous.ends_at
      OR v_previous.step <> 1 OR p_steps <> 2
    THEN
      RETURN CASE WHEN v_previous.id IS NULL THEN 'refused' ELSE 'exists' END;
    END IF;
    -- The first of two steps has kept this start free.
    v_weight := CASE WHEN v_previous.steps = 2 THEN 0 ELSE 1 END;
  END IF;
  SELECT COALESCE(SUM(weight), 0) INTO v_taken FROM messenger_reset_waits
  WHERE account_id = v_me AND counted_at > NOW() - INTERVAL '30 days';
  IF v_taken + v_weight > 3 THEN
    RETURN 'limit';
  END IF;
  INSERT INTO messenger_reset_waits
    (id, account_id, device_id, method, lost, step, steps, previous_id, weight, stop_token_hash)
  VALUES (p_id, v_me, p_device, p_method, p_lost, CASE WHEN p_previous IS NULL THEN 1 ELSE 2 END,
          p_steps, p_previous, v_weight, p_token_hash);
  RETURN 'created';
END;
$$;

-- The second half: the mail server has taken the email, so the wait begins now. Under the lock the
-- facts are read again.
--   begun    the times are set
--   refused  the email is out, so the start counts, but no wait began: a factor or the address
--            changed since the row was made, the account or device may not act, or the wait to
--            continue is no longer ready
--   gone     no such start, or it is older than 30 seconds: it can never become a wait
CREATE OR REPLACE FUNCTION messenger_begin_reset_wait(p_id TEXT)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
DECLARE
  v_me   TEXT := messenger_me();
  v_wait messenger_reset_waits%ROWTYPE;
BEGIN
  PERFORM messenger_lock_account(v_me);
  PERFORM messenger_settle_reset_waits(v_me);
  SELECT * INTO v_wait FROM messenger_reset_waits
  WHERE id = p_id AND account_id = v_me AND state = 'announcing'
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN 'gone';
  END IF;
  IF v_wait.device_id IS NULL
    OR NOT messenger_device_may_act(v_me, v_wait.device_id)
    OR messenger_account_stopped(v_me, v_wait.created_at)
    OR messenger_factors_changed(v_me, v_wait.created_at)
    OR (v_wait.previous_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM messenger_reset_waits p
      WHERE p.id = v_wait.previous_id AND p.state = 'waiting' AND NOW() >= p.ends_at
    ))
    OR (v_wait.previous_id IS NULL AND EXISTS (
      SELECT 1 FROM messenger_reset_waits p WHERE p.account_id = v_me AND p.state = 'waiting'
    ))
  THEN
    UPDATE messenger_reset_waits SET state = 'failed', counted_at = NOW() WHERE id = p_id;
    RETURN 'refused';
  END IF;
  IF v_wait.previous_id IS NOT NULL THEN
    PERFORM messenger_end_reset_wait(v_wait.previous_id, 'continued', NULL);
  END IF;
  UPDATE messenger_reset_waits
  SET state = 'waiting',
      counted_at = NOW(),
      started_at = NOW(),
      ends_at = NOW() + INTERVAL '24 hours',
      usable_until = NOW() + INTERVAL '24 hours' + INTERVAL '7 days'
  WHERE id = p_id;
  INSERT INTO audit_events (id, account_id, device_id, event_type, metadata)
  VALUES (gen_random_uuid()::text, v_me, v_wait.device_id, 'messenger.wait_started',
          jsonb_build_object('method', v_wait.method, 'step', v_wait.step, 'of', v_wait.steps));
  DELETE FROM messenger_reset_first_setup_refusals WHERE device_id = v_wait.device_id;
  RETURN 'begun';
END;
$$;

-- The email was not taken: the start is dropped and does not count.
CREATE OR REPLACE FUNCTION messenger_drop_reset_wait(p_id TEXT)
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
  DELETE FROM messenger_reset_waits
  WHERE id = p_id AND account_id = v_me AND state = 'announcing';
  RETURN FOUND;
END;
$$;

-- Stops a wait: by an approved device of the account (p_device), or by the token from the email
-- (p_token_hash), which names no account. `stopped` is true only for a wait that ran or was ready.
-- `used` says whether messages may already have been started again.
CREATE OR REPLACE FUNCTION messenger_stop_reset_wait(
  p_id         TEXT,
  p_device     TEXT,
  p_token_hash TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
DECLARE
  v_wait messenger_reset_waits%ROWTYPE;
  v_used BOOLEAN;
BEGIN
  IF p_token_hash IS NOT NULL THEN
    SELECT * INTO v_wait FROM messenger_reset_waits WHERE stop_token_hash = p_token_hash;
  ELSE
    SELECT * INTO v_wait FROM messenger_reset_waits
    WHERE id = p_id AND account_id = messenger_me();
    IF FOUND AND NOT EXISTS (
      SELECT 1 FROM devices d
      WHERE d.id = p_device AND d.account_id = v_wait.account_id
        AND d.approval_status = 'approved'
    ) THEN
      RETURN jsonb_build_object('stopped', FALSE, 'used', FALSE);
    END IF;
  END IF;
  IF v_wait.id IS NULL THEN
    RETURN jsonb_build_object('stopped', FALSE, 'used', FALSE);
  END IF;
  PERFORM messenger_lock_account(v_wait.account_id);
  PERFORM messenger_settle_reset_waits(v_wait.account_id);
  IF NOT EXISTS (
    SELECT 1 FROM messenger_reset_waits WHERE id = v_wait.id AND state = 'waiting'
  ) THEN
    RETURN jsonb_build_object('stopped', FALSE, 'used', FALSE);
  END IF;
  v_used := EXISTS (
    SELECT 1 FROM messenger_reset_permissions p
    WHERE p.wait_id = v_wait.id AND p.state IN ('used', 'replaced')
  );
  PERFORM messenger_end_reset_wait(
    v_wait.id, 'stopped', CASE WHEN p_token_hash IS NULL THEN p_device END);
  RETURN jsonb_build_object('stopped', TRUE, 'used', v_used);
END;
$$;

-- The device that started a wait has seen that it is over. Once, and only for a wait that is over.
CREATE OR REPLACE FUNCTION messenger_reset_wait_shown(p_id TEXT, p_device TEXT)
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
  PERFORM messenger_settle_reset_waits(v_me);
  UPDATE messenger_reset_waits SET shown_at = NOW()
  WHERE id = p_id AND account_id = v_me AND device_id = p_device
    AND state = 'over' AND shown_at IS NULL;
  RETURN FOUND;
END;
$$;

-- Replaces the function of 010: a permission now names the way it was given on.
--   now          a factor that counts was proven. A wait of the account is over: nobody needs it
--   after_wait   this wait of the account is ready, and its own method was proven again
--   first_setup  an interrupted first setup is claimed; the permission is good for that only
-- Null as in 010, and for a wait that is not ready, not this account's, or of another method.
DROP FUNCTION IF EXISTS messenger_grant_reset_permission(TEXT, TEXT, TEXT);
CREATE OR REPLACE FUNCTION messenger_grant_reset_permission(
  p_id     TEXT,
  p_device TEXT,
  p_method TEXT,
  p_way    TEXT,
  p_wait   TEXT
)
RETURNS TIMESTAMPTZ
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
DECLARE
  v_me      TEXT := messenger_me();
  v_wait    messenger_reset_waits%ROWTYPE;
  v_expires TIMESTAMPTZ;
BEGIN
  PERFORM messenger_lock_account(v_me);
  PERFORM messenger_settle_reset_waits(v_me);
  IF NOT messenger_device_may_act(v_me, p_device)
    OR p_way IS NULL
    OR p_way NOT IN ('now', 'after_wait', 'first_setup')
    OR ((p_way = 'after_wait') <> (p_wait IS NOT NULL))
  THEN
    RETURN NULL;
  END IF;
  IF p_way = 'after_wait' THEN
    SELECT * INTO v_wait FROM messenger_reset_waits
    WHERE id = p_wait AND account_id = v_me AND state = 'waiting'
    FOR UPDATE;
    IF NOT FOUND OR NOW() < v_wait.ends_at OR v_wait.method <> p_method THEN
      RETURN NULL;
    END IF;
  ELSIF p_way = 'now' THEN
    IF p_method NOT IN ('passkey', 'totp') THEN
      RETURN NULL;
    END IF;
    PERFORM messenger_end_reset_wait(w.id, 'stronger_used', NULL)
    FROM messenger_reset_waits w WHERE w.account_id = v_me AND w.state = 'waiting';
  END IF;
  UPDATE messenger_reset_permissions
  SET state = 'voided'
  WHERE account_id = v_me AND state = 'granted';
  INSERT INTO messenger_reset_permissions
    (id, account_id, device_id, method, expires_at, wait_id, scope)
  VALUES (p_id, v_me, p_device, p_method, NOW() + INTERVAL '10 minutes', p_wait,
          CASE WHEN p_way = 'first_setup' THEN 'first_setup_only' ELSE 'any' END)
  RETURNING expires_at INTO v_expires;
  RETURN v_expires;
END;
$$;

-- Replaces the function of 011: Synapse now also says what it knows of an earlier recovery setup
-- ('never', 'exists', 'unknown'; a missing word counts as 'unknown'), and the wait a permission
-- rests on is checked once more.
--   A permission for a first setup only is allowed for 'never' and nothing else. Otherwise it ends
--   here, with the audit entry and the email of a certain refusal, and the device is noted.
--   A permission after a wait needs that wait still ready.
DROP FUNCTION IF EXISTS messenger_use_reset_permission(TEXT, TEXT, TEXT);
CREATE OR REPLACE FUNCTION messenger_use_reset_permission(
  p_localpart      TEXT,
  p_master_key     TEXT,
  p_audit_id       TEXT,
  p_recovery_setup TEXT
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
    OR NOT messenger_device_may_act(v_permission.account_id, v_permission.device_id)
  THEN
    RETURN FALSE;
  END IF;

  IF v_permission.scope = 'first_setup_only' AND p_recovery_setup IS DISTINCT FROM 'never' THEN
    UPDATE messenger_reset_permissions SET state = 'voided' WHERE id = v_permission.id;
    INSERT INTO audit_events (id, account_id, device_id, event_type, metadata)
    VALUES (p_audit_id, v_permission.account_id, v_permission.device_id,
            'messenger.restart_refused', jsonb_build_object('method', v_permission.method));
    INSERT INTO messenger_security_notices (id, account_id, outcome, due_at)
    VALUES (v_permission.id, v_permission.account_id, 'refused', NOW())
    ON CONFLICT (id) DO NOTHING;
    INSERT INTO messenger_reset_first_setup_refusals (device_id, account_id)
    VALUES (v_permission.device_id, v_permission.account_id)
    ON CONFLICT (device_id) DO UPDATE SET refused_at = NOW();
    RETURN FALSE;
  END IF;

  IF v_permission.wait_id IS NOT NULL THEN
    PERFORM messenger_settle_reset_waits(v_permission.account_id);
    IF NOT EXISTS (
      SELECT 1 FROM messenger_reset_waits w
      WHERE w.id = v_permission.wait_id AND w.state = 'waiting' AND NOW() >= w.ends_at
    ) THEN
      RETURN FALSE;
    END IF;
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

-- Messages were started again: no device needs to hear any more that its first setup was refused.
CREATE OR REPLACE FUNCTION messenger_forget_first_setup_refusals()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
BEGIN
  DELETE FROM messenger_reset_first_setup_refusals WHERE account_id = NEW.account_id;
  RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS messenger_reset_permissions_replaced ON messenger_reset_permissions;
CREATE TRIGGER messenger_reset_permissions_replaced
  AFTER UPDATE OF state ON messenger_reset_permissions
  FOR EACH ROW WHEN (NEW.state = 'replaced' AND OLD.state <> 'replaced')
  EXECUTE FUNCTION messenger_forget_first_setup_refusals();

DO $$
DECLARE
  c_helpers CONSTANT TEXT[] := ARRAY[
    'messenger_factors_changed',
    'messenger_account_stopped',
    'messenger_wait_usable_until',
    'messenger_end_reset_wait',
    'messenger_settle_reset_waits',
    'messenger_device_may_act',
    'messenger_reset_wait_json',
    'messenger_forget_first_setup_refusals'
  ];
  c_relay CONSTANT TEXT[] := ARRAY[
    'messenger_reset_wait_overview',
    'messenger_create_reset_wait',
    'messenger_begin_reset_wait',
    'messenger_drop_reset_wait',
    'messenger_stop_reset_wait',
    'messenger_reset_wait_shown',
    'messenger_grant_reset_permission',
    'messenger_use_reset_permission'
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
