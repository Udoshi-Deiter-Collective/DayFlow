-- DayFlow Relay — Migration 006: end-to-end encrypted content sync (ADR-0007).
-- Everything here is ciphertext the relay cannot open. One vault per account; replacing or deleting
-- it removes its changes and files.

CREATE TABLE IF NOT EXISTS sync_vaults (
  account_id    TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  id            TEXT NOT NULL,
  kdf           TEXT NOT NULL,
  salt          BYTEA NOT NULL,
  by_passphrase BYTEA NOT NULL,
  by_recovery   BYTEA NOT NULL,
  last_seq      BIGINT NOT NULL DEFAULT 0,
  bytes         BIGINT NOT NULL DEFAULT 0,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS sync_items (
  account_id TEXT NOT NULL REFERENCES sync_vaults(account_id) ON DELETE CASCADE,
  seq        BIGINT NOT NULL,
  doc        TEXT NOT NULL,
  data       BYTEA NOT NULL,
  PRIMARY KEY (account_id, seq)
);
CREATE INDEX IF NOT EXISTS idx_sync_items_doc ON sync_items(account_id, doc, seq);

CREATE TABLE IF NOT EXISTS sync_files (
  account_id TEXT NOT NULL REFERENCES sync_vaults(account_id) ON DELETE CASCADE,
  tag        TEXT NOT NULL,
  data       BYTEA NOT NULL,
  PRIMARY KEY (account_id, tag)
);

ALTER TABLE sync_vaults ENABLE ROW LEVEL SECURITY;
ALTER TABLE sync_vaults FORCE ROW LEVEL SECURITY;
ALTER TABLE sync_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE sync_items FORCE ROW LEVEL SECURITY;
ALTER TABLE sync_files ENABLE ROW LEVEL SECURITY;
ALTER TABLE sync_files FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_sync_vaults ON sync_vaults;
CREATE POLICY tenant_sync_vaults ON sync_vaults
  USING (account_id = current_setting('app.current_account_id', true))
  WITH CHECK (account_id = current_setting('app.current_account_id', true));
DROP POLICY IF EXISTS tenant_sync_items ON sync_items;
CREATE POLICY tenant_sync_items ON sync_items
  USING (account_id = current_setting('app.current_account_id', true))
  WITH CHECK (account_id = current_setting('app.current_account_id', true));
DROP POLICY IF EXISTS tenant_sync_files ON sync_files;
CREATE POLICY tenant_sync_files ON sync_files
  USING (account_id = current_setting('app.current_account_id', true))
  WITH CHECK (account_id = current_setting('app.current_account_id', true));

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dayflow_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON sync_vaults, sync_items, sync_files TO dayflow_app;
  END IF;
END $$;
