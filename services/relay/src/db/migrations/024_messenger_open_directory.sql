-- DayFlow Relay — Migration 024: the open Matrix directory. Used only with
-- DAYFLOW_MATRIX_OPEN_DIRECTORY=1; nothing calls these otherwise.
SET LOCAL lock_timeout = '5s';

-- Every active account with its Matrix name, giving one to whoever has none. It runs as the owner,
-- because `accounts` and `matrix_identities` show a session only its own row.
CREATE OR REPLACE FUNCTION messenger_open_directory()
RETURNS TABLE(account_id TEXT, localpart TEXT)
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
  INSERT INTO matrix_identities (account_id, localpart)
  SELECT a.id, 'u' || replace(gen_random_uuid()::text, '-', '')
  FROM accounts a
  WHERE a.suspended_at IS NULL AND a.deletion_scheduled_for IS NULL
    AND NOT EXISTS (SELECT 1 FROM matrix_identities i WHERE i.account_id = a.id)
  ON CONFLICT DO NOTHING;

  SELECT i.account_id, i.localpart
  FROM matrix_identities i
  JOIN accounts a ON a.id = i.account_id
  WHERE a.suspended_at IS NULL AND a.deletion_scheduled_for IS NULL;
$$;

CREATE OR REPLACE FUNCTION messenger_open_active(p_localparts TEXT[])
RETURNS SETOF TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
  SELECT i.localpart
  FROM matrix_identities i
  JOIN accounts a ON a.id = i.account_id
  WHERE i.localpart = ANY(p_localparts)
    AND a.suspended_at IS NULL AND a.deletion_scheduled_for IS NULL;
$$;

REVOKE ALL ON FUNCTION messenger_open_directory() FROM PUBLIC;
REVOKE ALL ON FUNCTION messenger_open_active(TEXT[]) FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dayflow_app') THEN
    GRANT EXECUTE ON FUNCTION messenger_open_directory() TO dayflow_app;
    GRANT EXECUTE ON FUNCTION messenger_open_active(TEXT[]) TO dayflow_app;
  END IF;
END $$;
