#!/usr/bin/env bash
# Loads schema.sql twice into a throwaway database (it must be safe to re-run), then attacks it.
# Everything is owned by postgres, as on Supabase, whoever runs this.
# Needs a local Postgres you may create databases on: PGHOST, PGUSER and so on are respected.
set -euo pipefail
cd "$(dirname "$0")"
db=playra_test_$$
createdb "$db"
trap 'dropdb --force "$db"' EXIT
export PGOPTIONS="-c role=postgres -c client_min_messages=warning"   # schema.sql says "skipping" a lot on a first run
run(){ psql -d "$db" -v ON_ERROR_STOP=1 -q "$@"; }
run -f stub.sql
for pass in 1 2; do run -1 -f ../schema.sql ; done
PGOPTIONS="-c role=postgres" run -f attacks.sql 2>&1 | sed -E 's/^psql:[^ ]+ NOTICE:  //'
