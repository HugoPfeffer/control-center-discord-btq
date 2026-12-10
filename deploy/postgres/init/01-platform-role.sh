#!/bin/bash
# Runs once, on first start of an empty data volume, as the postgres superuser.
# Creates platform_cp, the only role application code ever uses directly.
# Its password is the contents of the postgres_password secret. PLATFORM_DB_URL in
# env/platform.env must use the same value.
set -euo pipefail

password="$(cat /run/secrets/postgres_password)"

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<SQL
create role platform_cp login createrole password '${password}';
grant create on database platform to platform_cp;
revoke create on schema public from public;
SQL
