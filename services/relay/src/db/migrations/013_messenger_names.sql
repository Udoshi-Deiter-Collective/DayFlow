-- DayFlow Relay — Migration 013: the names of people in a group (ADR-0015).
-- The relay asks Synapse who has joined a group, and this function for exactly those people. The
-- numbers 010 to 012 belong to plans that are carried out later. The order does not matter.
--
-- It looks at neither blocks nor suspensions nor reviews: a name that disappears would show them.

CREATE OR REPLACE FUNCTION messenger_names(p_localparts TEXT[])
RETURNS TABLE (localpart TEXT, display_name TEXT)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
  SELECT i.localpart, p.display_name
  FROM matrix_identities i
  JOIN messaging_profiles p ON p.account_id = i.account_id
  WHERE i.localpart = ANY(p_localparts);
$$;

REVOKE ALL ON FUNCTION messenger_names(TEXT[]) FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dayflow_app') THEN
    GRANT EXECUTE ON FUNCTION messenger_names(TEXT[]) TO dayflow_app;
  END IF;
END;
$$;
