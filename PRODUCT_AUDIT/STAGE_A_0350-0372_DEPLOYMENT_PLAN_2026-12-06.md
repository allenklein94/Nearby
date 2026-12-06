# Stage A: production migrations 0350-0371, prepared for approval (owner, 2026-12-06; revised same day)

**REVISED (owner, 2026-12-06, final):** Stage A = **0350-0371** (22 migrations). **0372 and 0373 are HELD** until
production Anthropic moderation is funded and verified (owner chose option (b) below). 0350 may proceed after a fresh
verified backup and its own approval; 0351-0371 after the Privacy Policy publication their gates need, each with its own
`--check` code, deploy code and post-deploy checks. The fresh encrypted + verified backup is taken at the BEGINNING of the
deployment session (not before). No safeguard is bypassed. 0382 + 0411 + the new 0451 (R1) are mandatory pre-launch
privacy/safety fixes; all three sit after 0373 in number order, so they wait for the same Anthropic gate.
(The filename keeps "0372" so links stay valid.)

PREPARED ONLY. Production is unchanged (ledger through 20270349, read-only `migration:status` 2026-12-06). Each migration
keeps its own two codes (`--check` then deploy). STOP before 0373 until production Anthropic moderation is funded AND
verified (owner, 2026-12-06): moderation is never disabled or bypassed to advance the sequence.
Parent plan: `DEPLOYMENT_SEQUENCE_0349-0440_2026-11-29.md` steps 1b-5. 0382 + 0411 stay mandatory privacy fixes (stage B/C,
`BLOCK_PRIVACY_0382_0411_DEPLOYMENT_PLAN_2026-12-06.md`).

## 1. What was checked (2026-12-06, nothing written to production)

| Check | Result |
|---|---|
| File hashes vs approval packets (`MIGRATION_APPROVAL_PACKETS_0348-0433.md`) | 23/23 match |
| Rollback script present for each (`scripts/rollback/2027035x/6x/7x_*`) | 23/23 |
| `needs-build` gate in any of them | none (no client floor below 0373) |
| Staging runs exactly these files | 22/23 ledger hashes match; 0353 = the original file + the approved correction recorded in `private.staging_reconciliation` (2026-11-30), i.e. the repo's 0353 |
| Staging journeys on 0350-0450 | 1692/1692 (2026-12-02, last full run) |
| Released build 87 against each | PASS through 0372 (recorded evidence, 2026-11-28) |
| This candidate (Build 90 source) against each | 15/15 runtime at all 24 points (section 5) |
| Final candidate tests | Jest 668/668 suites, 9,198/9,198 tests at 255939141 (log `/workspaces/.nearby-verify/v617/jest-255939141.log`) |

## 2. Gates that `deploy.js` enforces and that are still open

1. **Fresh encrypted backup (< 24 h before each deploy day).** The pipeline (`scripts/backup/prod-backup-via-login-role.sh`
   then `encrypt-backup.sh`) needs the passphrase file, which was shredded on 2026-11-27 after you confirmed the Bitwarden
   copy. You re-enter it with `python3 scripts/backup/set-backup-passphrase.py`, then I run the backup at the start of the
   deploy session (taking it now would expire before the approval). The temporary role is read-only and deleted after.
2. **Privacy Policy sentences published BEFORE these five** (`releaseGates.js PRIVACY_REQUIRED`): 0351 (data requests while
   suspended), 0355 (reported content kept 12 months after resolution), 0356 (limits by phone verification + account age),
   0357 (photo fingerprints for duplicate-account review), 0363 (rejected location jumps: rough area, 1 hour). Publishing =
   `docs/privacy.html` on main (GitHub Pages), a separate approval; it should also fix the 6 errors already in the
   published text (`privacy-review/PRIVACY_CONSOLIDATED_REVIEW_2026-11-30.md`). Without it, only **0350** can go.
3. **Per-migration approval codes** (packets file), plus a `--check` code for each production `--check`.

## 3. Proposed sequence (each line: `--check` -> report -> deploy -> post-deploy checks -> STOP on first failure)

| Step | Migrations | Before | Extra deploy | Post-deploy checks |
|---|---|---|---|---|
| A0 | (prep) | passphrase set; backup + restore proof; Privacy publish approved | — | backup verified |
| A1 | 0350 | — | — | 0350 self-grant real-API check (dedicated test account; any write = STOP) |
| A2 | 0351 | Privacy 0351 live | — | suspension real-API incl. the existing-session token case (expected results recorded in CLAUDE.md "Account state model") |
| A3 | 0352-0354 | 0353: sighting count read first (read-only) | — | a verified-phone account still acts; the outlook business owner keeps the business side only (by design); after 0354 the sign-up-closed check |
| A4 | 0355-0362 | Privacy 0355/0356/0357 live | — | 0355 report-evidence test (two test accounts, controlled messages); 0358/0362 limit checks once their chain is live |
| A5 | 0363-0366 | Privacy 0363 live | `report-presence` right after 0363 (own approval) | 0364 gated SQL + signed-in check now and after the next 12:00 UTC cron |
| A6 | 0367-0369 | — | Auth hook switch stays OFF; photo detection OFF | 0369 admin case history signed-in check |
| A7 | 0370-0371 | — | — | report reasons on the installed build |
| STOP | 0372 + 0373 | production Anthropic funded + verified (owner, 2026-12-06: both held) | `screen-business-content` with 0372 | automatic replies unaffected; a hand-written offer screened and published |

**0372 decision:** 0372 binds business offer text to screening. Without Anthropic credit a hand-written offer, availability
note or decline note is refused ("couldn't check this right now"), never published unscreened. Automatic replies are not
screened and keep working. Production has 0 open requests and no routable business, so nothing breaks in practice; your
own production test of Make an Offer would. Option (a) deploy 0372 in stage A; option (b) stop at 0371 and deploy 0372
together with 0373 once moderation works. **Recommended: (b)**, same principle as 0373 (no feature broken on purpose). **DECIDED (owner, 2026-12-06): (b).**

## 4. Rollback

Each migration's file in `scripts/rollback/`; never automatic; you decide after a STOP. Rollbacks that DROP recorded data
(export first, and only with your approval): 0350 (ID-verified columns), 0351 (moderation actions table, `suspended_at`),
0355 (report actions + report evidence columns), 0356 (limit log + rules), 0357 (review cases, photo fingerprints), 0362
(gathering-limit log rows), 0363 (behaviour cases + columns), 0368 (similar-photo cases + hashes), 0369 (case history),
0371 (business verification events). 0353's rollback deletes stale presence/sighting rows (already past retention).
Production holds almost none of this data today (10 accounts, all yours), so a rollback in the first days loses little.
Edge functions: `report-presence` rollback = redeploy from `build-89-rc1-2026-11-30`
(`EDGE_FUNCTION_ROLLBACK_SOURCES_2026-11-29.md`; the 806d524ef files are empty, never use them).

## 5. Compatibility of this candidate (Build 90 source), 0349 -> every migration to 0372

Local replay (isolated, `scripts/compat/release-compat.sh`, candidate 255939141): runtime **15/15 at all 24 points**
(0349 and after each of 0350..0372). Static scan: calls naming functions/columns that arrive in LATER migrations, 68 at 0349
falling to 51 at 0372, the same pattern as the recorded Build 89 run (68 at 0349); each is a read with a fallback for an
older database. Log `/workspaces/.nearby-verify/v617/compat-result.txt`, `compatA/summary.txt`.
