#!/bin/bash
# Local end-to-end proof (owner, 2026-12-12 evening): a production backup never leaves unencrypted data on persistent
# disk, whether it succeeds, fails, is killed mid-dump, is killed mid-encryption, or the machine restarts.
# Source = a local stand-in database holding a unique canary string (never production). After every scenario the
# persistent locations are scanned: the backup folder, /tmp, $HOME, the restore container's writable layer and its
# Docker log. Plaintext = the canary in any file, a raw pg_dump archive (magic PGDMP), or a credential file name.
#   bash scripts/backup/plaintext-ram-local.sh
set -uo pipefail
REPO=$(cd "$(dirname "$0")/../.." && pwd); B="$REPO/scripts/backup"
T=/workspaces/.nearby-verify/v628/plaintext-ram; rm -rf "$T"; mkdir -p "$T/out"; chmod 700 "$T" "$T/out"
export OUT="$T/out" BACKUP_RAM=/run/nearby-backup-test RESTORE_NAME=nearby-restore-ptest GUARD_ROOTS="$T/out /run/nearby-backup-test"
export SOURCE_NETWORK=nearby-ptest-net SOURCE_URL_FILE="$T/src.url"
CANARY="NEARBYCANARY$(head -c 12 /dev/urandom | od -An -tx1 | tr -d ' \n')"
IMG=public.ecr.aws/supabase/postgres:17.6.1.003
pass=0; fail=0
ok() { if [ "$1" = 0 ]; then pass=$((pass+1)); echo "PASS $2"; else fail=$((fail+1)); echo "FAIL $2"; fi; }
cleanup() { docker rm -f nearby-ptest-src nearby-restore-ptest >/dev/null 2>&1; docker network rm nearby-ptest-net >/dev/null 2>&1
  mountpoint -q "$BACKUP_RAM" && sudo -n umount "$BACKUP_RAM"; sudo -n rmdir "$BACKUP_RAM" 2>/dev/null; true; }
trap cleanup EXIT
cleanup

# persistent-disk scan: every file on every persistent filesystem that changed since the test started (incl. Docker's
# storage: container layers + logs; all the places this user, Docker or the sudo commands used here can write) is checked for the canary, a raw pg_dump archive (magic PGDMP) or a credential file
# name. Prints offending paths (none = clean). The source stand-in keeps its data in memory with logging off.
MARK="$T/.start"; touch "$MARK"; sleep 1
scan() {
  local f
  for root in /home /root /var/tmp /workspaces /tmp /var/lib/docker /vscode; do sudo -n find "$root" -xdev -type f -newer "$MARK" 2>/dev/null; done \
    | grep -v -E "^(/proc|/sys|$T/src.url$|$T/[a-z0-9]+\.log$)" | sort -u > "$T/changed.list"
  while IFS= read -r f; do
    case $(basename "$f") in .env.??????|.url.??????|.tok.??????|.key.??????|.passphrase|.role) echo "credential-file:$f"; continue;; esac
    sudo -n grep -q --binary-files=text "$CANARY" "$f" 2>/dev/null && { echo "canary:$f"; continue; }
    [ "$(sudo -n head -c 5 "$f" 2>/dev/null)" = PGDMP ] && echo "raw-dump:$f"
  done < "$T/changed.list"
}
clean_disk() { local s; s=$(scan); [ -z "$s" ] && return 0; echo "$s" | sed 's/^/   on disk: /'; return 1; }

# source stand-in
docker network create --internal nearby-ptest-net >/dev/null
docker run -d --name nearby-ptest-src --network nearby-ptest-net --log-driver none --tmpfs /var/lib/postgresql/data -e POSTGRES_PASSWORD=postgres $IMG >/dev/null
for i in $(seq 1 90); do [ "$(docker inspect -f '{{.State.Health.Status}}' nearby-ptest-src)" = healthy ] && break; sleep 2; done
docker exec -i -e PGPASSWORD=postgres nearby-ptest-src psql -h localhost -U supabase_admin -d postgres -q -v ON_ERROR_STOP=1 -v c="$CANARY" <<'SQL'
create schema if not exists private;
create extension if not exists pg_cron;
select cron.schedule('ptest-job', '0 3 * * *', 'select 1');
create table public.profiles_canary (id int primary key, bio text);
insert into public.profiles_canary select g, :'c' || ' private bio ' || g from generate_series(1, 2000) g;
create table private.secrets_canary (id int primary key, note text);
insert into private.secrets_canary values (1, :'c' || ' private note');
SQL
printf 'postgresql://supabase_admin:postgres@nearby-ptest-src:5432/postgres\n' > "$SOURCE_URL_FILE"; chmod 600 "$SOURCE_URL_FILE"
ok $? "source stand-in with canary ready"

# 1. ram guard refuses a disk folder
GUARD_NO_MOUNT=1 BACKUP_RAM="$T" bash "$B/plaintext-guard.sh" ram >/dev/null 2>&1; [ $? = 4 ]; ok $? "guard refuses a folder on disk as the RAM folder"
GUARD_SWAP_LIST="/dev/sdb partition 4G" bash "$B/plaintext-guard.sh" ram >/dev/null 2>&1; [ $? = 4 ]; ok $? "guard refuses when swap is on"

