# User-generated content: moderation bypass audit (2026-11-29)

Owner, 2026-11-29: "Audit all remaining user-generated text, images and media surfaces for equivalent moderation bypasses.
Reuse shared moderation infrastructure." Branch `post-p2/m7-m8` (worktree `/workspaces/.nearby-verify/wt-p3`), LOCAL ONLY.
Nothing deployed. Production is at 0349 and public sign-up is closed.

Method: every public table with a client INSERT/UPDATE path and a free-text, URL or file column (catalog query on the
replay at 0446: `has_table_privilege('authenticated', ...)` + an insert/update policy), every storage bucket, every
signed-out (`anon`) function returning user text, every `<Image source={{ uri }}>` in the app fed from a stored value.
For each one: who reads it, and whether a server-side check runs whatever the client does.

"Bypass" means a direct API write (no app) gets content to someone else without the screening the app normally applies.

## Result

| Surface | Readers | Server-side gate | Status |
|---|---|---|---|
| Profile name, bio, pronouns, gender, orientation, basics, prompts | anyone who can see the profile | 0373 (screened before write; held = published value stays) | STAGED |
| **Profile favourite tracks** (name, artist, **album art loaded as an image**, preview) | anyone who can see the profile | none: 0373 skipped the column; any text and any outside image address | **GAP, fixed in 0447** |
| Gathering title/description, community name/description, Q&A, photo comments | per visibility | 0373 | STAGED |
| Gathering + community group chat | members | 0373 post-screen queue | STAGED, **conflicts with owner decision 2026-10-31** (below) |
| Group-plan chat (`plan_messages`) | plan participants | none, report + evidence | as decided 2026-10-31 (report-based) |
| 1:1 messages, date proposals, relationship tools (diary, constitution, timeline, stress test, decisions, trip ideas, memory vault, goodbye archive, shared playlist titles) | the other person | none, report + evidence | accepted design (conversations between people are report-based); M9: builds <= 88 skip the app check when it can't run |
| **1:1 chat GIF address** (`messages.gif_url`, loaded as an image) | the other person | none: any outside address | **GAP, fixed in 0447** (host must be GIPHY; the conversation itself stays unscreened) |
| **Shared playlist album art / preview** | the matched person | none: any outside address | **GAP, fixed in 0447** (Spotify hosts only) |
| Request note, partnership message, customer -> business message | the business | 0445 (M8) | STAGED |
| Offers, packages, availability, perks, business updates, decline notes | customers | 0372, 0415 | STAGED |
| Business profile (name, description, logo, differentiator) | customers | 0372 (`update_business_profile`; no client UPDATE policy on `brand_partners`) | STAGED |
| Business application | Nearby admins only | human review | no gap |
| Reports, ID documents, emergency contacts, friend circles, intent text | admins or the owner only | n/a | no gap |
| `matches.icebreaker_text` | the match | not client-writable (no insert/update policy) | no gap |
| Profile photos | per visibility | moderate-photo, bound to the exact file (0349) | LIVE |
| Stories (public / friends) | audience | 0390 | STAGED |
| Gathering memory photos | host + approved attendees | 0444 (M7) | STAGED |
| Gathering cover photos | host only until screening exists | 0390 | STAGED (follow-up option: reuse 0444's verdict-per-object to show covers again) |
| Business moments, video offers | paused | 0389, 0388 | STAGED |
| Offer media | signed-in viewers of the offer | 0372 + 0441 | STAGED |
| Business logos | everyone (public bucket) | 0441 private upload + 0446 quarantine + 0442 (needs build 89) | STAGED, see the logo section |
| Community cover URL | none shown | 0441 (client can only clear it) | STAGED |
| Voice intros | owner only | 0441 | STAGED |
| Chat media (photos/voice in chat) | the other person | none, report + evidence | accepted design (idea 21) |
| **Occasion group-plan + shared-night guest pages** (signed out, by secret link: plan title, "who it's for", guest names the host typed, on a Nearby-branded page) | the invited guest, often not a Nearby user | none | **OWNER DECISION** (below) |

## Fixed in 0447 (`20270447_profile_music_guard.sql`, needs-build 89)

1. Shape guard, every client writer, every build: `favorite_tracks` = at most 5 Spotify tracks with only id / name / artist /
   albumArt / previewUrl; album art only `https://i.scdn.co/image/...`, preview only `https://p.scdn.co/mp3-preview/...`.
   Shared playlist: the same rules for its media columns. Refused with hint `music_invalid`.
2. Track names + artists go through 0373's gate exactly like a prompt answer (shared functions `ugc_require_all`,
   `ugc_hold`, `admin_decide_held_user_content`, `ugc_record_approval`; no new moderation code). The app screens through
   `screen-user-content` (kind `profile_detail`) before saving (Music Mode), shows held / refused / unavailable with the
   shared messages; admins see the held list as "song · artist".
