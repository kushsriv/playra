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
run -1 -o /dev/null -f ../schema.sql
# an account from before the filters existed must not make the second run roll back
old="'00000000-0000-0000-0000-0000000000ff'"
run -c "insert into auth.users(id) values ($old); alter table profiles disable trigger user;
  insert into profiles(id, name, age_bracket, discord_handle) values ($old, 'fuck', 'under_13', 'typed in');
  alter table profiles enable trigger user"
run -1 -o /dev/null -f ../schema.sql
run -c "delete from auth.users where id = $old"
PGOPTIONS="-c role=postgres" run -f attacks.sql 2>&1 | sed -E 's/^psql:[^ ]+ NOTICE:  //'
