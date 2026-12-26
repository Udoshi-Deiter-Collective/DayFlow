-- DayFlow Relay — Migration 019: the People list (ADR-0015).
-- Every adult who has turned messaging on and has seen the notice about it is listed for every other
-- one, by messaging name. Never for someone under 18, and never for two people of whom one has
-- blocked the other. Online status is not here: the relay keeps it for a short time in Redis.

-- The foreign keys lock accounts against writes. See 007.
SET LOCAL lock_timeout = '5s';

-- A row says: this person has seen that their name and online status are visible. No row, not listed.
-- The ID names a row of the list. It is neither an account ID nor a Matrix name.
CREATE TABLE IF NOT EXISTS messenger_listings (
  account_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  id         TEXT NOT NULL UNIQUE DEFAULT gen_random_uuid()::text,
  noticed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- For the daily limit on requests from the list.
CREATE TABLE IF NOT EXISTS messenger_people_requests (
  id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS messenger_people_requests_ix
  ON messenger_people_requests(account_id, created_at);

-- No policy and no grant. The functions run as the table owner.
ALTER TABLE messenger_listings ENABLE ROW LEVEL SECURITY;
ALTER TABLE messenger_people_requests ENABLE ROW LEVEL SECURITY;

-- 'listed': may read the list and is on it. 'notice': may, once the notice is seen. 'refused': no.
CREATE OR REPLACE FUNCTION messenger_people_access(p_rules JSONB)
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
  SELECT CASE
    WHEN messenger_active_band(messenger_me(), p_rules) IS DISTINCT FROM '18+' THEN 'refused'
    WHEN EXISTS (SELECT 1 FROM messenger_listings WHERE account_id = messenger_me()) THEN 'listed'
    ELSE 'notice'
  END;
$$;

CREATE OR REPLACE FUNCTION messenger_join_people(p_rules JSONB)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
DECLARE
  v_me TEXT := messenger_me();
BEGIN
  IF messenger_active_band(v_me, p_rules) IS DISTINCT FROM '18+' THEN
    RETURN FALSE;
  END IF;
  INSERT INTO messenger_listings (account_id) VALUES (v_me) ON CONFLICT (account_id) DO NOTHING;
  RETURN TRUE;
END;
$$;

-- Leaving is always allowed, also for someone who may no longer read the list.
CREATE OR REPLACE FUNCTION messenger_leave_people()
RETURNS VOID
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
  DELETE FROM messenger_listings WHERE account_id = messenger_me();
$$;

-- The account ID is for the relay, which keeps online status by it. It never leaves the relay.
CREATE OR REPLACE FUNCTION messenger_list_people(p_rules JSONB)
RETURNS TABLE(
  account_id        TEXT,
  listing_id        TEXT,
  display_name      TEXT,
  contact_id        TEXT,
  status            TEXT,
  is_mine_to_answer BOOLEAN,
  localpart         TEXT
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
  SELECT l.account_id,
         l.id,
         p.display_name,
         c.id,
         c.status,
         c.status = 'requested' AND c.requested_by <> me.id,
         CASE WHEN c.status = 'accepted' THEN i.localpart END
  FROM (SELECT messenger_me() AS id) me
  JOIN messenger_listings l ON l.account_id <> me.id
  JOIN messaging_profiles p ON p.account_id = l.account_id
  LEFT JOIN matrix_identities i ON i.account_id = l.account_id
  LEFT JOIN messenger_contacts c
    ON c.account_low = LEAST(me.id COLLATE "C", l.account_id COLLATE "C")
   AND c.account_high = GREATEST(me.id COLLATE "C", l.account_id COLLATE "C")
   AND c.status IN ('requested', 'accepted')
  WHERE messenger_people_access(p_rules) = 'listed'
    AND messenger_active_band(l.account_id, p_rules) = '18+'
    AND NOT EXISTS (
      SELECT 1 FROM messenger_blocks b
      WHERE (b.blocker_account_id, b.blocked_account_id)
        IN ((me.id, l.account_id), (l.account_id, me.id))
    );
$$;

-- A contact request from a row of the list. Every refusal is the same NULL. The contact counts as
-- one made by link: both are adults, who may meet that way. After a "no", the same person cannot ask
-- again for 30 days.
CREATE OR REPLACE FUNCTION messenger_request_person(
  p_listing     TEXT,
  p_rules       JSONB,
  p_per_day     INTEGER,
  p_new_per_day INTEGER,
  p_new_days    INTEGER,
  p_pending_max INTEGER
)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
DECLARE
  v_me    TEXT := messenger_me();
  v_other TEXT;
  v_known messenger_contacts%ROWTYPE;
  v_limit INTEGER;
  v_id    TEXT := gen_random_uuid()::text;
BEGIN
  PERFORM messenger_lock_account(v_me);
  SELECT account_id INTO v_other FROM messenger_listings WHERE id = p_listing;
  IF NOT FOUND OR v_other = v_me OR messenger_people_access(p_rules) <> 'listed' THEN
    RETURN NULL;
  END IF;
  PERFORM messenger_lock_pair(v_me, v_other);
  PERFORM 1 FROM accounts WHERE id = v_other FOR KEY SHARE;
  IF messenger_active_band(v_other, p_rules) IS DISTINCT FROM '18+'
    OR NOT messenger_pair_allows(v_me, v_other, 'link', p_rules) THEN
    RETURN NULL;
  END IF;

  SELECT * INTO v_known
  FROM messenger_contacts
  WHERE account_low = LEAST(v_me COLLATE "C", v_other COLLATE "C")
    AND account_high = GREATEST(v_me COLLATE "C", v_other COLLATE "C");
  IF v_known.status IN ('requested', 'accepted')
    OR (
      v_known.status = 'declined'
      AND v_known.requested_by = v_me
      AND v_known.updated_at > NOW() - INTERVAL '30 days'
    ) THEN
    RETURN NULL;
  END IF;

  SELECT CASE
      WHEN created_at > NOW() - p_new_days * INTERVAL '1 day' THEN LEAST(p_new_per_day, p_per_day)
      ELSE p_per_day
    END
  INTO v_limit
  FROM accounts
  WHERE id = v_me;
  DELETE FROM messenger_people_requests
  WHERE account_id = v_me AND created_at < NOW() - INTERVAL '1 day';
  IF (SELECT COUNT(*) FROM messenger_people_requests WHERE account_id = v_me) >= v_limit THEN
    RETURN NULL;
  END IF;
  IF EXISTS (
    SELECT 1
    FROM unnest(ARRAY[v_me, v_other]) AS who(account)
    WHERE (
      SELECT COUNT(*) FROM messenger_contacts c
      WHERE c.status = 'requested' AND who.account IN (c.account_low, c.account_high)
    ) >= p_pending_max
  ) THEN
    RETURN NULL;
  END IF;

  INSERT INTO messenger_people_requests (account_id) VALUES (v_me);
  INSERT INTO messenger_contacts (account_low, account_high, id, status, requested_by, method)
  VALUES (
    LEAST(v_me COLLATE "C", v_other COLLATE "C"),
    GREATEST(v_me COLLATE "C", v_other COLLATE "C"),
    v_id,
    'requested',
    v_me,
    'link'
  )
  ON CONFLICT (account_low, account_high) DO UPDATE
  SET id = EXCLUDED.id,
      status = 'requested',
      requested_by = EXCLUDED.requested_by,
      method = EXCLUDED.method,
      updated_at = NOW();
  RETURN v_id;
END;
$$;

REVOKE ALL ON FUNCTION messenger_people_access(JSONB) FROM PUBLIC;
REVOKE ALL ON FUNCTION messenger_join_people(JSONB) FROM PUBLIC;
REVOKE ALL ON FUNCTION messenger_leave_people() FROM PUBLIC;
REVOKE ALL ON FUNCTION messenger_list_people(JSONB) FROM PUBLIC;
REVOKE ALL ON FUNCTION messenger_request_person(TEXT, JSONB, INTEGER, INTEGER, INTEGER, INTEGER)
  FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dayflow_app') THEN
    GRANT EXECUTE ON FUNCTION messenger_people_access(JSONB) TO dayflow_app;
    GRANT EXECUTE ON FUNCTION messenger_join_people(JSONB) TO dayflow_app;
    GRANT EXECUTE ON FUNCTION messenger_leave_people() TO dayflow_app;
    GRANT EXECUTE ON FUNCTION messenger_list_people(JSONB) TO dayflow_app;
    GRANT EXECUTE ON FUNCTION
      messenger_request_person(TEXT, JSONB, INTEGER, INTEGER, INTEGER, INTEGER) TO dayflow_app;
  END IF;
END;
$$;
