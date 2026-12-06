# Safety review: an already-approved attendee keeps the gathering and its meet-up point after a block (owner, 2026-12-06)

Review only. Nothing changed. Behaviour today = the 2026-11-11 owner decision recorded in 20270411 ("a block never ADDS
access; keep existing reservations"). Sources: 20270411's header, `host_remove_gathering_attendee` (20270120),
`check_in_to_gathering` (20270326), `get_gathering_meetup_point` (20270320), and the staging API run of 2026-12-06
(`scripts/replay/block-privacy-api.js`, 45/45: "gathering = true, meet-up point = true" after either block).

## 1. What happens today (production) and after 0411 (staged)

When a host and an ALREADY-APPROVED attendee of an upcoming gathering block each other (either direction):

| | Production now (0349) | After 0411 |
|---|---|---|
| Attendee keeps the gathering page, exact meet-up point, time-change pushes, check-in | yes | yes |
| Attendee and host see each other's group-chat lines, 1:1 messages, waves, friend requests | no (hidden both ways) | no |
| Host's attendee list in the app shows the person | no (the app filters them out) | no (the server hides the row too) |
| Host can remove the person from the gathering | **not from the app** (row hidden); a modified client could still read the row id and call `host_remove_gathering_attendee` | **no way at all**: the row is unreadable, and removal needs its id |
| The person's seat counts toward capacity; "N attending" includes them | yes | yes |

Nothing in Nearby knows whether a meet-up point is a private home: there is no "private residence" field. The host drops
a pin; for a house party, that pin is the host's home.

## 2. The safety problem

1. **Host blocks an attendee they now fear** (the scenario blocking exists for): the person keeps the host's exact
   address and the time, can still check in, and the host can't remove them. After 0411 the host can't even SEE that
   they are still attending: the list hides them, and only the count gives a hint. Their only lever is cancelling the
   whole gathering. For a gathering at a private residence this is the most serious case.
2. **Attendee blocks the host:** the attendee chose to cut contact, but keeps the address. Low risk to the attendee (it's
   their choice); but it also hides the attendee from the host (after 0411), so a person could block the host and then
   attend invisibly.
3. **Waitlisted / pending people** are already safe: 0411 stops promotion of a blocked person, and a pending request
   never gave the point.

So "keep the reservation" protects the blocked person's plans at the cost of the blocker's physical safety. For a public
venue (a café) the cost is small; for a home it isn't, and Nearby can't tell the two apart.

## 3. Recommendation (needs your decision; nothing built)

**R1 (recommended): a block ends the other person's place at the blocker's own upcoming gatherings, both directions.**
- When A blocks B: if A HOSTS an upcoming gathering B is approved / pending / waitlisted for, B's row is removed with no push and no reason (today's
  `host_remove_gathering_attendee` sends nothing for an approved person but "The host couldn't approve your request" for a
  pending one; the block path would send nothing for any status), so the block isn't announced. B loses the page and meet-up point; the seat goes to the next unblocked waitlisted person.
