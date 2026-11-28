# Production backup 20261128T173845Z: what the counts, errors and diffs mean (2026-11-28)

Backup: `nearby-backup-20261128T173845Z.tar.gpg`, sha256 `eadccee5568de9c37e7bcf41feb3cc0098ddb9cf4ce3fc9878ab9239bb9b20f3`
(the owner downloaded it and matched this hash in PowerShell, 2026-11-28). Production at 0347 when taken. Restored twice in
isolation (from the dump, then from the decrypted archive). Both restores gave the same results. Storage: 27/27 files matched
by md5.

The owner asked for every reported number to be explained before any deploy. Each one is below.

## 1. "206 tables" vs "207 tables": same data, two different counts

- **206** = tables (relkind r/p) in `public`, `private`, `auth`, `storage`. The read-only role could read all 206
  (`can_read 206`, `cannot_read 0`), and the source snapshot fingerprinted all 206.
- **207** = the number of LINES in the fingerprint file. That file has one line per table (206) plus **one extra line
  fingerprinting `cron.job`** (count + md5 of every job's name, schedule, command and active flag: the 26 jobs).
  `prod-logical-backup.sh` printed that line count as "tables compared".
- So the comparison covered 206 tables + the cron jobs, and **0 lines differed**: every table has the same row count and
  row md5, and the cron jobs are identical.
- Fixed in the script (wording only, logic unchanged): it now prints "fingerprint lines compared: N (one per table + 1 for
  cron.job)", and the PASS line gives the table count and the cron jobs separately. Today's `verified-*.json` still records
  `"tables":207` (= lines). The deploy gate doesn't read that field.

**Harmless:** nothing was missing. The extra item was the cron fingerprint, not a table.

## 2. The 14 restore errors: all from the restore environment, all resolved or not needed

The restore goes into a fresh Supabase Postgres image, which already has its own `auth` and `storage` objects and installs
extensions in schema `extensions`. Production installs `pg_trgm` / `btree_gist` in `public`.

| # | Error | Why | Effect on the backup |
|---|---|---|---|
| 1 | `ALTER TABLE auth.users DROP CONSTRAINT users_pkey` refused | `--clean` tries to drop the image's own primary key, which the image's storage FKs depend on | The key stays (identical definition). All `auth.*` rows restored; fingerprints match |
| 2 | `DROP SCHEMA storage` refused | The image's `storage` functions depend on it | The schema stays. All `storage.*` rows restored; fingerprints match |
| 3 | `CREATE SCHEMA storage`: already exists | Follows from #2 | None |
| 4 | `sponsored_one_per_area_category` (EXCLUDE USING gist) | Needs `btree_gist` in `public`. The image has it in `extensions` | **Replayed** after creating the extension in `public` |
| 5-14 | 10 `*_trgm_idx` GIN indexes (brand_offers x3, brand_partners, communities x3, gatherings x3) | `public.gin_trgm_ops` needs `pg_trgm` in `public` | **Replayed** the same way |

Proof: the script records exactly the 11 failed objects (#4-14) in `replay-20261128T173845Z.names` and replays them after
creating those extensions in `public`: "replayed after public extensions: 11 objects, errors: 0". The schema comparison
runs after that replay, and it shows no missing index or constraint (section 3). Errors #1-3 are the documented
`pg_restore --clean` noise against Supabase-managed schemas. They lose no data, as the matching auth/storage fingerprints
show. The same 14 errors appeared in the 11-26 and 11-27 verified restores.

**Harmless:** these are differences in the restore target. The dump is complete. A real restore into a Supabase project
hits the same 3 managed-schema messages, and extensions are installed the way that project has them.

## 3. The 32 schema-diff lines: formatting only, 8 hunks x 4 lines

`diff` prints each changed line as 4 lines (header, `<` old, `---`, `>` new). The 32 lines are 8 one-line changes:

| Hunks | What | Why harmless |
|---|---|---|
| 2 | `\restrict <token>` / `\unrestrict <token>` | pg_dump 17.6 writes a new random token into every dump (a psql safety feature). It always differs |
| 5 | CHECK constraints `brand_partners_outdoor_capacity_check`, `brand_partners_private_room_capacity_check`, `business_request_offers_revision_check`, `gatherings_activity_matches_category`, `plan_shares_check1` | Postgres stored `(a AND b) AND c`. Re-parsing on restore flattened it to `a AND b AND c` (same for the OR chain). Same boolean expression, same truth table |
| 1 | `'group'::text,` -> `'group'::text AS text,` | This is the second branch of a UNION in category trends (`20270251_category_trends.sql:92`). A UNION takes its column names from the first branch (`'tag'::text AS dimension`), so the alias does nothing |

The grant comparison showed 0 differing lines. The data comparison showed 0 differing lines.

**Conclusion:** the backup is a complete, faithful copy of production at 0347. It's safe to rely on for the Batch 1
deploy window. Backup gate freshness: 24 h from 2026-11-28 17:40 UTC.

## 4. Cleanup (owner approved 2026-11-28 after the hash match)

Done 2026-11-28 17:49 UTC. Shredded: `prod-20261128T173845Z.dump`, the schema-source/schema-restored extracts,
fp-source/fp-restored, the cron, ext and extpub SQL, pub, the 27-file `storage-20261128T173935Z` folder + manifests, and
`.passphrase`. No restore containers remain (`nearby-restore`, `nearby-restore2` gone). Re-checked 17:58 UTC: none of these
exist anywhere on the disk.

Kept in `/workspaces/.nearby-verify/backups`: the `.tar.gpg` + `.sha256`, `verified-`/`encrypted-` records (read by
the deploy gate), logs, the schema-diff and replay name lists. None of them hold row data.

## 5. The overlap constraint works, not just exists (owner request, 2026-11-28)
`sponsored_one_per_area_category` is the SPONSORED PLACEMENT rule (one paid spotlight per area + category group at a time,
20270154), not a booking rule. Bookings have no exclusion constraint (capacity is checked at acceptance). The restored
copies were already shredded, so the test ran in a fresh isolated Postgres 17 (`--network none`) with `btree_gist` in `public`, as the
restore rebuilt it, using the EXACT constraint text from today's restore log (log
`/workspaces/.nearby-verify/v503/excl-test.log`):
- REJECTED (5/5): an overlapping row in the same area + category while held as scheduled, awaiting_payment, paused or active;
  and an UPDATE turning an overlapping cancelled row back to active.
- ALLOWED (5/5): the first row, a back-to-back week (ranges are half-open), the same week in another area, the same week in
  another category, an overlapping cancelled row. 5 rows kept.
Production holds 0 sponsored placements (the allow-list is empty), so no live row depends on it today.
