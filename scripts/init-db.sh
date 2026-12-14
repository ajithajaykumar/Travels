#!/bin/bash
set -euo pipefail

# Credentials are passed as psql variables (never interpolated raw into SQL text).
# %I / %L in format() and \gexec quote the identifier and password literal safely,
# so a password containing quotes cannot break or inject into the CREATE ROLE.
psql -v ON_ERROR_STOP=1 \
     -v app_user="$POSTGRES_APP_USER" \
     -v app_pass="$POSTGRES_APP_PASSWORD" \
     -v owner="$POSTGRES_USER" \
     --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<-'EOSQL'
    SELECT format(
        'CREATE ROLE %I WITH LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT',
        :'app_user', :'app_pass'
    )
    WHERE NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = :'app_user')
    \gexec

    REVOKE ALL ON SCHEMA public FROM PUBLIC;
    GRANT USAGE ON SCHEMA public TO :"app_user";
    ALTER DEFAULT PRIVILEGES FOR ROLE :"owner" IN SCHEMA public
        GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO :"app_user";
    ALTER DEFAULT PRIVILEGES FOR ROLE :"owner" IN SCHEMA public
        GRANT USAGE, SELECT ON SEQUENCES TO :"app_user";
EOSQL
