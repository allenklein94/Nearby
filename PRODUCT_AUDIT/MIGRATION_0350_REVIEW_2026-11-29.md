# 20270350 identity verified separate: pre-deploy review (prepared 2026-11-29, NOT tested on production, NOT approved)

File `supabase/migrations/20270350_identity_verified_separate.sql` (240 lines), sha256
`4cf8bff802c3a370244912ecb574c7ebdb9d41adcdee0a0d6a7fc910b8100802` = packet code; identical on main.
Gate: 0349 live (2026-11-29 01:18 UTC); owner holds 0350 until 0349's manual photo tests + log review pass.

## Purpose
"Verified" = an approved ID check only. New `profiles.id_verified` / `id_verified_at`, set only by
`admin_approve_id_verification` (trusted) or the service role; a client insert/update can never set it (extends 0349's
guard). `photo_verified` keeps meaning "main photo passed screening" and keeps driving visibility, so nobody's visibility
changes. Approving an ID no longer marks the photo screened. The badge, "ID Verified Only" filters and the people views read
`id_verified`; `grant select (id_verified)` keeps it readable under 0348's column allowlist.

## Production state (read-only, 2026-11-29)
0 ID submissions (0 approved), 3 profiles with `photo_verified`, `id_verified` column absent, ledger last 20270349.
User-visible effect: the 3 "Verified" badges that came from photo screening DISAPPEAR (no real ID approval exists). All 3
are the owner's accounts. Intended (owner decision 2026-10-27).

## Build compatibility
Build 87 reads the column through `services/idVerifiedColumn.js` (retries without it on 42703), so it works before and after;
release-compat build 87 15/15 at 0353-0372 and build 88 15/15 at every boundary (2026-11-28).

## Rollback
`scripts/rollback/20270350_identity_verified_separate.rollback.sql` (196 lines; only while 0351+ are not deployed). The badge
goes back to reading photo_verified only if the app is rolled back too (packet note).

## Codes
- Test only: `check:20270350:4cf8bff802c3a370244912ecb574c7ebdb9d41adcdee0a0d6a7fc910b8100802`
- Deploy (later, separately): `20270350:4cf8bff8…0802`
- Backup 20261128T173845Z valid to 2026-11-29 17:40 UTC; a later deploy needs a fresh backup.

## Checks after deploy
Journeys datingConsent, appVersionCompatibility (+ profileColumnPrivacy); `id_verified` count before/after (expect 0 -> 0);
`verificationSelfGrantSignedIn.live.js` with `NEARBY_POST_DEPLOY_0350=1` (dedicated test account: own id_verified /
photo_verified / is_admin / approved submission / approve call all refused or unchanged; any write = STOP); on build 87 the
three badges are gone and profiles still load.
