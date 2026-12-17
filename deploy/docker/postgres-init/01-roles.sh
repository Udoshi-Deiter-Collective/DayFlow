#!/bin/sh
set -eu

# Creates the non-DDL, NOBYPASSRLS runtime role (PRD §17.2 / AUTH-AND-USER-MANAGEMENT-SPEC §4.1).
# Runs once when the Postgres data directory is first initialized.
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
  -v app_pass="$POSTGRES_APP_PASSWORD" \
  -v db_name="$POSTGRES_DB" <<'EOSQL'
SELECT format(
  'CREATE ROLE widgethub_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS PASSWORD %L',
  :'app_pass'
)
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'widgethub_app')
\gexec

REVOKE CREATE ON SCHEMA public FROM PUBLIC;
REVOKE CREATE ON SCHEMA public FROM widgethub_app;
SELECT format('GRANT CONNECT ON DATABASE %I TO widgethub_app', :'db_name') \gexec
GRANT USAGE ON SCHEMA public TO widgethub_app;
EOSQL
