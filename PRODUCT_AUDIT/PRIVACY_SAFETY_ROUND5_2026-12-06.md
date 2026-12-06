# Privacy + safety round 5 (owner, 2026-12-06): shared-plan blocking, live location, account deletion, permissions

Branch `post-b89/website-fixes`. Staging only; production untouched (still 0349). Nothing merged, published or built.
Logs: `/workspaces/.nearby-verify/v622/` (staging runs), `/workspaces/.nearby-verify/v623/` (final local run).

## 1. Shared-plan blocking (20270452, approved as implemented)

Rule unchanged: plan organized by either blocked person = the other's place ends; plan organized by a third person = nobody
removed, each hidden from the other. Re-verified against the owner's list:

| Owner's item | Result | Evidence |
|---|---|---|
| Shared chats | other person's lines hidden both ways in third-party plan chats; removed person loses the chat | staging `block-ends-plans-api.js` |
| Notifications | no push to either side because of the block; queued pushes about the plan dropped; plan-chat pushes skip blocked pairs | same + journey `planMessagePush` |
| Participant lists | hidden in third-party rosters; removed from the organizer's plans | same |
| Private locations | NEW CHECK: before the block A reads the group plan's request incl. the organizer's point; after it, nothing | staging 31/31 (was 29) |
| Cached information | the app persists no plan content on the device (only dismissal flags + hidden-chat ids); what is on screen stays until the next reload, which the server refuses. Realtime: plan chat changes pass the same read policy, so a blocked person's new lines are not delivered (not exercised over a websocket) | code reading |
| Direct API access | direct REST insert into `blocks` triggers the same removals; writing a place back directly refused; removal record unreachable | staging |
| Third-party wording | the block confirmation no longer says "you won't see each other" alone: "In gatherings and plans someone else organizes, you both keep your place and won't see each other in them, but you could still both be there in person." 11 languages, 10 machine-authored (native review) | `blockConsequences.test.js` |

Limits unchanged (in `BLOCK_SHARED_PLANS_AUDIT_2026-12-06.md`): left/declined participants can still read a group plan's
request (pre-existing, separate decision); a third-party booked plan still includes both people.

## 2. Live location (20270453): staging deployed + tested

Two gaps found while testing and fixed in the same (never deployed to production) migration:
- the sharer's API grant on `active` let a stopped share be switched back ON, so a link handed out earlier would show the
  location again: now refused (hint `live_share_ended`);
- a share could be created with any end time (no cap): now at most 24 hours (hint `live_share_too_long`; the app asks 3 h).

| Check (staging, real API, dedicated test accounts) | Result |
|---|---|
| Start, position, public link reads it | pass |
| Signed out / another account: can't read, move, stop, or start in someone's name | pass |
| Stop: link empty at once, coordinates gone; late phone update keeps nothing | pass |
| Switch a stopped share back on | refused |
| > 24 h | refused |
| Block | a block does NOT end a share: the link is a bearer link for the sharer's trusted contact, so whoever holds it keeps seeing it until the sharer stops it or it expires (documented behaviour; owner decision below) |
| Account deletion (real delete-account) | link empty, row gone |
| Expiry with nobody opening the app | the real 5-minute cron ended it and cleared the coordinates after 102 s; latest cron run succeeded |
| Historical ended shares on staging | 0 hold a position |

Journey `liveTrackingCleared` 8/8, 7/8 fail without the migration. Rollback = schema only: coordinates the migration
cleared are gone for good (never a data recovery).

Owner decision needed (not built): should blocking someone also end your own active live shares? It would kill the trusted
contact's link too (the server can't tell who holds a link).

## 3. Account deletion: completeness audit

Method: `scripts/replay/account-deletion-completeness-api.js` on staging (all migrations through 0454): a person with a file
in every bucket a person writes to (profile photo + extra, chat photo, voice note, voice intro, story, memory photo, hosted
gathering cover, ID selfie + document) and rows for messages, match, hosted + attended gatherings, presence, friend-nearby
fix, live share, sighting, typed ask, activity signal, push token, queued notification. Links signed for every file BEFORE
deletion. Deletion through the real `delete-account`; the hourly story-file and ID-document workers run; then EVERY table
in public, private, auth and storage scanned for the person's id and file names.

