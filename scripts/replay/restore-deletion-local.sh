#!/bin/bash
# Local proof (Round 6 R6-7, owner 2026-12-12): a deleted account does not come back after restoring an OLDER backup.
# Uses a local replay container only (never staging/production). DB=<container> (default nearby-v624).
# Steps: account A with private data -> backup -> A deleted the normal way -> restore the backup into a fresh database ->
# (1) the restored copy alone does NOT list A (the defect the script now refuses on), (2) with the outside record it does,
# (3) queue + the normal deletion steps -> A's profile, private rows and sign-in are gone; (4) same with a ledger file.
set -u
DB=${DB:-nearby-v624}; W=$(cd "$(dirname "$0")/../.." && pwd); OUT=${OUT:-/tmp/restore-deletion}; mkdir -p "$OUT"
P() { docker exec -i -e PGPASSWORD=postgres $DB psql -h localhost -U postgres -XAt -v ON_ERROR_STOP=1 -d "${1:-postgres}"; }
IP=$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' $DB)
LIVE=postgres://postgres:postgres@$IP:5432/postgres; REST=postgres://postgres:postgres@$IP:5432/restored
export NEARBY_PG_MODULE=${NEARBY_PG_MODULE:-/workspaces/.nearby-verify/pgmod/node_modules/pg}
pass=0; fail=0; ok() { echo "PASS $*"; pass=$((pass+1)); }; bad() { echo "FAIL $*"; fail=$((fail+1)); }
A=$(cat /proc/sys/kernel/random/uuid)
P <<SQL >/dev/null || { echo 'fixture failed'; exit 1; }
begin;
select set_config('app.trusted_update', 'on', false);
insert into auth.users (id, aud, role, email, created_at) values ('$A', 'authenticated', 'authenticated', 'restore-$A@journey.invalid', now());
insert into profiles (id, display_name, birthdate, created_at, terms_accepted_at, timezone, bio)
  values ('$A', 'Restore Test', date '1994-05-01', now(), now(), 'America/New_York', 'PRIVATE-BIO-$A');
insert into behavior_events (id, user_id, event_type, entity_type, entity_id, category) values (gen_random_uuid(), '$A', 'open', 'gathering', gen_random_uuid(), 'Coffee');
commit;
SQL
docker exec -e PGPASSWORD=postgres $DB pg_dump -h localhost -U postgres -Fc -d postgres -f /tmp/backup.dump || { echo "backup failed"; exit 1; }
T=$(date -u +%Y-%m-%dT%H:%M:%SZ); sleep 1
P <<SQL >/dev/null
delete from profiles where id = '$A';
delete from auth.users where id = '$A';
SQL
[ "$(echo "select count(*) from private.deleted_accounts where user_id = '$A'" | P)" = 1 ] && ok "live: deletion recorded" || bad "live: deletion not recorded"
restore() {
  docker exec -e PGPASSWORD=postgres $DB psql -h localhost -U postgres -XAtq -c "drop database if exists restored" -c "create database restored" >/dev/null
  docker exec -e PGPASSWORD=postgres $DB pg_restore -h localhost -U postgres -d restored --no-owner /tmp/backup.dump > "$OUT/restore.log" 2>&1
  [ "$(echo "select count(*) from auth.users where id = '$A'" | P restored)" = 1 ] && ok "restored: account A is back" || bad "restored: A missing (restore failed? see $OUT/restore.log)"
  [ "$(echo "select (select count(*) from profiles where bio = 'PRIVATE-BIO-$A') + (select count(*) from behavior_events where user_id = '$A')" | P restored)" = 2 ] \
    && ok "restored: A's private bio + activity row are back too" || bad "restored: A's private data not back (fixture?)"
}
restore
[ "$(echo "select count(*) from private.deleted_accounts where user_id = '$A'" | P restored)" = 0 ] \
  && ok "restored copy of the record lacks A (it predates the deletion: the defect)" || bad "restored record unexpectedly has A"
cd "$W"
NEARBY_RESTORED_DB_URL=$REST node scripts/backup/reapply-deletions.js --backup-taken-at=$T > "$OUT/no-source.out" 2>&1; rc=$?
[ $rc = 4 ] && ok "no outside record: script refuses (exit 4)" || bad "no outside record: exit $rc"
NEARBY_RESTORED_DB_URL=$REST node scripts/backup/reapply-deletions.js --backup-taken-at=$T --deletions-from-url=$LIVE > "$OUT/dry.out" 2>&1
grep -q "$A" "$OUT/dry.out" && ok "with the live record: dry run lists A" || bad "dry run misses A"
APPROVAL=$(grep -o 'approval=[^ ]*' "$OUT/dry.out" | cut -d= -f2)
NEARBY_RESTORED_DB_URL=$REST node scripts/backup/reapply-deletions.js --backup-taken-at=$T --deletions-from-url=$LIVE --apply --approval=$APPROVAL > "$OUT/apply.out" 2>&1
# the hourly job's normal steps for a due request (delete-account: profile, then the sign-in account)
P restored <<SQL >/dev/null
delete from profiles where id in (select user_id from private.account_deletion_requests where status = 'pending' and purge_at <= now());
delete from auth.users where id in (select user_id from private.account_deletion_requests where status = 'pending' and purge_at <= now());
SQL
left=$(echo "select (select count(*) from auth.users where id = '$A') + (select count(*) from profiles where id = '$A' or bio like '%$A%') + (select count(*) from behavior_events where user_id = '$A')" | P restored)
[ "$left" = 0 ] && ok "after re-apply + deletion job: A's sign-in, profile and private rows are gone" || bad "A still has $left row(s)"
NEARBY_RESTORED_DB_URL=$REST node scripts/backup/reapply-deletions.js --backup-taken-at=$T --deletions-from-url=$LIVE > "$OUT/after.out" 2>&1
grep -q "^0 deleted account" "$OUT/after.out" && ok "dry run afterwards lists 0" || bad "dry run afterwards: $(head -1 $OUT/after.out)"
# the live database is gone: the ledger file written after the deletion is the outside record
NEARBY_LEDGER_DB_URL=$LIVE node scripts/backup/reapply-deletions.js --export-ledger=$OUT/ledger.json > /dev/null
[ "$(stat -c %a $OUT/ledger.json)" = 600 ] && ok "ledger file mode 600" || bad "ledger mode $(stat -c %a $OUT/ledger.json)"
node -e "const f=require('$OUT/ledger.json');const k=Object.keys(f.deletions[0]||{}).sort().join();process.exit(k==='at,id'?0:1)" \
  && ok "ledger holds ids + times only" || bad "ledger has other fields"
restore
NEARBY_RESTORED_DB_URL=$REST node scripts/backup/reapply-deletions.js --backup-taken-at=$T --deletions-file=$OUT/ledger.json > "$OUT/file.out" 2>&1
grep -q "$A" "$OUT/file.out" && ok "with only the ledger file: dry run lists A" || bad "ledger file path misses A"
docker exec -e PGPASSWORD=postgres $DB psql -h localhost -U postgres -XAtq -c "drop database if exists restored" >/dev/null
docker exec $DB rm -f /tmp/backup.dump; rm -f "$OUT/ledger.json"
echo "restore-deletion: $pass passed, $fail failed"; [ $fail = 0 ]
