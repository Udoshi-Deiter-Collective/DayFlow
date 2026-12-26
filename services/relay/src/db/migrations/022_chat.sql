-- DayFlow Relay — Migration 022: chat. Every account can reach every other account.
-- (021 is taken by the unmerged guest-link branch.)
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS chat_rooms (
  id              TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  is_group        BOOLEAN NOT NULL,
  title           TEXT,
  -- The two account IDs of a direct chat, so that a pair has one.
  dm_key          TEXT UNIQUE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_message_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS chat_members (
  room_id    TEXT NOT NULL REFERENCES chat_rooms(id) ON DELETE CASCADE,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  read_id    BIGINT NOT NULL DEFAULT 0,
  PRIMARY KEY (room_id, account_id)
);
CREATE INDEX IF NOT EXISTS chat_members_account_ix ON chat_members(account_id);

CREATE TABLE IF NOT EXISTS chat_messages (
  id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  room_id    TEXT NOT NULL REFERENCES chat_rooms(id) ON DELETE CASCADE,
  sender_id  TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL CHECK (kind IN ('text', 'file', 'call')),
  body       TEXT NOT NULL DEFAULT '',
  file_id    TEXT,
  file_name  TEXT,
  file_mime  TEXT,
  file_size  BIGINT,
  client_id  TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- A retried send is the same message.
  UNIQUE (sender_id, client_id)
);
CREATE INDEX IF NOT EXISTS chat_messages_room_ix ON chat_messages(room_id, id DESC);
CREATE INDEX IF NOT EXISTS chat_messages_file_ix ON chat_messages(file_id) WHERE file_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS chat_push (
  endpoint   TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE
);

-- `accounts` shows each session only its own row. This shows every session the names of all.
CREATE OR REPLACE FUNCTION chat_people()
RETURNS TABLE(id TEXT, name TEXT)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
  SELECT a.id,
         COALESCE(NULLIF(btrim(a.display_name), ''), p.display_name, split_part(a.email, '@', 1))
  FROM accounts a
  LEFT JOIN messaging_profiles p ON p.account_id = a.id
  WHERE a.suspended_at IS NULL AND a.deletion_requested_at IS NULL;
$$;

REVOKE ALL ON FUNCTION chat_people() FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dayflow_app') THEN
    GRANT EXECUTE ON FUNCTION chat_people() TO dayflow_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON chat_rooms, chat_members, chat_messages, chat_push
      TO dayflow_app;
  END IF;
END;
$$;
