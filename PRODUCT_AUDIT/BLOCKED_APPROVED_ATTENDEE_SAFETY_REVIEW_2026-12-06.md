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
