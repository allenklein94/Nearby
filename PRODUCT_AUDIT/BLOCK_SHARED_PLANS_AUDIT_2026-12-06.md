# Blocking across every shared plan (owner, 2026-12-06): audit + migration 20270452

Status: BUILT, TESTED LOCALLY, LIVE ON STAGING ONLY (2026-12-06). NOT merged, NOT on production (prod at 0349), NOT in
Build 89. Extends R1 (20270451, gatherings) to every shared planning surface with the SAME rule; no second blocking system,
no new screen.

## The rule (one, platform-wide)

| Who organizes the plan | What a block does |
|---|---|
| One of the two people (group plan initiator, occasion host, business-request plan host or co-organizer list owner, shared-night creator) and the plan isn't over | The OTHER person's place ends: participant / invitation / co-organizer / share row removed (copied first into `private.block_plan_removals`). With it go the plan page, its business request + offers, the plan chat, the roster, any location the plan carries, their undecided votes and date marks, and queued pushes about it to either person. |
| A third person | Nobody is removed, nothing is cancelled. Each is hidden from the other: rosters, organizer lists, "who confirmed", the plan chat, who proposed an option. |

Both directions (blocker or blocked organizes). No push to either side. Unblocking restores nothing (rows are deleted;
the record is private, no client grant). Re-adding by any path (invite function, direct insert/update, surprise reveal)
is refused by backstop triggers (`zz_plan_place_block_guard`, hint `blocked_pair`).

## Coverage

| Surface | Organizer blocked either way | Third-party plan |
|---|---|---|
| Group plans (`group_plan_participants`, dietary, offer confirmations) | participant + dietary removed; confirmations removed unless booked | roster + confirmations filtered by `viewer_blocked_either_way` |
| Group occasion plans (`occasion_group_plan_participants`, votes, date availability) | participant removed; votes + dates while voting | `get_occasion_group_plan_detail` filters participants, hides a blocked proposer |
| Business-request plans (`plan_organizers`, plan chat) | co-organizer removed | `get_plan_participants` / `get_plan_organizers` filtered; chat read policy hides the other's messages |
| Shared nights (`plan_shares`) | share removed | (no third-party view exists) |
| Organizer invites more people | `invite_more_to_occasion_group_plan` skips a blocked person | - |
| Surprise reveal | `reveal_occasion_group_plan` skips a blocked honoree | - |
| Notifications | queued (pending/retry) pushes to either person naming the plan, its request or group plan dropped | plan-chat push already skipped blocked pairs |
| Location | a removed person loses the plan, its request (and so the initiator's point) at once | unchanged: only participants see it |

## Money

Participants never pay in Nearby: a booking and its payment belong to the organizer as the requester. A booked group
plan keeps its booking; the removed person's offer confirmation is KEPT as the transaction record (removed only when
nothing is booked). Nothing is cancelled for unrelated participants.

## Verification

- Journey `blockEndsSharedPlans` 11/11 with 0452; 7/11 fail without (the 4 that pass without are the "nothing changes"
  third-party checks). People I (organizer), A, B, O, T, W; 9 scenarios incl. booked plan, surprise, chat, shared night.
- `planMessagePush` reworked: a block between the HOST and an organizer can't coexist with a place any more, so the test
  now blocks two co-organizers (5/5).
- Rollback: apply + rollback = identical schema; re-apply identical.
- Staging real API (`scripts/replay/block-ends-plans-api.js`, 5 dedicated test accounts, both directions): 29/29,
  0 leftovers. R1 staging checks re-run after it: 22/22 + 46/46.
- Full local run v620 (replay 576/576 + journeys + Jest) after the final change: see CLAUDE.md status line.

## Limits (reported, not fixed)

1. Deploy order: 0452 comes after 0372/0373 (held until production moderation is funded), so it can't reach production
   before them; `deploy.js` enforces number order.
2. Pre-existing: a group-plan participant whose status is `left` or `declined` can still read the resulting business
   request (incl. the initiator's point) and its offers, because `is_group_plan_participant` ignores status. Separate fix,
   needs its own decision.
3. Third-party group plan with both people: `confirm_group_plan` still counts both; they can't see each other, but the
   booking includes both. Accepted (owner rule: never disrupt unrelated participants).
4. Already-delivered notifications on a phone can't be recalled.
5. Native review of the reworded block confirmation (10 machine-authored languages).
