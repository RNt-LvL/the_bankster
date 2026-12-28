#!/bin/bash
# Disposable local PostgreSQL only. No app credentials or remote connections.
set -euo pipefail
umask 077
if [[ $(id -u) == 0 ]]; then echo "Run as an unprivileged user" >&2; exit 1; fi
root=$(mktemp -d /tmp/bankster-restore.XXXXXXXX)
trap 'pg_ctl -D "$root/db" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$root"' EXIT
unset PGPORT PGSERVICE PGOPTIONS PGHOSTADDR PGSSLMODE PGSERVICEFILE PGCLUSTER
export PGHOST=$root PGUSER=postgres PGDATABASE=postgres
initdb -D "$root/db" -U postgres --auth=trust --no-locale -E UTF8 >/dev/null
pg_ctl -D "$root/db" -l "$root/log" -o "-k $root -h ''" start >/dev/null
sql() { psql -X -v ON_ERROR_STOP=1 -qAt -d "$1" "${@:2}"; }
for f in db/migrations/*.sql; do sql postgres -f "$f"; done
# Reuse the same fixtures as the offline projection comparison.
node --input-type=module -e "import {seed} from './tests/rehearsals/restore-fixture.mjs'; console.log(seed)" >"$root/fixture.sql"
sql postgres -f "$root/fixture.sql"
sql postgres <<'SQL'
INSERT INTO telegram_auth_sessions(session_id,telegram_user_id,expires_at,revoked_at) VALUES ('00000000-0000-4000-8000-000000000001',42,now()+interval '1 hour',now());
INSERT INTO telegram_initdata_replays(signature_hash,expires_at) VALUES (repeat('f',64),now()+interval '1 hour');
UPDATE business_customers SET updated_at='2026-01-01 00:00:00.123456+00';
SQL
snapshot() {
  sql "$1" <<'SQL'
SET TIME ZONE 'UTC';
SELECT format('SELECT %L, row_to_json(t)::text FROM public.%I t ORDER BY row_to_json(t)::text COLLATE "C"',tablename,tablename) FROM pg_tables WHERE schemaname='public' ORDER BY tablename \gexec
SQL
}
snapshot postgres >"$root/before"
test "$(cut -d'|' -f1 "$root/before"|sort -u|wc -l)" = 20
grep -q '00:00:00.123456' "$root/before"
pg_dump -Fc -f "$root/fixture.dump" postgres
createdb restored
pg_restore --single-transaction --exit-on-error -d restored "$root/fixture.dump"
snapshot restored >"$root/after"
cmp "$root/before" "$root/after"
for db in postgres restored; do
  sql "$db" -c "SELECT relname,relrowsecurity,relforcerowsecurity,pg_get_userbyid(relowner),coalesce(relacl,acldefault('r',relowner))::text FROM pg_class WHERE relnamespace='public'::regnamespace AND relkind='r' ORDER BY relname; SELECT tablename,policyname,roles,cmd,qual,with_check FROM pg_policies WHERE schemaname='public' ORDER BY 1,2; SELECT tgname,tgenabled,pg_get_triggerdef(oid) FROM pg_trigger WHERE NOT tgisinternal ORDER BY 1,3" >"$root/controls-$db"
done
cmp "$root/controls-postgres" "$root/controls-restored"
echo 'PASS matching table grants, row security policies and custom triggers'
echo 'PASS exact source snapshot, 20 populated tables including session, replay and checkpoint, microseconds preserved'
# Do not replace a source that changed after the archive was taken.
sql postgres -c "UPDATE business_customers SET updated_at=updated_at+interval '1 microsecond'"
snapshot postgres >"$root/changed"
if cmp -s "$root/changed" "$root/after"; then exit 1; fi
echo 'PASS snapshot rejected after a one-microsecond source change'
