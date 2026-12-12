#!/bin/bash
# Encrypt one database backup + one Storage backup into a single file for the owner to download (owner, 2026-11-26).
#   bash scripts/backup/encrypt-backup.sh <RAM run folder>/prod-<ts>.dump <RAM folder>/storage-<ts>
# gpg symmetric AES256 with the passphrase the owner set (set-backup-passphrase.py). Then PROVES the file opens:
# decrypts and compares every file's sha256 with the originals.
# RAM-only (owner, 2026-12-12 evening): the inputs, the passphrase, the staging copy and the check copy all live in the
# RAM-only folder (plaintext-guard.sh ram); the ONLY thing written to disk is ciphertext, first as <archive>.partial,
# renamed to its final name only after the proof, so an interrupted encryption never leaves a file that looks complete.
# After the proof the plaintext (run folder, Storage folder, passphrase) is removed from memory.
set -euo pipefail
set +x
DUMP=$1; SDIR=$2
REPO=$(cd "$(dirname "$0")/../.." && pwd)
OUT=${OUT:-/workspaces/.nearby-verify/backups}
RAM=$(OUT="$OUT" bash "$REPO/scripts/backup/plaintext-guard.sh" ram) || { echo "FAIL: no RAM-only folder"; exit 4; }
W=$(dirname "$DUMP"); PASS="$RAM/.passphrase"; TS=$(basename "$DUMP" .dump | sed 's/^prod-//')
umask 077
case "$W/" in "$RAM"/*) ;; *) echo "FAIL: $DUMP is not in the RAM-only folder"; exit 2;; esac
case "$SDIR/" in "$RAM"/*) ;; *) echo "FAIL: $SDIR is not in the RAM-only folder"; exit 2;; esac
[ -f "$PASS" ] && [ "$(stat -c %a "$PASS")" = 600 ] || { echo "missing $PASS (run set-backup-passphrase.py first)"; exit 2; }
STAGE=$(mktemp -d "$RAM/.stage.XXXXXX"); CHK=$(mktemp -d "$RAM/.check.XXXXXX")
ENC="$OUT/nearby-backup-$TS.tar.gpg"; PART="$ENC.partial"
trap 'rm -rf "$STAGE" "$CHK"; rm -f "$PART"' EXIT   # a partial archive is ciphertext, removed anyway
mkdir -p "$STAGE/nearby-backup-$TS"
cp -p "$DUMP" "$DUMP.sha256" "$STAGE/nearby-backup-$TS/"
for f in "$W"/cron-"$TS".sql "$W"/fp-source-"$TS".txt "$W"/schema-source-"$TS".sql "$W"/ext-"$TS".sql "$W"/extpub-"$TS".sql "$W"/pub-"$TS".txt; do [ -f "$f" ] && cp -p "$f" "$STAGE/nearby-backup-$TS/"; done
cp -rp "$SDIR" "$STAGE/nearby-backup-$TS/storage"
INNER="$STAGE.sha256"; (cd "$STAGE" && find . -type f -print0 | sort -z | xargs -0 sha256sum) > "$INNER"
[ "${NEARBY_TEST_KILL_AT:-}" = before-gpg ] && kill -9 $$
tar -C "$STAGE" -cf - "nearby-backup-$TS" | gpg --batch --yes --pinentry-mode loopback --passphrase-file "$PASS" \
  --symmetric --cipher-algo AES256 --s2k-digest-algo SHA512 --s2k-count 65011712 -o "$PART"
[ "${NEARBY_TEST_KILL_AT:-}" = after-gpg ] && kill -9 $$
gpg --batch --quiet --pinentry-mode loopback --passphrase-file "$PASS" -d "$PART" | tar -C "$CHK" -xf -
(cd "$CHK" && find . -type f -print0 | sort -z | xargs -0 sha256sum) | diff -q - "$INNER" >/dev/null \
  || { echo "FAIL: decrypted contents differ"; exit 1; }
chmod 600 "$PART"; mv "$PART" "$ENC"; sha256sum "$ENC" | tee "$ENC.sha256"
echo "PASS: $ENC decrypts and every file matches ($(wc -l < "$INNER") files, $(du -h "$ENC" | cut -f1))"
printf '{"ts":"%s","encrypted_at":"%s","file":"%s","sha256":"%s"}\n' "$TS" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$(basename "$ENC")" \
  "$(sha256sum "$ENC" | cut -d' ' -f1)" > "$OUT/encrypted-$TS.json"; chmod 600 "$OUT/encrypted-$TS.json"  # read by the backup gate
rm -f "$INNER"
# the archive is proven: no unencrypted copy stays, not even in memory. KEEP_PLAINTEXT=1 only for a local dry run.
if [ -z "${KEEP_PLAINTEXT:-}" ]; then
  rm -rf "$W" "$SDIR"; rm -f "$PASS"
  echo "plaintext removed from memory: $(basename "$W")/, $(basename "$SDIR")/, .passphrase (the restored copy: plaintext-guard.sh sweep)"
fi
