-- Encrypted per-account Glance assistant memory (preferences, notes, routines, top patterns).
-- Stored as an AES-256-GCM envelope encrypted with the account's per-user DEK.

CREATE TABLE IF NOT EXISTS account_assistant_memory (
  account_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  ciphertext BYTEA NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE account_assistant_memory ENABLE ROW LEVEL SECURITY;
ALTER TABLE account_assistant_memory FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_assistant_memory ON account_assistant_memory;
CREATE POLICY tenant_assistant_memory ON account_assistant_memory
  USING (account_id = current_setting('app.current_account_id', true))
  WITH CHECK (account_id = current_setting('app.current_account_id', true));

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dayflow_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON account_assistant_memory TO dayflow_app;
  END IF;
END $$;
