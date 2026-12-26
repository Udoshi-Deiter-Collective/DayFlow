-- DayFlow Relay — Migration 023: reactions, meeting invite cards, and messages sent without a preview.
SET LOCAL lock_timeout = '5s';

ALTER TABLE chat_messages DROP CONSTRAINT IF EXISTS chat_messages_kind_check;
ALTER TABLE chat_messages
  ADD CONSTRAINT chat_messages_kind_check CHECK (kind IN ('text', 'file', 'call', 'invite'));
ALTER TABLE chat_messages ADD COLUMN IF NOT EXISTS no_preview BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS chat_reactions (
  message_id BIGINT NOT NULL REFERENCES chat_messages(id) ON DELETE CASCADE,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  emoji      TEXT NOT NULL,
  PRIMARY KEY (message_id, account_id, emoji)
);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dayflow_app') THEN
    GRANT SELECT, INSERT, DELETE ON chat_reactions TO dayflow_app;
  END IF;
END;
$$;