3. 1:1 chat GIF address: GIPHY's own media hosts only (hint `gif_invalid`). Builds 87/88 keep working (they send GIPHY
   addresses). This checks the field, not the conversation.
Existing rows are not changed (production: 0 accounts have ever connected Spotify). Builds <= 88 can no longer save
favourite tracks once 0447 is live (they don't screen), hence needs-build 89.
Proof: journey `profileMusicGuard` 6/6 (shape, text, held -> admin approves exactly that list, non-admin can't decide,
refused text, playlist, GIF incl. a look-alike host, plain chat text untouched); with 0447 rolled back it asserts the gap;
Jest `utils/favoriteTracks.test.js` 9 (client and server copies of the rule agree; the server GIF pattern accepts real
GIPHY formats and refuses look-alikes); rollback script round trip (P4 run).

## Logo upload lifecycle (owner: "no temporary exposure window ... app closes, loses connectivity, never calls screening")

Checked against the real Storage API source (storage-api v1.11.13) and the policies of every migration since 0288:
- **No overwrite path, ever:** client access to `business-logos` was INSERT only (0288; no UPDATE/DELETE policy), so an
  approved, published logo can't be replaced behind its address (an upsert needs UPDATE).
- **Every client upload is caught by the server, whatever the app does:** Storage writes the bytes first and then commits
  the row; 0446's AFTER INSERT trigger queues it and its pg_net call is sent at commit (after the bytes exist). The
  permission test Storage runs first is rolled back, and its queue rows with it. App closing, lost connection, a direct
  API upload, a moderation outage: none of them matter, because the move doesn't depend on screening.
- **Fixed today (0446 amended, never deployed):** a move that kept failing gave up after 30 tries and left the file public
  with nobody told. Now it retries forever (every 15 min at most) while the file is public, and every move result feeds
  0443's job monitor as `logo-quarantine-moves`: 3 failed moves in an hour = one admin alert, a reminder per 24 h, one
  recovery alert. Journey `logoQuarantine` 4/4.
- **What can't be closed while builds 87/88 upload into the public bucket:** the seconds between commit and the move (worst
  case one sweep, 1 minute, plus retries while Storage / pg_net / the function is down, now alerted), and a CDN copy
  fetched in that window, kept for the upload's cache time. Storage serves the Cache-Control stored with the bytes at
  upload (renderer source), so no database rule can shorten it. The address is the business folder + a millisecond
  timestamp. Fully closed only by 0442 (refuses client writes to the public bucket; needs build 89). Gate M4 keeps 0442
  before any outside business. Today: sign-up closed, only the owner's devices, 0 files.

## Owner decisions needed (nothing built)

1. **Group chat: conflict between staged code and your 2026-10-31 decision.** Your decision says gathering, community and
   group-plan chat stay report-based and that 0373's chat post-screen queue must be REMOVED before 0373 is approved. That
   removal has not been done (0373 still carries the queue, cron `screen-group-chat`, the edge function's chat batch,
   their journey and concurrency cases). Either confirm the removal (a re-verification of 0373 is then needed) or reopen
   the decision and keep the queue (then group-plan chat should get the same queue, for consistency). Plan chat is left
   untouched here either way.
2. **Signed-out guest pages carry unscreened host text on a Nearby-branded page** (occasion group-plan guest view, shared
   night). A recipient who isn't on Nearby can't report it in the app, and the branding lends it credibility (e.g. a
   phishing line in the title). Options: (a) screen plan title / "who it's for" / guest names through 0373's gate when the
   plan has a guest link (same shared functions; held = the link page shows nothing until approved); (b) keep as private
   directed communication (report via support). Recommendation: (a), before guest links are used by outside users.

## Still open from before (unchanged, mandatory pre-launch)

M1-M9 in CLAUDE.md, the business website findings (W4/W4a/W4b/W5), B1 / B3, the privacy remediation plan, the age-rating
items AR1-AR6, native review of every machine-authored string (incl. the 2 new Music Mode strings).
