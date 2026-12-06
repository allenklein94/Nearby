# Sensitive profile fields: who can read what (Round 6 R6-1, 2026-12-06)

Checked on a local replay at 20270457 (the Build 90 candidate's database), not production (production is at 0349, where
20270348 limits direct reads but 0382/0438/0439 are not live). Readers checked: `profiles` column grants for
`authenticated`, `private.people_rows` (the one source of `people_visible_to_me`), `private.dating_candidate_rows` (the one
Dating source, Dating opt-in only), and every client-callable public function whose body names a sensitive column.

## Result per field

| Field | Default for others | Control | Readers outside the owner | Status |
|---|---|---|---|---|
| Sexual orientation | HIDDEN | Profile switch (20270439), existing rows = hidden | people_rows only when switched on; no matching/discovery function reads it | VERIFIED: journey personalInfoSharing 5/5 |
| Birthday | age only; date never | share-with-connections switch (20270440), default off | `get_upcoming_connected_birthdays` (connections who opted in) | VERIFIED: same journey |
| Gender | SHOWN | "Hide my gender" (opt-out) | people_rows, Dating rows, gathering insights (aggregate, >= 3, hidden excluded) | as designed (women-only gatherings use it) |
| Gender identity / interested in | Dating opt-in only | same hide switch | people_rows (Dating-discoverable only), Dating rows | as designed |
| Ethnicity | SHOWN | "Hide my ethnicity" (opt-out) | people_rows, Dating rows | DECISION D1 |
| Religion, diet (Halal/Kosher), drinking, smoking, cannabis, family plans, relationship type, cultural values | SHOWN when answered (every field optional; religion has "Prefer not to say") | answer or leave blank | `basics` in people_rows (any signed-in viewer of a verified profile, not only Dating) + Dating rows | DECISION D2 |
| Matching preferences (age range, ethnicity preferences, appearance preferences, height range) | never | n/a | none (no grant, not in any view or function) | VERIFIED |
| Who they want to see (`show_me`, `discovery_gender`) | Dating opt-in viewers | n/a | Dating rows only (the client checks mutual fit) | DECISION D3 (low) |

## Decisions for the owner (nothing built)
- **D1 Ethnicity default.** A special-category field shown unless hidden. Option A: keep (people chose to enter it).
  Option B: private by default like orientation (0439 pattern: a "show on my profile" switch, existing rows hidden).
  Note: Dating's ethnicity hard filter reads the shown value, so B makes everyone who never turns it on invisible to
  people who use that filter. Recommendation: B only if the filter is changed to read the value server-side without
  showing it (a matching rule, never displayed), which is a separate design.
- **D2 Basics outside Dating.** Religion, substances and family plans reach every signed-in viewer of a verified profile
  (Friends, gatherings), not only Dating. Option A: keep. Option B: these fields only to Dating-discoverable viewers and
  accepted friends/matches (one rule in people_rows, no new screen). Recommendation: B for religion, cannabis, smoking,
  drinking, family plans, relationship type; the rest stays.
- **D3** `show_me` / `discovery_gender` to Dating viewers: keep (needed for mutual fit) unless D1-B moves matching server-side.

Counsel questions (R6-11): special-category data (ethnicity, religion, orientation) consent wording; whether D2-A is
"manifestly made public".
