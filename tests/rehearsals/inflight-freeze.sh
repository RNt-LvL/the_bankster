#!/bin/bash
# Local, disposable PostgreSQL only. Test a writer already in progress when a freeze begins.
set -euo pipefail
umask 077
if [[ $(id -u) == 0 ]]; then exit 1; fi
root=$(mktemp -d /tmp/bankster-freeze.XXXXXXXX)
trap 'pg_ctl -D "$root/db" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$root"' EXIT
unset PGPORT PGSERVICE PGOPTIONS PGHOSTADDR PGSSLMODE PGSERVICEFILE PGCLUSTER
export PGHOST=$root PGUSER=postgres PGDATABASE=postgres
initdb -D "$root/db" -U postgres --auth=trust --no-locale -E UTF8 >/dev/null
pg_ctl -D "$root/db" -l "$root/log" -o "-k $root -h ''" start >/dev/null
sql() { psql -X -v ON_ERROR_STOP=1 -qAt "$@"; }
for f in db/migrations/*.sql; do sql -f "$f"; done
node --input-type=module -e "import {seed} from './tests/rehearsals/restore-fixture.mjs'; console.log(seed)" | sql
sql -c "CREATE FUNCTION fixture_stop() RETURNS trigger LANGUAGE plpgsql AS \$\$ BEGIN RAISE EXCEPTION 'FROZEN'; END \$\$;"
# Synchronize through the connection, not a timing assumption.
coproc WRITE { sql; }
exec 3>&${WRITE[1]} 4<&${WRITE[0]}
printf '%s\n' "BEGIN; UPDATE business_customers SET name='inflight' WHERE id='c'; SELECT 'held';" >&3
read -r held <&4; test "$held" = held
freeze_tables() {
PGAPPNAME=fixture_freeze sql -v budget="$1" <<'SQL'
BEGIN;
SET LOCAL lock_timeout=:'budget';
SELECT format('LOCK TABLE public.%I IN ACCESS EXCLUSIVE MODE',tablename) FROM pg_tables WHERE schemaname='public' AND tablename NOT IN ('telegram_auth_sessions','telegram_initdata_replays') ORDER BY 1 \gexec
SELECT format('CREATE TRIGGER fixture_freeze BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON public.%I FOR EACH STATEMENT EXECUTE FUNCTION fixture_stop()',tablename) FROM pg_tables WHERE schemaname='public' AND tablename NOT IN ('telegram_auth_sessions','telegram_initdata_replays') ORDER BY 1 \gexec
COMMIT;
SQL
}
if freeze_tables 150ms 2>"$root/timeout"; then exit 1; fi
grep -q 'lock timeout' "$root/timeout"
test "$(sql -c "SELECT count(*) FROM pg_trigger WHERE tgname='fixture_freeze'")" = 0
echo 'PASS failed freeze rolled back, no partial barriers'
freeze_tables 10s &
freeze=$!
for i in {1..50}; do
  waiting=$(sql -c "SELECT count(*) FROM pg_stat_activity WHERE application_name='fixture_freeze' AND wait_event_type='Lock'")
  if [[ $waiting = 1 ]]; then break; fi
  sleep 0.05
done
test "$waiting" = 1
printf '%s\n' 'COMMIT; \q' >&3
wait "$freeze"
test "$(sql -c "SELECT name FROM business_customers WHERE id='c'")" = inflight
test "$(sql -c "SELECT count(*) FROM pg_trigger WHERE tgname='fixture_freeze' AND tgenabled='O'")" = 18
if sql -c "UPDATE business_customers SET name='late' WHERE id='c'" 2>"$root/error"; then exit 1; fi
grep -q FROZEN "$root/error"
for table in $(sql -c "SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename NOT IN ('telegram_auth_sessions','telegram_initdata_replays')"); do
  if sql -c "DELETE FROM public.$table WHERE false" 2>"$root/error"; then exit 1; fi
  grep -q FROZEN "$root/error"
done
# Auth state remains separate; it is not part of the frozen business snapshot.
sql -c "INSERT INTO telegram_initdata_replays(signature_hash,expires_at) VALUES (repeat('f',64),now()+interval '1 hour')"
echo 'PASS in-flight write drained before freeze; 18 barriers active; late write rejected, separate replay still writable'