- When B (an attendee) blocks A (the host): B leaves A's upcoming gatherings (their own choice to cut contact).
- Past gatherings, memories, and gatherings where both are ordinary attendees of a third person are untouched (no row
  of theirs gives either one the other's private address).
- Done server-side inside the block path (`block_and_unmatch` and a trigger on `blocks`, so a direct API insert can't skip it).
- Trade-offs: B may infer the block when the gathering disappears from their plans (the same inference as any host
  removal today); a booked business offer on that gathering is unaffected (it belongs to the host).

**R2 (also recommended, small):** the block confirmation says it: "They'll also be removed from your upcoming gatherings"
(one new string, native review). It's added only if R1 is built.

**R3 (smaller alternative to R1):** host direction only (host blocks attendee = removal); attendee-blocks-host keeps the
current behaviour. Leaves case 2's invisible attendance.

**Not recommended:** a "private residence" flag that changes block behaviour only for homes: hosts won't reliably set it,
and the failure is the dangerous case.

## 4. Order and gates

- It must be a new migration numbered after the staged ones (deploy order), and live before public sign-up reopens.
  Production today: 0 blocks, sign-up closed, 10 accounts (all yours), so no one is exposed now.
- Verification: a journey (both directions, removal, waitlist promotion skips the blocked person, no push to the removed
  person) + the staging API test extended (meet-up point refused after the block).
- No change will be made without your decision on R1 / R3.

## 5. R1 APPROVED + BUILT (owner, 2026-12-06: mandatory pre-launch safety requirement)

Migration **20270451_block_ends_shared_gatherings** (sha256 fbbd8018…ca85e), on `post-b89/website-fixes`. NOT merged,
NOT on production. **Deployed to STAGING** 2026-12-06 03:37 UTC through `deploy.js --target=staging` (rolled-back check
first, ledger row recorded, owner approval "implement on the candidate branch and staging").

### What a block now does (both directions, database-enforced)

An AFTER INSERT trigger on `blocks` runs for every block, however it is made (the app's `block_and_unmatch` or a modified
client's direct REST insert). For every gathering HOSTED by either person that has not ended (upcoming or under way):

| Owner's item | Handling | Proven by |
|---|---|---|
| Approved attendees | Row removed: page, exact meet-up point, chat and check-in end with it | journey + staging |
| Pending join requests / waitlist | Row removed; the freed seat goes to the next waitlisted person who isn't blocked | journey |
| Invitations | Pending invitations between the two, and to either one for the other's gatherings, become `expired` (never `declined`) | journey |
| Co-hosts | None exist in Nearby (no co-host table or role; checked). Business-hosted gatherings: the host is the business owner's account, handled like any host | code check |
| Recurring gatherings | Each occurrence is its own row (each one removed); the next occurrence's "It's happening again" push skips anyone blocked with the host | journey |
| Gathering chat / attendance access | Read and send both end with the row (chat policy needs attendance) | journey + staging |
| Cached info / private location | No client caches the meet-up point or attendee lists on the device (checked: AsyncStorage, scheduled local notifications); queued, undelivered pushes about those gatherings are dropped | journey |
| Notifications revealing the blocker | No push, Activity line or reason to either side; the removed person sees the gathering gone, like any host removal | journey + staging |
| Unblocking | Restores nothing (the row is gone; rejoining = a fresh request under the normal rules, still refused while blocked) | journey + staging |
| Paid reservations / refunds | No attendee ever pays for a gathering: only the HOST can ask businesses for a gathering (`create_business_request_for_gathering`: "Only the host can ask…"), and payments belong to that requester. A block never touches business requests, offers, bookings or payments | code check |
| Gatherings under way | Same as upcoming (check-in refused from then on); the removed row, incl. its check-in time, is kept in a private record | journey + staging |
| Historical records | Ended gatherings untouched; every removal copied first to `private.block_attendance_removals` (status, check-in time, which side blocked, under way or not; no client access, deleted with either account) | journey + staging |
| Unrelated attendees | Untouched, incl. gatherings of a third host where both attend (neither one's private point is the other's) | journey + staging |
| Modified clients | Direct REST insert into `blocks` triggers it; direct re-insert of the attendance row and `join_gathering` refused while blocked | journey + staging |

Block confirmation (11 languages, `ui.reportBlock.theyWontBeAbleTo`, machine-authored except English, needs native review):
"They won't be able to contact you again, and won't be notified. Any existing match between you will be removed. If either
of you is going to a gathering the other is hosting, that spot is cancelled and its meeting point is no longer shared.
Unblocking won't restore it."

### Verification (local + staging)

- From-scratch replay 575/575; journey `blockEndsSharedGatherings` 10/10; **10/10 fail with 0451 rolled back**; re-apply
  schema diff 0; rollback restores `generate_next_recurring_gathering` byte-identical to 20270248's.
- All journeys on that replay **1702/1702** (160 suites), incl. 0411's `blockedAttendeePrivacy` (adjusted: it pauses 0451's
  trigger for its own blocks, because it tests 0411's READ rule for rows that coexist with a block).
- Staging real API (`scripts/replay/block-ends-gatherings-api.js`): **22/22**, 0 leftovers: direct REST insert + the app's
  RPC; reads, meet-up point, chat read/send, check-in under way, rejoin by RPC and by direct insert, the private record
  unreachable, no push, unblock restores nothing.
- Staging `block-privacy-api.js` rerun: **46/46**, 0 leftovers (its over-blocking check now = the unrelated attendee keeps
  their own place, since the blocked person's place ends by design).

### Limits (stated, not fixable in software)

- Revoking access can't erase what someone already saw, screenshotted or added to their own calendar.
- The removed person may infer the block from the gathering disappearing (the same as any host removal).
- Group plans and shared nights (occasion planning) are NOT attendance-based and are not changed by a block (messages
  are hidden both ways as before). Reported for a separate decision if wanted.
- **Deploy order:** 0451 is numbered after 0372/0373, so under `deploy.js`'s strict number order it can't reach production
  until 0372 + 0373 (held for Anthropic) are live. Same constraint as 0382 and 0411. Not changed (renumbering is refused).
