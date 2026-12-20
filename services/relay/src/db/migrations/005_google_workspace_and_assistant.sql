-- DayFlow Relay — Migration 005: Google Workspace OAuth tokens & expanded Glance AI usage kinds.
-- Tokens are envelope-encrypted at rest with each account's per-user DEK under FORCE RLS.

CREATE TABLE IF NOT EXISTS account_oauth_tokens (
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  provider   TEXT NOT NULL,
  ciphertext BYTEA NOT NULL,
  scopes     TEXT[] NOT NULL DEFAULT '{}',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (account_id, provider)
);

ALTER TABLE account_oauth_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE account_oauth_tokens FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_oauth_tokens ON account_oauth_tokens;
CREATE POLICY tenant_oauth_tokens ON account_oauth_tokens
  USING (account_id = current_setting('app.current_account_id', true))
  WITH CHECK (account_id = current_setting('app.current_account_id', true));

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dayflow_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON account_oauth_tokens TO dayflow_app;
  END IF;
END $$;

-- Expand Glance AI telemetry kinds to include Gemini Live sessions and audio transcription (STT).
ALTER TABLE ai_usage_logs DROP CONSTRAINT IF EXISTS ai_usage_logs_kind_check;
ALTER TABLE ai_usage_logs
  ADD CONSTRAINT ai_usage_logs_kind_check CHECK (kind IN ('chat', 'stream', 'tts', 'live', 'stt'));
