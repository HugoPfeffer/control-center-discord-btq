#!/bin/bash
# Runs once, on first start of an empty data volume, as the postgres superuser.
# Creates platform_cp, the only role application code ever uses directly.
# Its password comes from PLATFORM_CP_PASSWORD_FILE if present, else from the
# control plane's PLATFORM_DB_URL is expected to match the fallback below.
set -euo pipefail

password="$(cat /run/secrets/postgres_password)"

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<SQL
create role platform_cp login createrole password '${password}';
grant create on database platform to platform_cp;
revoke create on schema public from public;
SQL
