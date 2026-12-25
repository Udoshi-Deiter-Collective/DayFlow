-- DayFlow Relay — Migration 008: messenger profiles, invites, contacts and blocks (ADR-0015).
-- The database keeps the rules itself, also when requests arrive at the same time. No function says
-- why it refused, so nobody can learn that they were blocked or that an account is a minor's.
--
-- The relay role reaches these tables through the functions below only. A person-facing function
-- takes the caller from app.current_account_id (messenger_me), never from an argument. Which age
-- bands may meet, and how, comes in as p_rules: the only copy is in pair-rules.ts.
--
-- Lock order, always: account lock, pair lock, accounts row, then the rows of these tables and
-- matrix_devices last. Any other order could deadlock. It fits 007: there too the account comes first
-- and the mapping last, and nothing here locks what lies between, the devices and refresh sessions.
--
-- Every function sets row_security = off. It lifts no protection: if the owner of these functions
-- ever became subject to RLS, their queries would fail. Otherwise they would find nobody, and the
-- policy would take everyone for a deleted account.

-- The foreign keys lock accounts against writes. See 007.
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS messaging_profiles (
  account_id      TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  age_band        TEXT NOT NULL CHECK (age_band IN ('13-15', '16-17', '18+')),
  -- Typed for messaging and shown to other people. Never the name of the account: that one can come
  -- from the email address.
  display_name    TEXT NOT NULL
    CHECK (char_length(display_name) BETWEEN 1 AND 40 AND position('@' IN display_name) = 0),
  -- Set while messaging is off until an admin has looked. The reason is not stored.
  review_since    TIMESTAMPTZ,
  self_changed_at TIMESTAMPTZ,
  -- An admin has set the band. From then on only an admin changes it, without an end date.
  band_locked     BOOLEAN NOT NULL DEFAULT FALSE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- admin_username is empty when the person made the change.
CREATE TABLE IF NOT EXISTS messaging_band_changes (
  id             BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  account_id     TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  old_band       TEXT,
  new_band       TEXT NOT NULL,
  admin_username TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- The token itself is stored nowhere.
CREATE TABLE IF NOT EXISTS messenger_invites (
  id                 TEXT PRIMARY KEY,
  inviter_account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  kind               TEXT NOT NULL CHECK (kind IN ('link', 'code')),
  token_hmac         TEXT NOT NULL UNIQUE,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at         TIMESTAMPTZ NOT NULL,
  used_at            TIMESTAMPTZ,
  revoked_at         TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS messenger_invites_inviter_ix
  ON messenger_invites(inviter_account_id, created_at);

-- One row for each pair, readable by both. It says "removed" after a block too: who blocked whom is
-- in messenger_blocks. Collation "C" makes low and high the same in every database.
CREATE TABLE IF NOT EXISTS messenger_contacts (
  account_low  TEXT COLLATE "C" NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  account_high TEXT COLLATE "C" NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  id           TEXT NOT NULL UNIQUE,
  status       TEXT NOT NULL CHECK (status IN ('requested', 'accepted', 'declined', 'removed')),
  requested_by TEXT NOT NULL,
  method       TEXT NOT NULL CHECK (method IN ('link', 'code')),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (account_low, account_high),
  CHECK (account_low < account_high),
  CHECK (requested_by IN (account_low, account_high))
);
CREATE INDEX IF NOT EXISTS messenger_contacts_high_ix ON messenger_contacts(account_high);

-- One-sided: only the blocker is ever shown a row.
CREATE TABLE IF NOT EXISTS messenger_blocks (
  blocker_account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  blocked_account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  id                 TEXT NOT NULL UNIQUE,
  by_user_id         BOOLEAN NOT NULL,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (blocker_account_id, blocked_account_id)
);
CREATE INDEX IF NOT EXISTS messenger_blocks_blocked_ix ON messenger_blocks(blocked_account_id);

CREATE TABLE IF NOT EXISTS messenger_redeem_attempts (
  id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS messenger_redeem_attempts_ix
  ON messenger_redeem_attempts(account_id, created_at);

-- Work on Synapse after a block or a removal, versioned like matrix_revocations. No foreign keys: a
-- row must outlive the accounts it came from.
CREATE TABLE IF NOT EXISTS messenger_room_jobs (
  id               BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_localpart  TEXT NOT NULL,
  other_localpart  TEXT NOT NULL,
  -- Fixed for the life of the row, so that retries reuse one Matrix device.
  matrix_device_id TEXT NOT NULL DEFAULT replace(gen_random_uuid()::text, '-', ''),
  unignore         BOOLEAN NOT NULL,
  -- It succeeded, and runs once more: see messenger_complete_room_job.
  done_once        BOOLEAN NOT NULL DEFAULT FALSE,
  version          BIGINT NOT NULL DEFAULT 1,
  attempts         INTEGER NOT NULL DEFAULT 0,
  -- Attempts that failed although Synapse answered. Only these make the waits long.
  failures         INTEGER NOT NULL DEFAULT 0,
  next_attempt_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (actor_localpart, other_localpart)
);
CREATE INDEX IF NOT EXISTS messenger_room_jobs_due_ix ON messenger_room_jobs(next_attempt_at);

-- No policy and no grant. RLS is not forced, because the functions run as the table owner.
ALTER TABLE messaging_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE messaging_band_changes ENABLE ROW LEVEL SECURITY;
ALTER TABLE messenger_invites ENABLE ROW LEVEL SECURITY;
ALTER TABLE messenger_contacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE messenger_blocks ENABLE ROW LEVEL SECURITY;
ALTER TABLE messenger_redeem_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE messenger_room_jobs ENABLE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------------------------------------
-- Helpers. The relay role may not call them.
-- ---------------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION messenger_me()
RETURNS TEXT
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
DECLARE
  v_me TEXT := current_setting('app.current_account_id', true);
BEGIN
  IF COALESCE(v_me, '') = '' THEN
    RAISE EXCEPTION 'no current account';
  END IF;
  RETURN v_me;
END;
$$;

-- Makes the requests of one person take turns, so that limits hold.
CREATE OR REPLACE FUNCTION messenger_lock_account(p_account TEXT)
RETURNS VOID
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
  SELECT pg_advisory_xact_lock(hashtextextended('messenger-account:' || p_account, 0));
$$;

-- Everything that changes a pair takes this lock first. Without it, an acceptance could commit just
-- after a block and undo it.
CREATE OR REPLACE FUNCTION messenger_lock_pair(p_a TEXT, p_b TEXT)
RETURNS VOID
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
  SELECT pg_advisory_xact_lock(hashtextextended(
    'messenger-pair:' || LEAST(p_a COLLATE "C", p_b COLLATE "C")
      || ':' || GREATEST(p_a COLLATE "C", p_b COLLATE "C"),
    0
  ));
$$;

-- The band of someone who may message now, otherwise NULL.
CREATE OR REPLACE FUNCTION messenger_active_band(p_account TEXT, p_rules JSONB)
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
  SELECT p.age_band
  FROM messaging_profiles p
  JOIN accounts a ON a.id = p.account_id
  WHERE p.account_id = p_account
    AND p.review_since IS NULL
    AND a.suspended_at IS NULL
    AND a.deletion_scheduled_for IS NULL
    AND p_rules ? p.age_band;
$$;

CREATE OR REPLACE FUNCTION messenger_pair_allows(
  p_a      TEXT,
  p_b      TEXT,
  p_method TEXT,
  p_rules  JSONB
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
  SELECT COALESCE(
      (p_rules #> ARRAY[messenger_active_band(p_a, p_rules), messenger_active_band(p_b, p_rules)])
        ? p_method,
      FALSE
    )
    AND NOT EXISTS (
      SELECT 1 FROM messenger_blocks b
      WHERE (b.blocker_account_id, b.blocked_account_id) IN ((p_a, p_b), (p_b, p_a))
    );
$$;

CREATE OR REPLACE FUNCTION messenger_enqueue_room_job(
  p_actor    TEXT,
  p_other    TEXT,
  p_unignore BOOLEAN
)
RETURNS VOID
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
  INSERT INTO messenger_room_jobs (actor_localpart, other_localpart, unignore)
  SELECT a.localpart, o.localpart, p_unignore
  FROM matrix_identities a, matrix_identities o
  WHERE a.account_id = p_actor AND o.account_id = p_other
  ON CONFLICT (actor_localpart, other_localpart) DO UPDATE
  SET version = messenger_room_jobs.version + 1,
      failures = 0,
      next_attempt_at = NOW(),
      done_once = FALSE,
      unignore = messenger_room_jobs.unignore OR EXCLUDED.unignore;
$$;

-- Ends every Matrix session of an account and returns how many there were. The trigger of 007 queues
-- them. The row lock waits for a session that is being opened (openDevice shares it): without it,
-- the deletion could not see that session, and it would live on.
CREATE OR REPLACE FUNCTION messenger_end_account_sessions(p_account TEXT)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
DECLARE
  v_count INTEGER;
BEGIN
  PERFORM 1 FROM accounts WHERE id = p_account FOR NO KEY UPDATE;
  DELETE FROM matrix_devices WHERE account_id = p_account;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

-- ---------------------------------------------------------------------------------------------
-- Profiles and age bands
-- ---------------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION messenger_get_profile(p_rules JSONB)
RETURNS TABLE(age_band TEXT, display_name TEXT, is_review_pending BOOLEAN, is_available BOOLEAN)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
  SELECT p.age_band,
         p.display_name,
         p.review_since IS NOT NULL,
         messenger_active_band(p.account_id, p_rules) IS NOT NULL
  FROM messaging_profiles p
  WHERE p.account_id = messenger_me();
$$;

-- One change of band per 365 days, and none once an admin has set it. A change to or from 18+ turns
-- messaging off until an admin has looked: an adult could pass as a minor to reach minors, and a
-- minor who was refused could simply answer 18+.
CREATE OR REPLACE FUNCTION messenger_set_profile(
  p_band         TEXT,
  p_display_name TEXT,
  p_localpart    TEXT
)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
DECLARE
  v_me        TEXT := messenger_me();
  v_old       messaging_profiles%ROWTYPE;
  v_is_review BOOLEAN := FALSE;
BEGIN
  PERFORM messenger_lock_account(v_me);
  PERFORM 1 FROM accounts
  WHERE id = v_me AND suspended_at IS NULL AND deletion_scheduled_for IS NULL
  FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RETURN 'refused';
  END IF;

  SELECT * INTO v_old FROM messaging_profiles WHERE account_id = v_me;
  IF NOT FOUND THEN
    -- Accepted contacts are shown each other's Matrix name, also before the first session.
    INSERT INTO matrix_identities (account_id, localpart)
    VALUES (v_me, p_localpart)
    ON CONFLICT (account_id) DO NOTHING;
    INSERT INTO messaging_profiles (account_id, age_band, display_name)
    VALUES (v_me, p_band, p_display_name);
  ELSIF v_old.age_band = p_band THEN
    UPDATE messaging_profiles SET display_name = p_display_name WHERE account_id = v_me;
    RETURN 'unchanged';
  ELSIF v_old.band_locked
    OR v_old.review_since IS NOT NULL
    OR v_old.self_changed_at > NOW() - INTERVAL '365 days' THEN
    RETURN 'refused';
  ELSE
    v_is_review := '18+' IN (v_old.age_band, p_band);
    UPDATE messaging_profiles
    SET age_band = p_band,
        display_name = p_display_name,
        self_changed_at = NOW(),
        review_since = CASE WHEN v_is_review THEN NOW() END
    WHERE account_id = v_me;
    IF v_is_review THEN
      PERFORM messenger_end_account_sessions(v_me);
    END IF;
  END IF;
  INSERT INTO messaging_band_changes (account_id, old_band, new_band)
  VALUES (v_me, v_old.age_band, p_band);
  RETURN CASE WHEN v_is_review THEN 'review' ELSE 'set' END;
END;
$$;

-- For an answer under 13 from someone who has a band. Without one, nothing is written. It also works
-- on a band that an admin has set, and leaves that band and its lock as they are.
CREATE OR REPLACE FUNCTION messenger_require_review()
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
  IF NOT EXISTS (SELECT 1 FROM messaging_profiles WHERE account_id = v_me) THEN
    RETURN FALSE;
  END IF;
  PERFORM messenger_end_account_sessions(v_me);
  UPDATE messaging_profiles
  SET review_since = COALESCE(review_since, NOW())
  WHERE account_id = v_me;
  RETURN TRUE;
END;
$$;

-- Also ends a review. The band is locked for the person from now on, also if it stays the same.
CREATE OR REPLACE FUNCTION messenger_admin_set_age_band(
  p_account TEXT,
  p_band    TEXT,
  p_admin   TEXT,
  p_rules   JSONB
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
DECLARE
  v_old TEXT;
BEGIN
  IF COALESCE(p_admin, '') = '' THEN
    RAISE EXCEPTION 'admin name required';
  END IF;
  PERFORM messenger_lock_account(p_account);
  PERFORM 1 FROM accounts WHERE id = p_account FOR NO KEY UPDATE;
  SELECT age_band INTO v_old FROM messaging_profiles WHERE account_id = p_account;
  IF NOT FOUND THEN
    RETURN FALSE;
  END IF;
  UPDATE messaging_profiles
  SET age_band = p_band, review_since = NULL, band_locked = TRUE
  WHERE account_id = p_account;
  INSERT INTO messaging_band_changes (account_id, old_band, new_band, admin_username)
  VALUES (p_account, v_old, p_band, p_admin);
  IF NOT p_rules ? p_band THEN
    PERFORM messenger_end_account_sessions(p_account);
  END IF;
  RETURN TRUE;
END;
$$;

CREATE OR REPLACE FUNCTION messenger_list_band_reviews(p_limit INTEGER)
RETURNS TABLE(
  account_id    TEXT,
  display_name  TEXT,
  age_band      TEXT,
  previous_band TEXT,
  review_since  TIMESTAMPTZ
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
  SELECT p.account_id,
         p.display_name,
         p.age_band,
         (SELECT b.old_band
          FROM messaging_band_changes b
          WHERE b.account_id = p.account_id
          ORDER BY b.id DESC
          LIMIT 1),
         p.review_since
  FROM messaging_profiles p
  WHERE p.review_since IS NOT NULL
  ORDER BY p.review_since, p.account_id
  LIMIT LEAST(GREATEST(p_limit, 1), 100);
$$;

-- For the start of the relay, because the setting for minors may have changed. One account after the
-- other, in a fixed order, so that two relays starting together cannot deadlock.
CREATE OR REPLACE FUNCTION messenger_end_disallowed_sessions(p_rules JSONB)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
DECLARE
  v_account TEXT;
  v_count   INTEGER := 0;
BEGIN
  FOR v_account IN
    SELECT DISTINCT d.account_id
    FROM matrix_devices d
    WHERE messenger_active_band(d.account_id, p_rules) IS NULL
    ORDER BY d.account_id
  LOOP
    v_count := v_count + messenger_end_account_sessions(v_account);
  END LOOP;
  RETURN v_count;
END;
$$;

-- ---------------------------------------------------------------------------------------------
-- Invites
-- ---------------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION messenger_create_invite(
  p_id          TEXT,
  p_kind        TEXT,
  p_token_hmac  TEXT,
  p_ttl_seconds INTEGER,
  p_rules       JSONB,
  p_per_day     INTEGER,
  p_new_per_day INTEGER,
  p_new_days    INTEGER
)
RETURNS TIMESTAMPTZ
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
DECLARE
  v_me      TEXT := messenger_me();
  v_limit   INTEGER;
  v_expires TIMESTAMPTZ := NOW() + p_ttl_seconds * INTERVAL '1 second';
BEGIN
  PERFORM messenger_lock_account(v_me);
  IF messenger_active_band(v_me, p_rules) IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT CASE
      WHEN created_at > NOW() - p_new_days * INTERVAL '1 day' THEN LEAST(p_new_per_day, p_per_day)
      ELSE p_per_day
    END
  INTO v_limit
  FROM accounts
  WHERE id = v_me;
  -- Used, revoked and expired invites count too.
  IF (
    SELECT COUNT(*) FROM messenger_invites
    WHERE inviter_account_id = v_me AND created_at > NOW() - INTERVAL '1 day'
  ) >= v_limit THEN
    RETURN NULL;
  END IF;
  DELETE FROM messenger_invites
  WHERE inviter_account_id = v_me AND expires_at < NOW() - INTERVAL '7 days';
  INSERT INTO messenger_invites (id, inviter_account_id, kind, token_hmac, expires_at)
  VALUES (p_id, v_me, p_kind, p_token_hmac, v_expires);
  RETURN v_expires;
END;
$$;

CREATE OR REPLACE FUNCTION messenger_list_invites()
RETURNS TABLE(id TEXT, kind TEXT, created_at TIMESTAMPTZ, expires_at TIMESTAMPTZ)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
  SELECT i.id, i.kind, i.created_at, i.expires_at
  FROM messenger_invites i
  WHERE i.inviter_account_id = messenger_me()
    AND i.used_at IS NULL
    AND i.revoked_at IS NULL
    AND i.expires_at > NOW()
  ORDER BY i.created_at DESC, i.id;
$$;

CREATE OR REPLACE FUNCTION messenger_revoke_invite(p_id TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
BEGIN
  UPDATE messenger_invites
  SET revoked_at = NOW()
  WHERE id = p_id
    AND inviter_account_id = messenger_me()
    AND used_at IS NULL
    AND revoked_at IS NULL;
  RETURN FOUND;
END;
$$;

-- Returns the ID of the new request, or NULL. Every refusal is the same NULL and leaves the invite
-- unused: otherwise the inviter would see that somebody was refused.
CREATE OR REPLACE FUNCTION messenger_redeem_invite(
  p_token_hmac     TEXT,
  p_rules          JSONB,
  p_wrong_per_hour INTEGER,
  p_pending_max    INTEGER
)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
DECLARE
  v_me      TEXT := messenger_me();
  v_attempt BIGINT;
  v_inv     messenger_invites%ROWTYPE;
  v_known   messenger_contacts%ROWTYPE;
  v_id      TEXT := gen_random_uuid()::text;
BEGIN
  PERFORM messenger_lock_account(v_me);
  DELETE FROM messenger_redeem_attempts
  WHERE account_id = v_me AND created_at < NOW() - INTERVAL '1 hour';
  IF (
    SELECT COUNT(*) FROM messenger_redeem_attempts WHERE account_id = v_me
  ) >= p_wrong_per_hour THEN
    RETURN NULL;
  END IF;
  -- Counts as wrong until the end shows otherwise.
  INSERT INTO messenger_redeem_attempts (account_id) VALUES (v_me) RETURNING id INTO v_attempt;

  SELECT * INTO v_inv FROM messenger_invites WHERE token_hmac = p_token_hmac;
  IF NOT FOUND OR v_inv.inviter_account_id = v_me THEN
    RETURN NULL;
  END IF;
  PERFORM messenger_lock_pair(v_me, v_inv.inviter_account_id);
  -- The new contact needs this lock anyway. Taken after the invite, it could deadlock with a purge
  -- of the inviter, which goes from the account to the invite.
  PERFORM 1 FROM accounts WHERE id = v_inv.inviter_account_id FOR KEY SHARE;
  SELECT * INTO v_inv
  FROM messenger_invites
  WHERE id = v_inv.id AND used_at IS NULL AND revoked_at IS NULL AND expires_at > NOW()
  FOR UPDATE;
  IF NOT FOUND
    OR NOT messenger_pair_allows(v_me, v_inv.inviter_account_id, v_inv.kind, p_rules) THEN
    RETURN NULL;
  END IF;

  SELECT * INTO v_known
  FROM messenger_contacts
  WHERE account_low = LEAST(v_me COLLATE "C", v_inv.inviter_account_id COLLATE "C")
    AND account_high = GREATEST(v_me COLLATE "C", v_inv.inviter_account_id COLLATE "C");
  -- A contact that a change of band has made invalid may be renewed, with a code.
  IF v_known.status = 'requested'
    OR (
      v_known.status = 'accepted'
      AND messenger_pair_allows(v_me, v_inv.inviter_account_id, v_known.method, p_rules)
    ) THEN
    RETURN NULL;
  END IF;

  -- Known and accepted: the inviter can end up a few over the limit when several people redeem
  -- different invites in the same instant, because only the redeemer's account is locked. The daily
  -- limit on invites still bounds it.
  IF EXISTS (
    SELECT 1
    FROM unnest(ARRAY[v_me, v_inv.inviter_account_id]) AS who(account)
    WHERE (
      SELECT COUNT(*) FROM messenger_contacts c
      WHERE c.status = 'requested' AND who.account IN (c.account_low, c.account_high)
    ) >= p_pending_max
  ) THEN
    RETURN NULL;
  END IF;

  UPDATE messenger_invites SET used_at = NOW() WHERE id = v_inv.id;
  INSERT INTO messenger_contacts (account_low, account_high, id, status, requested_by, method)
  VALUES (
    LEAST(v_me COLLATE "C", v_inv.inviter_account_id COLLATE "C"),
    GREATEST(v_me COLLATE "C", v_inv.inviter_account_id COLLATE "C"),
    v_id,
    'requested',
    v_me,
    v_inv.kind
  )
  ON CONFLICT (account_low, account_high) DO UPDATE
  SET id = EXCLUDED.id,
      status = 'requested',
      requested_by = EXCLUDED.requested_by,
      method = EXCLUDED.method,
      updated_at = NOW();
  DELETE FROM messenger_redeem_attempts WHERE id = v_attempt;
  RETURN v_id;
END;
$$;

-- ---------------------------------------------------------------------------------------------
-- Contacts and blocks
-- ---------------------------------------------------------------------------------------------

-- The Matrix name of the other person appears only once both have agreed.
CREATE OR REPLACE FUNCTION messenger_list_contacts()
RETURNS TABLE(
  id                TEXT,
  status            TEXT,
  is_mine_to_answer BOOLEAN,
  display_name      TEXT,
  localpart         TEXT,
  updated_at        TIMESTAMPTZ
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
  SELECT c.id,
         c.status,
         c.status = 'requested' AND c.requested_by <> me.id,
         p.display_name,
         CASE WHEN c.status = 'accepted' THEN i.localpart END,
         c.updated_at
  FROM (SELECT messenger_me() AS id) me
  JOIN messenger_contacts c ON me.id IN (c.account_low, c.account_high)
  JOIN messaging_profiles p
    ON p.account_id = CASE WHEN c.account_low = me.id THEN c.account_high ELSE c.account_low END
  LEFT JOIN matrix_identities i ON i.account_id = p.account_id
  WHERE c.status IN ('requested', 'accepted')
  ORDER BY c.updated_at DESC, c.id;
$$;

-- Only the person who made the invite may answer. The bands are checked again: they may have changed
-- since the request.
CREATE OR REPLACE FUNCTION messenger_answer_request(
  p_contact_id TEXT,
  p_accept     BOOLEAN,
  p_rules      JSONB
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
DECLARE
  v_me TEXT := messenger_me();
  v_c  messenger_contacts%ROWTYPE;
BEGIN
  SELECT * INTO v_c
  FROM messenger_contacts
  WHERE id = p_contact_id AND v_me IN (account_low, account_high);
  IF NOT FOUND THEN
    RETURN FALSE;
  END IF;
  PERFORM messenger_lock_pair(v_c.account_low, v_c.account_high);
  SELECT * INTO v_c
  FROM messenger_contacts
  WHERE id = p_contact_id AND status = 'requested' AND requested_by <> v_me
  FOR UPDATE;
  IF NOT FOUND
    OR (
      p_accept
      AND NOT messenger_pair_allows(v_c.account_low, v_c.account_high, v_c.method, p_rules)
    ) THEN
    RETURN FALSE;
  END IF;
  UPDATE messenger_contacts
  SET status = CASE WHEN p_accept THEN 'accepted' ELSE 'declined' END, updated_at = NOW()
  WHERE id = p_contact_id;
  RETURN TRUE;
END;
$$;

CREATE OR REPLACE FUNCTION messenger_remove_contact(p_contact_id TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
DECLARE
  v_me TEXT := messenger_me();
  v_c  messenger_contacts%ROWTYPE;
BEGIN
  SELECT * INTO v_c
  FROM messenger_contacts
  WHERE id = p_contact_id AND v_me IN (account_low, account_high);
  IF NOT FOUND THEN
    RETURN FALSE;
  END IF;
  PERFORM messenger_lock_pair(v_c.account_low, v_c.account_high);
  UPDATE messenger_contacts
  SET status = 'removed', updated_at = NOW()
  WHERE id = p_contact_id AND status IN ('requested', 'accepted');
  IF NOT FOUND THEN
    RETURN FALSE;
  END IF;
  PERFORM messenger_enqueue_room_job(
    v_me,
    CASE WHEN v_c.account_low = v_me THEN v_c.account_high ELSE v_c.account_low END,
    FALSE
  );
  RETURN TRUE;
END;
$$;

-- By contact, or by Matrix name for someone met in a group. Returns nothing: an answer could tell
-- whether the name exists.
CREATE OR REPLACE FUNCTION messenger_block(p_contact_id TEXT, p_localpart TEXT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
DECLARE
  v_me    TEXT := messenger_me();
  v_other TEXT;
BEGIN
  IF p_contact_id IS NOT NULL THEN
    SELECT CASE WHEN account_low = v_me THEN account_high ELSE account_low END INTO v_other
    FROM messenger_contacts
    WHERE id = p_contact_id AND v_me IN (account_low, account_high);
  ELSE
    SELECT account_id INTO v_other FROM matrix_identities WHERE localpart = p_localpart;
  END IF;
  IF v_other IS NULL OR v_other = v_me THEN
    RETURN;
  END IF;
  PERFORM messenger_lock_pair(v_me, v_other);
  INSERT INTO messenger_blocks (blocker_account_id, blocked_account_id, id, by_user_id)
  VALUES (v_me, v_other, gen_random_uuid()::text, p_contact_id IS NULL)
  ON CONFLICT DO NOTHING;
  -- "removed", as after a removal: the other person can read this row.
  UPDATE messenger_contacts
  SET status = 'removed', updated_at = NOW()
  WHERE account_low = LEAST(v_me COLLATE "C", v_other COLLATE "C")
    AND account_high = GREATEST(v_me COLLATE "C", v_other COLLATE "C")
    AND status IN ('requested', 'accepted');
  PERFORM messenger_enqueue_room_job(v_me, v_other, FALSE);
END;
$$;

-- Does not restore the contact: both have to agree again.
CREATE OR REPLACE FUNCTION messenger_unblock(p_block_id TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
DECLARE
  v_me    TEXT := messenger_me();
  v_other TEXT;
BEGIN
  SELECT blocked_account_id INTO v_other
  FROM messenger_blocks
  WHERE id = p_block_id AND blocker_account_id = v_me;
  IF NOT FOUND THEN
    RETURN FALSE;
  END IF;
  PERFORM messenger_lock_pair(v_me, v_other);
  DELETE FROM messenger_blocks WHERE id = p_block_id AND blocker_account_id = v_me;
  IF NOT FOUND THEN
    RETURN FALSE;
  END IF;
  PERFORM messenger_enqueue_room_job(v_me, v_other, TRUE);
  RETURN TRUE;
END;
$$;

-- A block by Matrix name shows that name back and nothing else, because no name was ever shown.
CREATE OR REPLACE FUNCTION messenger_list_blocks()
RETURNS TABLE(id TEXT, display_name TEXT, localpart TEXT, created_at TIMESTAMPTZ)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
  SELECT b.id,
         CASE WHEN NOT b.by_user_id THEN p.display_name END,
         CASE WHEN b.by_user_id THEN i.localpart END,
         b.created_at
  FROM messenger_blocks b
  LEFT JOIN messaging_profiles p ON p.account_id = b.blocked_account_id
  LEFT JOIN matrix_identities i ON i.account_id = b.blocked_account_id
  WHERE b.blocker_account_id = messenger_me()
  ORDER BY b.created_at DESC, b.id;
$$;

-- ---------------------------------------------------------------------------------------------
-- For the relay itself, not for a person
-- ---------------------------------------------------------------------------------------------

-- What policy.ts needs to know about these Matrix names, all from one moment. Everyone asked about
-- is in "people" or in "deleted": the policy refuses when somebody is missing. "deleted" holds the
-- names without an account. Synapse knows only names that this relay gave out, so the account is gone.
CREATE OR REPLACE FUNCTION messenger_policy_facts(p_localparts TEXT[])
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
  WITH who AS MATERIALIZED (
    SELECT i.account_id,
           i.localpart,
           p.age_band,
           p.account_id IS NOT NULL
             AND p.review_since IS NULL
             AND a.suspended_at IS NULL
             AND a.deletion_scheduled_for IS NULL AS is_active
    FROM matrix_identities i
    JOIN accounts a ON a.id = i.account_id
    LEFT JOIN messaging_profiles p ON p.account_id = i.account_id
    WHERE i.localpart = ANY(p_localparts)
  )
  SELECT jsonb_build_object(
    'people', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'localpart', localpart, 'band', age_band, 'isActive', is_active
      ))
      FROM who
    ), '[]'),
    'contacts', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('a', l.localpart, 'b', h.localpart, 'method', c.method))
      FROM who l
      JOIN messenger_contacts c ON c.account_low = l.account_id AND c.status = 'accepted'
      JOIN who h ON h.account_id = c.account_high
    ), '[]'),
    'blocks', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('blocker', x.localpart, 'blocked', y.localpart))
      FROM who x
      JOIN messenger_blocks b ON b.blocker_account_id = x.account_id
      JOIN who y ON y.account_id = b.blocked_account_id
    ), '[]'),
    -- x has ended things with y, and the relay has not yet finished taking x out of their rooms.
    'leaving', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('who', x.localpart, 'from', y.localpart))
      FROM who x
      JOIN messenger_room_jobs j ON j.actor_localpart = x.localpart
      JOIN who y ON y.localpart = j.other_localpart
    ), '[]'),
    'deleted', COALESCE((
      SELECT jsonb_agg(DISTINCT asked.localpart)
      FROM unnest(p_localparts) AS asked(localpart)
      WHERE NOT EXISTS (SELECT 1 FROM matrix_identities i WHERE i.localpart = asked.localpart)
    ), '[]')
  );
$$;

-- At most one job for each person, and none for those in p_busy. Of one person, the jobs that have
-- not failed come first, so that an old one in trouble never holds up a new block.
CREATE OR REPLACE FUNCTION messenger_claim_room_jobs(
  p_limit    INTEGER,
  p_lease_ms INTEGER,
  p_busy     TEXT[]
)
RETURNS TABLE(
  id               BIGINT,
  version          BIGINT,
  attempts         INTEGER,
  failures         INTEGER,
  actor_localpart  TEXT,
  other_localpart  TEXT,
  matrix_device_id TEXT,
  is_blocked       BOOLEAN,
  is_contact       BOOLEAN,
  unignore         BOOLEAN
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
#variable_conflict use_column
DECLARE
  v_ids BIGINT[];
BEGIN
  WITH first_of_each AS (
    SELECT DISTINCT ON (j.actor_localpart) j.id
    FROM messenger_room_jobs j
    WHERE j.next_attempt_at <= NOW() AND j.actor_localpart <> ALL(p_busy)
    ORDER BY j.actor_localpart, j.failures, j.next_attempt_at, j.id
  ),
  due AS (
    SELECT j.id
    FROM messenger_room_jobs j
    WHERE j.id IN (SELECT f.id FROM first_of_each f)
      -- Again on the locked row: another caller may have claimed it since.
      AND j.next_attempt_at <= NOW()
    ORDER BY j.next_attempt_at, j.id
    LIMIT p_limit
    FOR UPDATE SKIP LOCKED
  ),
  claimed AS (
    UPDATE messenger_room_jobs j
    SET attempts = j.attempts + 1,
        next_attempt_at = NOW() + p_lease_ms * INTERVAL '1 millisecond'
    FROM due
    WHERE j.id = due.id
    RETURNING j.id
  )
  SELECT ARRAY_AGG(c.id) INTO v_ids FROM claimed c;

  -- A statement of its own, to see the block that belongs to the claimed version. In one statement,
  -- a block committed a moment ago could raise the version and still be missing here, and the job
  -- would be completed without it.
  RETURN QUERY
  SELECT j.id,
         j.version,
         j.attempts,
         j.failures,
         j.actor_localpart,
         j.other_localpart,
         j.matrix_device_id,
         EXISTS (
           SELECT 1 FROM messenger_blocks b
           WHERE b.blocker_account_id = a.account_id AND b.blocked_account_id = o.account_id
         ),
         EXISTS (
           SELECT 1 FROM messenger_contacts k
           WHERE k.status = 'accepted'
             AND k.account_low = LEAST(a.account_id COLLATE "C", o.account_id COLLATE "C")
             AND k.account_high = GREATEST(a.account_id COLLATE "C", o.account_id COLLATE "C")
         ),
         j.unignore
  FROM messenger_room_jobs j
  LEFT JOIN matrix_identities a ON a.localpart = j.actor_localpart
  LEFT JOIN matrix_identities o ON o.localpart = j.other_localpart
  WHERE j.id = ANY(v_ids)
  ORDER BY j.id;
END;
$$;

-- The first time, the job is only put off for 10 seconds. The policy may have allowed an invitation or
-- a join just before a block, and Synapse stored it after the job had looked. Policy answers take 2
-- seconds at most, so the second run finds it.
CREATE OR REPLACE FUNCTION messenger_complete_room_job(p_id BIGINT, p_version BIGINT)
RETURNS VOID
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
  DELETE FROM messenger_room_jobs WHERE id = p_id AND version = p_version AND done_once;
  UPDATE messenger_room_jobs
  SET done_once = TRUE, next_attempt_at = NOW() + INTERVAL '10 seconds'
  WHERE id = p_id AND version = p_version;
$$;

CREATE OR REPLACE FUNCTION messenger_reschedule_room_job(
  p_id             BIGINT,
  p_version        BIGINT,
  p_delay_ms       INTEGER,
  p_is_own_failure BOOLEAN
)
RETURNS VOID
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
  UPDATE messenger_room_jobs
  SET next_attempt_at = NOW() + p_delay_ms * INTERVAL '1 millisecond',
      failures = failures + p_is_own_failure::INTEGER
  WHERE id = p_id AND version = p_version;
$$;

DO $$
DECLARE
  -- Only the functions above call these, with the rights of the owner.
  c_helpers CONSTANT TEXT[] := ARRAY[
    'messenger_me',
    'messenger_lock_account',
    'messenger_lock_pair',
    'messenger_active_band',
    'messenger_pair_allows',
    'messenger_enqueue_room_job',
    'messenger_end_account_sessions'
  ];
  c_relay CONSTANT TEXT[] := ARRAY[
    'messenger_get_profile',
    'messenger_set_profile',
    'messenger_require_review',
    'messenger_admin_set_age_band',
    'messenger_list_band_reviews',
    'messenger_end_disallowed_sessions',
    'messenger_create_invite',
    'messenger_list_invites',
    'messenger_revoke_invite',
    'messenger_redeem_invite',
    'messenger_list_contacts',
    'messenger_answer_request',
    'messenger_remove_contact',
    'messenger_block',
    'messenger_unblock',
    'messenger_list_blocks',
    'messenger_policy_facts',
    'messenger_claim_room_jobs',
    'messenger_complete_room_job',
    'messenger_reschedule_room_job'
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
      AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dayflow_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO dayflow_app', f.signature);
    END IF;
  END LOOP;
END;
$$;
