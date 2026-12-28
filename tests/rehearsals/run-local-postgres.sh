#!/bin/bash
# Run from repository root as an unprivileged user with PostgreSQL 17 tools on PATH.
set -eu
umask 077
root=$(mktemp -d /tmp/bankster-pg.XXXXXXXX)
trap 'pg_ctl -D "$root/db" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$root"' EXIT
initdb -D "$root/db" -U postgres --auth=trust --no-locale -E UTF8 >/dev/null
pg_ctl -D "$root/db" -l "$root/log" -o "-k $root -h ''" start >/dev/null
unset PGPORT PGSERVICE PGOPTIONS PGHOSTADDR PGSSLMODE
export PGHOST=$root PGUSER=postgres PGDATABASE=postgres
export BANKSTER_RUN_POSTGRES_INTEGRATION=1 DATABASE_URL=postgresql:///postgres
createdb fixture_dual
for phase in seed recover resume verify; do
  code=0
  node tests/rehearsals/global-parity.mjs --dual "$phase" || code=$?
  case $phase:$code in seed:76|recover:74|resume:75|verify:0) ;; *) exit 1;; esac
done
createdb fixture_team
node tests/rehearsals/team-b2b.mjs --local-postgres
createdb fixture_restart
exit_code=0
node tests/rehearsals/team-restart.mjs seed || exit_code=$?
[ "$exit_code" -eq 73 ] || exit 1
pg_ctl -D "$root/db" -m fast stop >/dev/null
pg_ctl -D "$root/db" -l "$root/log" -o "-k $root -h ''" start >/dev/null
node tests/rehearsals/team-restart.mjs resume
node tests/rehearsals/team-restart.mjs verify
createdb fixture_reverse
node tests/rehearsals/reverse-b2b.mjs --local-postgres
node tests/rehearsals/import-b2b.mjs --local-postgres
node --experimental-strip-types --test tests/postgres-rls-concurrency.test.ts
