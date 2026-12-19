# What is backed up, and what isn't (F13, 2026-12-19)

Read from the backup files, their logs and the scripts. Nothing was backed up, bought or changed for this page.

## Short answer

Nearby **has** backups: two encrypted, restore-tested copies. It has **no automatic** ones. The newest is from **28 November 2026** and
was taken when production was at migration 0347, so it doesn't contain migrations 0348 and 0349 or any later data. If production were lost
today, everything since then would be lost with it.

The Cloudflare storage we set up is **not** a backup. It is the list of deleted accounts (below).

## The three things that were being mixed up

| | What it is | State |
|---|---|---|
| Supabase's own backups | daily copies Supabase makes by itself | **none**: the Free plan has none |
| Our own encrypted backup | a script that copies database + stored files, restores the copy in isolation, compares every table, then encrypts | works; **only runs when we run it** |
| Cloudflare R2 `nearby-deletion-records-*` + its daily reconciliation | a list of deleted account numbers kept outside the database, so a restored backup doesn't bring deleted people back | on for staging; production bucket exists, empty, switched off. **Can't restore anything** |

## Our own backup, in detail

| Question | Answer |
|---|---|
| What is in it | database: 206 tables (accounts, sign-in data, app data, file index) plus the 26 scheduled jobs, functions and access rules; all 27 stored files |
| What is NOT in it | sign-in settings, provider keys and secrets (Bitwarden), the deployed edge functions (Git, plus a copy of 29 November), DNS, Apple, RevenueCat and Stripe settings |
| How often | by hand, before a deploy day. Last two: 27 and 28 November |
| Where | this codespace, and your computer (you downloaded both and matched the fingerprint) |
| Encryption | one GPG file with a passphrase that exists only in Bitwarden. Unencrypted copies were destroyed |
| How long kept | no rule in force yet; 35 days is the draft in the Privacy Policy. **Both copies pass 35 days on 1 and 2 January** |
| Last restore test | 28 November, 17:41 UTC, from the decrypted file: 0 differing tables, 0 differing access rules, 27 of 27 files |
| Most you can lose (recovery point) | everything since the last run: **21 days today** |
| Time to get back (recovery time) | the copy restores and checks in about 2 minutes **into a local test database**. Into a new Supabase project, with keys, functions, sign-in settings and an app pointing to it: **never rehearsed, so unknown**. Plan for most of a day, not minutes |

## Gaps, most serious first

1. **Nothing runs by itself.** A forgotten week is a lost week.
2. **A full recovery into a new Supabase project was never tried.** The data part is proven; the rest is only written down.
3. **The app's address is built in.** If the production project itself were lost, a new project has a new address, and phones need a new
   app build. A Supabase custom domain would avoid that, but it is a paid add-on; not worth it before launch.
4. **Both places depend on you:** one codespace and one computer. A third, independent place is missing.

## Recommendation

| Step | When | Cost | Approval |
|---|---|---|---|
| 1. Fresh backup | first deploy day after the rotation; it is a step of every deploy day anyway | none | yours (1-day production token, you type the passphrase) |
| 2. Supabase **Pro** on production: daily database copies, 7 days back | before the first outside user | $25 a month | yours |
| 3. Keep our own encrypted backup: before every deploy day and at least once a week | from launch | none | standing yes, or each time |
| 4. A third place: your own encrypted file in a separate, private Cloudflare R2 bucket | with step 3 | within R2's free amount at this size (one file is 22 MB) | yours |
| 5. Rehearse a complete recovery into a new, empty project | after step 2, before launch | one temporary project | yours |

Step 2 does **not** replace step 3: Supabase's copies contain the list of stored photos, not the photos themselves.

Not recommended now: point-in-time recovery ($100 a month more). With daily copies you can lose up to a day; with a handful of users
that is acceptable. Look at it again when a lost day would mean lost bookings.

Two small things before step 3 runs weekly: decide the retention (35 days suggested, matching the draft policy), and remember that a
restore must replay account deletions first; the restore gate refuses to open a copy until that is done.
