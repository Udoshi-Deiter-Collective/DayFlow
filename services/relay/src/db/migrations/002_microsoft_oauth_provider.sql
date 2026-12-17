-- Allow Microsoft (Entra ID / personal Microsoft account) as a federated identity provider.
-- 001 is checksum-locked, so the provider CHECK is widened here, forward-only.
-- The constraint name is looked up rather than assumed: 001 declared it inline (unnamed).
DO $$
DECLARE
  c RECORD;
BEGIN
  FOR c IN
    SELECT con.conname
    FROM pg_constraint con
    JOIN pg_class rel ON rel.oid = con.conrelid
    WHERE rel.relname = 'auth_identities'
      AND con.contype = 'c'
      AND pg_get_constraintdef(con.oid) ILIKE '%provider%'
  LOOP
    EXECUTE format('ALTER TABLE auth_identities DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;

ALTER TABLE auth_identities
  ADD CONSTRAINT auth_identities_provider_check
  CHECK (provider IN ('google', 'apple', 'github', 'microsoft'));
