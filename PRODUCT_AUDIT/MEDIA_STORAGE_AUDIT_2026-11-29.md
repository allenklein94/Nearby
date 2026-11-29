# Media storage + upload surface audit (2026-11-29)

Owner request (2026-11-29): audit every media bucket and upload surface for the business-logo problem (unscreened media
reachable by others, including through direct storage URLs). Sources: every `storage.objects` policy and bucket row on the
local replay at 20270443 (`pg_policies`), production read-only (bucket flags, file counts and types, 14:xx UTC), every client
`.upload(` call in `src/`. Branch `post-p1/moderation-gates`. Nothing changed in production.

## Summary

| Bucket / surface | Public bucket? | Screened before others see it? | Who can read today (prod, 0349) | After the staged fix | Fix |
|---|---|---|---|---|---|
| `business-logos` (logos) | **yes** | the app shows only screened logos, but the FILE is public from upload | anyone with the address, signed out included, before / without screening (0 files on prod) | only approved bytes ever reach it; client writes removed | 0441 sec 4 + edge (STAGED), 0442 needs build 89 (STAGED) |
| `business-offer-media` (offer photos / videos / frames) | no | business screening (0372) | **everyone, signed out included** ("Anyone can view", roles public), screened or refused (1 file on prod) | its business, the customer whose reply / experience uses that exact file, admins | 0441 sec 1 (STAGED) |
| `profile-photos` | no | yes (moderate-photo, AWS) | owner; others only once the photo is screened and bound (0349) | unchanged + type/size limits | 0349 LIVE; limits 0441 sec 5 (STAGED) |
| `profile-audio` (voice intros) | no | **never** (no audio screening exists) | any signed-in account when the owner's photo is verified; ignores blocks / hidden / suspension | owner only until audio screening exists | 0441 sec 2 (STAGED) |
| `stories` (Stories, gathering memories, Business Moments) | no | **no** | the story's audience (public = every signed-in user) | public + friends Stories paused, videos paused, Moments paused; memory PHOTOS stay on for host + approved attendees | 0388 / 0389 / 0390 (STAGED) |
| `gathering-photos` (covers) | no | **no** | anyone who can see the gathering | host only until cover screening exists | 0390 (STAGED) |
| `communities.cover_photo_url` | n/a (a URL column) | no | no screen shows it; a client could set any outside address | clients may only clear it | 0441 sec 3 (STAGED) |
| `chat-media` (chat photos, videos, voice notes) | no | **no** (by design, idea 21: reports-based) | the match's participants | unchanged + type/size limits | accepted design; limits 0441 sec 5 (STAGED) |
| `id-verification` | no | admin review | owner + admin reviewing it | unchanged | none needed |
| Business Moments (`stories.partner_id`) | (stories) | no | every signed-in user | paused | 0389 (STAGED) |

## Findings

- **F1 business-logos is a public bucket** (critical, LIVE): an uploaded logo file is reachable by its address before or without
  screening; a refused logo stayed reachable. Fixed by 20270441 section 4 + `screen-business-content` + `publish-business-logo`:
  new builds upload to the PRIVATE bucket `business-logo-uploads` (own folder, write-once); the server classifies those exact
  bytes (SHA-256) and writes them to the public address only when approved (low risk, or an admin approves a held logo). A
  build 87 / 88 upload that lands in the public bucket is **moved private and removed from public before it is classified**
  (`_shared/logoStaging.js` `readLogo`), so a held / refused logo, or one uploaded while the classifier is down, is never left
  public. Remaining transition window: between an old build's upload and the server's first look at it (seconds, normally),
  and an old-build upload that is never submitted for screening. 20270442 (needs build 89 on every business owner's device +
  the website re-exported) removes client writes to the public bucket entirely; `scripts/live-verify/business-logo-orphans.sql`
  lists any public file that isn't an approved logo before it deploys. Builds 87 / 88: keep showing every logo; their logo
  change keeps working until 0442, then shows their existing upload error.
- **F2 business-offer-media readable signed out** (critical, LIVE): policy `Anyone can view business offer media` (roles
  public). 0441 section 1: readable by its business, by someone who can already see a reply / experience using that exact file,
  or an admin. Builds 87 / 88 sign offer media as the business or the customer, so they keep working.
- **F3 voice intros unscreened and readable by any signed-in account** (high, LIVE): 0441 section 2, owner only. Builds 87 / 88
  get a refused link for someone else's clip and already treat that as "no voice intro".
- **F4 community cover URL client-writable** (latent): 0441 section 3.
- **F5 gathering memory photos unscreened** (gate): host + approved attendees only (0390, owner decision 4 kept them on). They
  stay unscreened: launch gate below.
- **F6 chat media unscreened** (accepted design, idea 21): participants only, report-based. `moderate-chat-image` has no caller.
- **F9 four buckets had no type or size limit** (medium, LIVE): `profile-photos`, `profile-audio`, `chat-media`,
  `business-offer-media` accepted any type, so a client could store HTML / SVG / a script and hand out a signed link. 0441
  section 5: each takes only what builds 87 / 88 / the website upload (checked against every client `.upload(` call):
  photos jpeg / png / webp 10 MB; audio m4a 10 MB; chat jpeg / png / quicktime / m4a 50 MB; offer media jpeg / png / webp / gif /
  quicktime / mp4 / webm 50 MB. Existing files unchanged (prod: 2 legacy m4a files in profile-photos, no current code writes
  there). Browser profile photos aren't resized, but Rekognition accepts at most 5 MB, so 10 MB refuses nothing that could pass.
- Only `business-logos` is a public bucket (local and prod agree), so no other bucket's `/object/public/` route can bypass RLS.

## Verification (local only; nothing deployed)

- Journey `mediaStorageGates` 8/8 with 0441 and with 0441 + 0442 (SQL, real roles).
- **Real Storage API** `scripts/replay/media-gates-storage-api.js` (supabase/storage-api v1.11.13 on the local replay, every
  read route: sign + signed link, authenticated, plain, public, HEAD, info): **41/41** with 0441 + 0442; with both rolled back
  **15 fail** (the exposures are open). Cleanup leaves no account, business or file. Log `/workspaces/.nearby-verify/p2/media-api.log`.
- `src/utils/logoStaging.test.js` 22/22 (incl. the legacy move: private copy first, public removed, refused if either fails).
- Rollbacks `scripts/rollback/20270441/42` round trip with 0 schema / policy / bucket diff; 0441's refuses while pending logos
  exist (export first).
- Not run: the edge functions on a real Supabase (no `deno check` of the changed logo code in this pass beyond the earlier one;
  staging deploy = its own approval); a real phone.

## Mandatory pre-launch gates (media)

1. 0441 deployed + verified on production (offer media closed, voice intros owner-only, bucket limits, private logo uploads) +
   `screen-business-content` and `publish-business-logo` deployed from this branch. Before any outside business.
2. 0442 deployed (needs build 89 on every business owner's device + website re-exported), after `business-logo-orphans.sql`
   shows 0 unapproved public files. Before any outside business.
3. 0388 / 0389 / 0390 deployed + verified (already in the approved sequence) before any outside user.
4. Gathering memory photos (F5): owner decision before public launch: keep unscreened for host + approved attendees
   (report-based, like chat) or pause until image screening covers them.
5. Re-enabling anything paused (public / friends Stories, videos, Business Moments, gathering covers, voice intros to others) =
   its own approved migration only after screening for that media type exists.
