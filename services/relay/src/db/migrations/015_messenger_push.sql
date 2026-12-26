-- DayFlow Relay — Migration 015: push subscriptions for the messenger (DF-168).
-- What is kept: where to send an empty push, the quiet hours, which chats the person raised, and
-- when something was pushed. No message, name or text. With the messenger off these stay empty.

CREATE TABLE IF NOT EXISTS messenger_push_subscriptions (
  device_id   TEXT PRIMARY KEY REFERENCES devices(id) ON DELETE CASCADE,
  account_id  TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  pushkey     TEXT NOT NULL UNIQUE CHECK (pushkey ~ '^[A-Za-z0-9_-]{43}$'),
  endpoint    TEXT NOT NULL CHECK (length(endpoint) <= 2048),
  quiet_start INTEGER NOT NULL CHECK (quiet_start BETWEEN 0 AND 1439),
  quiet_end   INTEGER NOT NULL CHECK (quiet_end BETWEEN 0 AND 1439),
  time_zone   TEXT NOT NULL CHECK (length(time_zone) <= 64),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS messenger_raised_rooms (
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  room_id    TEXT NOT NULL CHECK (length(room_id) <= 255),
  PRIMARY KEY (account_id, room_id)
);

CREATE TABLE IF NOT EXISTS messenger_push_log (
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  sent_at    TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS messenger_push_log_ix ON messenger_push_log(account_id, sent_at);

ALTER TABLE messenger_push_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE messenger_raised_rooms ENABLE ROW LEVEL SECURITY;
ALTER TABLE messenger_push_log ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_messenger_push ON messenger_push_subscriptions;
CREATE POLICY tenant_messenger_push ON messenger_push_subscriptions
  USING (account_id = current_setting('app.current_account_id', true))
  WITH CHECK (account_id = current_setting('app.current_account_id', true));
DROP POLICY IF EXISTS tenant_messenger_raised ON messenger_raised_rooms;
CREATE POLICY tenant_messenger_raised ON messenger_raised_rooms
  USING (account_id = current_setting('app.current_account_id', true))
  WITH CHECK (account_id = current_setting('app.current_account_id', true));
DROP POLICY IF EXISTS tenant_messenger_push_log ON messenger_push_log;
CREATE POLICY tenant_messenger_push_log ON messenger_push_log
  USING (account_id = current_setting('app.current_account_id', true))
  WITH CHECK (account_id = current_setting('app.current_account_id', true));

-- Synapse's report names a pushkey and no account. Joined with matrix_devices, whose row goes when
-- the device, the sign-in or the account ends, so an ended session is never pushed.
CREATE OR REPLACE FUNCTION messenger_push_target(p_pushkey TEXT)
RETURNS TABLE (account_id TEXT, device_id TEXT, endpoint TEXT, quiet_start INTEGER,
               quiet_end INTEGER, time_zone TEXT)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
  SELECT s.account_id, s.device_id, s.endpoint, s.quiet_start, s.quiet_end, s.time_zone
  FROM messenger_push_subscriptions s
  JOIN matrix_devices m ON m.device_id = s.device_id
  WHERE s.pushkey = p_pushkey;
$$;

REVOKE ALL ON FUNCTION messenger_push_target(TEXT) FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dayflow_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE
      ON messenger_push_subscriptions, messenger_raised_rooms, messenger_push_log TO dayflow_app;
    GRANT EXECUTE ON FUNCTION messenger_push_target(TEXT) TO dayflow_app;
  END IF;
END;
$$;