Result with the staged chain: 35/35.
- every file removed (chat media + profile media by delete-account; story + memory photos by the story-file queue; covers
  by 0403; ID documents by 0400's hourly job, so up to an hour);
- links signed before deletion stopped serving within 23-45 s (the CDN's copy; an immediate request right after deletion
  can still be served from the edge for that window: residual, recorded);
- FOUND + FIXED (20270454, staging): notifications addressed to the deleted person (with a title and the start of a
  message someone sent them) stayed in `push_outbox` until the 7/30-day purge (and forever in a status that purge never
  reaches), plus `domain_event_notifications` rows and the event log's actor id. Journey `accountDeletionNotifications` 3/3
  (fails without); staging rerun: nothing names the person except other people's own notification log about them
  (purged after 7 days).

Production today (0349) is NOT like this: live delete-account removes profile photos, voice messages and ID files, but story,
memory, chat-photo and gathering-cover files stay in storage (0391/0402/0403 not deployed), and 0454's leftovers exist. The
revised policy says so. Mandatory before launch: 0391, 0400, 0402, 0403, 0454 deployed + this test adapted to production.

Not covered: analytics (PostHog has no per-person deletion wired: flag F4), Sentry, Apple/RevenueCat, Spotify, GIPHY
(providers' own retention), backups (production has no PITR; encrypted manual backups kept by the owner contain deleted
accounts until those backups are destroyed: needs a stated backup retention).

## 4. Permissions (Build 90)

Removed: iOS `NSBluetoothAlwaysUsageDescription` and Android `BLUETOOTH`, `BLUETOOTH_ADMIN`. No code and no native
dependency uses Bluetooth (searched source, node_modules manifests + podspecs); added with the 2026-07 app restore. Guard
`src/config/nativePermissions.test.js`. Resolved `expo config` carries none.

Kept (each used by a shipped feature), but their purpose strings are inaccurate: report only, nothing changed:

| Permission | Used by | Problem | Proposed text |
|---|---|---|---|
| Location when in use | distances, nearby results, hosting, live share, friend nearby | says only "crossed paths" | "Nearby uses your location to show what's near you, measure distances, and set meeting points. We never show your exact location to other users." |
| Location always | Crossed Paths background check, live location share | mentions only crossed paths | "If you turn on Crossed Paths or share your live location, Nearby checks your location in the background while the app is closed. We never show your exact location to other users." |
| Camera | profile photo, chat photos, stories, memories, ID verification, gathering cover, business photos | "take a profile photo" | "Nearby uses the camera when you take a photo for your profile, a chat, a story, a gathering or identity verification." |
| Photo library | same uses | "choose a profile photo" | "Nearby uses your photo library when you choose a photo for your profile, a chat, a story or a gathering." |
| Microphone | voice notes + voice introduction | omits the voice introduction | "Nearby uses the microphone when you record a voice note or your voice introduction." |
| Contacts | Find friends from contacts | accurate | - |
| Calendar (expo-calendar plugin) | occasion suggestions (read on device only), add to calendar | accurate | - |

Also: `UIBackgroundModes` lists `location` twice (harmless duplicate from the plugin). Changing purpose strings changes the
native build: owner approval before Build 90.

## 5. Final verification (2026-12-06, local, logs /workspaces/.nearby-verify/v623)

At 886aebb2a (last code change): release-compat of this app from production's 0349 through 0454, 20 checkpoints,
runtime 15/15 at every one (static flags = expected pre-0348 fallback reads, 68 at 0349 -> 2 from 0447 on); from-scratch
replay 578/578; journeys 1724/1724; Jest 670/670 suites, 9,205/9,205. Re-run at e67129289 (HEAD; only docs +
`post-deploy.js` plan text changed) after a codespace restart: journeys 1724/1724, Jest 670/670 suites, 9,205/9,205, iOS
export clean. Not run: phone, real browser, staging after the last commit.

## 6. Not done here (owner)

Production deploys, website publication, merging, Build 90, paid services, staging sign-in renewal (owner action), iPhone
tests, native-language review.
