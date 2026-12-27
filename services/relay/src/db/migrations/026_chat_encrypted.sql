-- DayFlow Relay — Migration 026: chats whose words are end-to-end encrypted. The relay takes
-- nothing readable from a person into one. Used only with DAYFLOW_CHAT_ENCRYPTION=1.
SET LOCAL lock_timeout = '5s';

ALTER TABLE chat_rooms ADD COLUMN IF NOT EXISTS encrypted BOOLEAN NOT NULL DEFAULT false;

-- Files that a browser sealed before it sent them. Their name, type and key are inside the
-- encrypted message: here is only where the bytes belong, and how many there are.
CREATE TABLE IF NOT EXISTS chat_sealed_files (
  id          TEXT PRIMARY KEY,
  room_id     TEXT NOT NULL REFERENCES chat_rooms(id) ON DELETE CASCADE,
  uploader_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  size        BIGINT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dayflow_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON chat_sealed_files TO dayflow_app;
  END IF;
END;
$$;
