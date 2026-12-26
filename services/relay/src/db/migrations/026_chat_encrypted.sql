-- DayFlow Relay — Migration 026: chats whose words are end-to-end encrypted. The relay takes
-- nothing readable from a person into one. Used only with DAYFLOW_CHAT_ENCRYPTION=1.
SET LOCAL lock_timeout = '5s';

ALTER TABLE chat_rooms ADD COLUMN IF NOT EXISTS encrypted BOOLEAN NOT NULL DEFAULT false;