# 2. killed mid-dump (SIGKILL: no trap runs), then "restart" (memory gone)
bash "$B/prod-logical-backup.sh" > "$T/kill1.log" 2>&1 & P=$!
for i in $(seq 1 600); do ls "$BACKUP_RAM"/run-*/prod-*.dump >/dev/null 2>&1 && break; sleep 0.1; done
ls "$BACKUP_RAM"/run-*/prod-*.dump >/dev/null 2>&1; ok $? "kill test: the dump exists (in memory) while running"
pkill -9 -P $P 2>/dev/null; kill -9 $P 2>/dev/null; wait $P 2>/dev/null; sleep 1
clean_disk; ok $? "killed mid-dump: nothing unencrypted on disk"
sudo -n umount "$BACKUP_RAM"; ls -A "$BACKUP_RAM" 2>/dev/null | grep -q . ; [ $? != 0 ]; ok $? "after a restart (memory cleared) nothing remains anywhere"
docker rm -f nearby-restore-ptest >/dev/null 2>&1

# 3. failed after the dump was collected (restore image missing): the run removes its memory folder
RESTORE_IMAGE=nearby-no-such-image:0 bash "$B/prod-logical-backup.sh" > "$T/fail.log" 2>&1; rc=$?
[ $rc != 0 ]; ok $? "failed backup exits non-zero ($rc)"
[ -z "$(ls -A "$BACKUP_RAM" 2>/dev/null | grep run-)" ]; ok $? "failed backup: its memory folder removed"
clean_disk; ok $? "failed backup: nothing unencrypted on disk"

# 4. successful run
bash "$B/prod-logical-backup.sh" > "$T/ok.log" 2>&1; ok $? "successful backup + verified restore ($(grep -o 'PASS: backup.*restores with identical rows in every table ([0-9]*)' "$T/ok.log" | grep -o '([0-9]*)'))"
TS=$(ls "$BACKUP_RAM" | sed -n 's/^run-//p' | head -1); W="$BACKUP_RAM/run-$TS"
[ -f "$W/prod-$TS.dump" ] && [ -f "$OUT/verified-$TS.json" ] && [ -f "$OUT/prod-$TS.dump.sha256" ]; ok $? "dump in memory, records on disk"
[ "$(docker inspect -f '{{.HostConfig.LogConfig.Type}}' nearby-restore-ptest)" = none ]; ok $? "restore container: Docker logging off"
docker exec nearby-restore-ptest sh -c 'mount | grep -q " /var/lib/postgresql/data type tmpfs"'; ok $? "restore container: data directory in memory"
clean_disk; ok $? "successful backup: nothing unencrypted on disk (incl. the restored copy's layer)"

# storage stand-in (production Storage can't be used here) + passphrase in memory
S="$BACKUP_RAM/storage-$TS"; mkdir -p "$S/objects/avatars"; printf '%s photo bytes' "$CANARY" > "$S/objects/avatars/a.jpg"
printf 'test-passphrase-not-real-123456' > "$BACKUP_RAM/.passphrase"; chmod 600 "$BACKUP_RAM/.passphrase"

# 5. encryption killed before and after the archive is written
NEARBY_TEST_KILL_AT=before-gpg bash "$B/encrypt-backup.sh" "$W/prod-$TS.dump" "$S" > "$T/enc1.log" 2>&1
[ ! -e "$OUT/nearby-backup-$TS.tar.gpg" ] && [ ! -e "$OUT/encrypted-$TS.json" ]; ok $? "killed before encryption: no archive, no record"
clean_disk; ok $? "killed before encryption: nothing unencrypted on disk"
NEARBY_TEST_KILL_AT=after-gpg bash "$B/encrypt-backup.sh" "$W/prod-$TS.dump" "$S" > "$T/enc2.log" 2>&1
[ ! -e "$OUT/nearby-backup-$TS.tar.gpg" ] && [ -e "$OUT/nearby-backup-$TS.tar.gpg.partial" ] && [ ! -e "$OUT/encrypted-$TS.json" ]; ok $? "killed after writing: only a .partial, never the final name or record"
file "$OUT/nearby-backup-$TS.tar.gpg.partial" | grep -qi "PGP symmetric\|GPG symmetric"; ok $? "the .partial is ciphertext"
clean_disk; ok $? "killed after writing: nothing unencrypted on disk"
rm -rf "$BACKUP_RAM"/.stage.* "$BACKUP_RAM"/.check.*   # what a restart would clear

# 6. encryption completes
bash "$B/encrypt-backup.sh" "$W/prod-$TS.dump" "$S" > "$T/enc3.log" 2>&1; ok $? "encryption proves the archive opens"
[ -f "$OUT/nearby-backup-$TS.tar.gpg" ] && [ ! -e "$OUT/nearby-backup-$TS.tar.gpg.partial" ] && [ -f "$OUT/encrypted-$TS.json" ]; ok $? "final archive + record, no .partial"
[ ! -e "$W" ] && [ ! -e "$S" ] && [ ! -e "$BACKUP_RAM/.passphrase" ]; ok $? "plaintext removed from memory after the proof"
gpg --batch --quiet --pinentry-mode loopback --passphrase 'test-passphrase-not-real-123456' -d "$OUT/nearby-backup-$TS.tar.gpg" 2>/dev/null | tar -tf - | grep -q "storage/objects/avatars/a.jpg"; ok $? "archive holds the dump and the Storage files"
clean_disk; ok $? "after the whole backup: nothing unencrypted on disk"

# 7. the next run's sweep removes a killed run's memory leftovers (no restart in between)
mkdir -p "$BACKUP_RAM/run-20990101T000000Z"; echo x > "$BACKUP_RAM/run-20990101T000000Z/prod-x.dump"; touch -d '8 hours ago' "$BACKUP_RAM/run-20990101T000000Z"
docker rm -f nearby-restore-ptest >/dev/null 2>&1
bash "$B/plaintext-guard.sh" sweep > "$T/sweep.log" 2>&1; [ ! -e "$BACKUP_RAM/run-20990101T000000Z" ]; ok $? "sweep removes a dead run's memory folder"

echo "plaintext-ram: $pass passed, $fail failed"
[ $fail = 0 ]
