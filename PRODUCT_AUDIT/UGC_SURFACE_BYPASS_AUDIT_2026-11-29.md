# User-generated content: every surface vs its server gate (2026-11-29)

Owner request 2026-11-29 (after M7/M8): "Audit all remaining user-generated text, images and media surfaces for equivalent
moderation bypasses." Method: every `public` table with a free-text column that a client can write (directly or through an
RPC) was listed from a schema dump of the replay at 0443 (`/workspaces/.nearby-verify/catchup/p2/rb-first.sql`), plus every
function a signed-out caller can execute, plus every storage bucket; each was matched to the server gate that stands
between the writer and the next reader. Code reading + the replay schema; nothing in production read or changed.

"Server gate" = enforced by the database or a service-role function on every write path (app, RPC, direct API). An app-only
check (`moderate-text` / `screenUserContent` in the app) never counts as a gate.

## 1. Text

| Surface | Who reads it | Server gate (status) |
|---|---|---|
| Profile name, bio, prompts, details | everyone who can see the profile | 20270373 (STAGED) |
| Gathering title / description | its audience; signed-out invite preview | 20270373 (STAGED); preview reads `moderation_state = 'visible'` |
| Community name / description, Q&A, photo comments | members / audience | 20270373 (STAGED) |
| Gathering + community group chat | members | 20270373 post-screen + hide (STAGED) |
| Business offers, profile, availability, packages, updates, replies, notes | customers | 20270372 / 20270415 (STAGED) |
| Request note to ONE business, partnership message, customer -> business message | the business | **M8: 20270445 (STAGED, needs build 89)** |
| **Group-plan invite page + shared-night page (signed out, by link)**: plan title, decided option label, night title, stop labels; a held gathering's title on a night | anyone with the link, on Nearby's own site | **GAP found here -> FIXED by 20270447 (STAGED, no build gate)**: printed only when screened for its author or app template text; otherwise the page's neutral line. Held gathering never named. |
| 1:1 chat (`messages`), plan group chat (`plan_messages`), date proposals, icebreakers, shared playlist, message reactions | the other person / the group the creator chose (friends, matches) | none by design: private communication, report + block (idea 21, accepted). `plan_messages` is the one GROUP chat outside 20270373: its members are only people the plan's creator invited (friends / matches), unlike gathering chat (strangers can join). **Owner decision** whether to post-screen it like gathering chat (same queue, one trigger). |
| Group plan title / option labels / guest names inside the app | invited friends | none (private, chosen recipients); the public page is now gated (row above) |
| Relationship tools (diary, constitution, goodbye archive, legacy, memory vault, decisions, stress test, timeline, trip ideas) | the person or the couple | none needed (personal records) |
| "How was it?" words, Interested, reports, business-application text, business customer notes, AI-policy names | the author / admins / the business itself | none needed (never shown to another user) |
| Typed asks (`raw_text`, `discover_sessions`, `intent_*`) | nobody (never sent to a business; 180-day purge) | none needed |

## 2. Images and media

| Surface | Server gate (status) |
|---|---|
| Profile photos (main + extra) | LIVE: 0349 + moderate-photo v18 (fails closed, verified 32/32 on prod) |
| Gathering memory photos | **M7: 20270444 (STAGED)**: private until moderate-photo approves the exact object; outage = pending + retry |
| Stories, Business Moments, gathering covers | 20270388 / 20270389 / 20270390 (STAGED: paused or host-only) |
| Offer media, voice intros, community cover URLs, bucket limits | 20270441 (STAGED) |
| Business logos | 20270441 private upload + 20270446 quarantine (STAGED; window = seconds, below) + 20270442 closes client writes (needs build 89) |
| Chat images / video | none by design (report-based, idea 21; `moderate-chat-image` has no caller) |
| ID documents | admins only (0349 / 0400), never shown to users |

## 3. Business logo lifecycle (owner's exposure question)

| Case | Before | After 20270441 + 20270446 (+ 20270442) |
|---|---|---|
| Build 89+ upload | n/a | private bucket only; public copy written by the server after approval |
| Build 87/88 upload, app then screens | public until moved | moved private before classification |
| Build 87/88 upload, app closes / offline / never screens | **public indefinitely** | queued by a storage trigger at row insert, worker called at once (pg_net); sweep every minute re-sends; moved private |
| Direct Storage API upload | public indefinitely | same as above (the trigger fires on every client insert) |
| Moderation outage | n/a | the MOVE needs no moderation (only Storage); the file is private while screening waits |
| Storage itself down | n/a | stays queued, retried with backoff; alert via 0443 job monitoring |

Remaining window, documented and not closable while builds 87/88 may upload to the public bucket: from the row insert to the
worker's removal (normally seconds; at worst one sweep + retries), plus any CDN copy fetched inside it for the bucket's cache
time. Closed fully only by 20270442 (M4: every business device on build 89+, before any outside business). Journey
`logoQuarantine`; staging check in the 0446 post-deploy steps (kill the app after a logo change: 404 within a minute).

## 4. Result

- New gap found and fixed: signed-out guest-link pages (20270447, journey `publicGuestText`, guard `src/qa/publicGuestText.test.js`).
- One owner decision: post-screen `plan_messages` like gathering chat, or keep it report-based like 1:1 chat.
- Everything else is either gated by a staged migration already in the sequence or private by design (idea 21).
- None of the staged gates is live: production is at 0349. Every row marked STAGED is still exposed on production until its
  migration deploys (sign-up is closed; only the owner's accounts exist).
