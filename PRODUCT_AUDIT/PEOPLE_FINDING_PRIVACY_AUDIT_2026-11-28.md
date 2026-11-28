# People-finding privacy audit (2026-11-28)

Owner decision 2026-11-28: contact matching leak = CRITICAL mandatory pre-launch privacy fix; audit every other
people-finding surface. Fix = migration 20270438 (`post-tier1/prelaunch-privacy`), separate deployment approval.

## Method

Replay database through 20270437 (isolated, never production). Listed every `public` function a signed-in account may
execute whose result carries `display_name` or `photo_url`, plus every view `authenticated` may read that carries them,
and read each one's filters. Searched for people name-search functions (none exist).

## Findings

| Surface | Production today (0347) | Branch before 0438 | After 0438 |
|---|---|---|---|
| `match_contacts_to_users` | LEAK: name + photo for every account whose number matches, incl. people who blocked you, hidden + suspended accounts | filtered by 0382 (block either way, hidden, suspended, served-profile cap) | + confirmed phone + `person_discoverable` (0352) |
| `get_mutual_friends` | LEAK (same body): block checked only against the viewed profile, never per listed friend | same | each listed friend: no block either way, visible, not suspended; empty for a profile the caller may not read |
| `get_upcoming_occasions` | LEAK: owner's name shown across a block (friendship checked, block not), also from suspended owners | same | `_are_connected` (includes blocks) + owner not suspended |
| `get_friend_discovery_candidates`, `get_suggested_friends`, `get_nearby_friends`, `get_connected_open_business_requests`, `get_upcoming_connected_birthdays` (0440) | various | filtered | unchanged |
| `people_visible_to_me`, `dating_candidates_visible_to_me` | — | `viewer_may_read_profile` (block either way, hidden; suspension sets hidden) | unchanged |
| `get_shared_experience_plans` | — | `_are_connected` (includes blocks) | unchanged |
| `get_experience_shares` | — | the plan's own creator only | unchanged |
| Business-facing lists (`get_business_conversations_summary`, `get_business_top_members`, `get_business_returning_occasion_customers`) | — | business relationship, not people-finding | NOT changed; a personal block between a customer and a business manager is not applied there (product decision if wanted) |

Why `get_mutual_friends` leaked even with a block: the `blocks` insert policy lets a client insert a block directly;
only `block_and_unmatch()` removes the friendship. A direct block leaves the friendship row, so that friend still
appeared in other people's mutual-friend lists to the person they blocked.

Not added (product decisions, not leaks): a "let people find me by my phone number" opt-out (none exists today;
contact matching is limited to people who have your number + the rules above); applying personal blocks inside business
customer lists.

## Exposure window (owner decision needed)

`deploy.js` deploys in number order, so 0438 (and 0382) close the contact leak only after Phase B (build 88). Batch 1
(0348-0354) does NOT touch these functions. Options:

1. Keep as is: the leak stays live until 0382 / 0438 deploy. Today's real exposure: 10 production accounts, all the
   owner's or test accounts; sign-up is closed in Auth.
2. Carry the filters into a not-yet-approved Batch 1 migration (precedent: 0353 carries 0383's guard). Natural carrier =
   20270352 (verified phone for discovery), using only objects that exist at 0352 (no `serve_profiles`). Changes 0352's
   hash; its approval code is regenerated; build 87 unaffected (same shapes, fewer rows). Recommended if public sign-up
   could reopen before Phase B.

## Verification (local only, 2026-11-28, `/workspaces/.nearby-verify/v506`)

Journey `peopleFindingPrivacy` 6/6 as real signed-in users; with 0438-0440 rolled back 5/6 fail (the sixth is the
ordinary positive case); rollback of 0440 -> 0438 = the 0437 schema (0 diff lines); re-apply 0 diff. Real-API checks
are in the post-deploy plan.
