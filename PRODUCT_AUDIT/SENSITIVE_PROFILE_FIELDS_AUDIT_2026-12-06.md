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


## Owner decisions taken (2026-12-06) and what was built

- **D1 = B, BUILT as 20270459** (staged; LOCAL + STAGING tested, not on a phone, not in production). `ethnicity_visible`
  (default false, every existing account false). Shown to others only when on (and not the older hide flag). The Dating
  ethnicity preference is now decided by the SERVER: the Dating rows carry `fits_ethnicity_preference` (the viewer's own
  preferences against the real value), so the value never reaches another phone. Remaining disclosure (for counsel): a
  viewer with a preference learns yes/no "fits my chosen set" about each person they see in Dating.
- **D2 = B, BUILT as 20270459.** Religion, drinking, smoking, cannabis, family plans, relationship type live in
  `private_basics` (no client read; a direct write is refused), shown only to Dating viewers of a Dating person, one answer
  at a time, only once turned on (`dating_basics_visible`, default none). Owner sees all of their own. Hidden answers are
  not compared for compatibility or card reasons (a comparison would reveal them). Diet (Halal/Kosher) and cultural
  values (free text) were NOT moved: the owner's list named religion, substance use and family plans; **owner to decide**
  whether Diet and Cultural values join the list (one line in `private.sensitive_basics_keys()` + the app's
  `SENSITIVE_BASICS_KEYS`; a test keeps the two equal).
- **Every read path checked** (journey `sensitiveProfileFields` 8/8, rolled-back 8/8 fail): direct `profiles` reads,
  `people_visible_to_me`, `dating_candidates_visible_to_me`, `browse_dating_candidates` (the Dating search), own read
  through `get_my_profile`. Embedded reads go through the same views (PostgREST embeds use the same grants). Cached copies
  on other phones keep whatever they loaded until they reload (minutes; no server cache exists).
- **Old builds:** builds <= 89 keep saving profiles (the trigger moves the answers). A build <= 89 viewer with an
  ethnicity preference sees FEWER Dating people (it compares the now-null value) until build 90: accepted transition,
  build 90 must ship before or with 0459 in production.

## D3: who can discover Dating people (investigated, NOT changed; owner decision needed)

**Current behaviour (code-verified, `private.dating_candidate_rows` + `private.people_rows` at 20270459):**
1. The Dating rows require the PERSON SHOWN to be in Dating (`is_dating_discoverable(onboarding_motivations)`), verified
   and not hidden, not blocked, discoverable. They do **not** require the VIEWER to be in Dating. Since 0382 a viewer reads
   only people a capped discovery function served them or they are connected to, so this is not open enumeration, but a
   Friends-only account calling `browse_dating_candidates` directly (the API, not the app) still gets Dating people's
   cards: photo, bio, age, gender identity, who they want to see (`show_me`, `discovery_gender`), height, interests.
2. `people_rows` (Friends, gatherings) shows `relationship_intention` and `connection_goal` to every viewer, and
   `gender_identity` / `interested_in_genders` of a Dating person to every viewer (not only Dating viewers).

**Privacy implication:** someone who never joined Dating can learn who is dating and who they want to meet. Dating
participants reasonably expect to be seen by other daters (that is the consent they gave), not by anyone with an account.
The app itself only shows Dating to people in Dating, so this is an API-level gap, not a visible one.

**Recommendation (one rule, no new screen):** (a) the Dating rows and `browse_dating_candidates` return rows only when the
VIEWER is in Dating too (`private.viewer_in_dating()`, already built in 0459); (b) in `people_rows`, the Dating-only
fields (`gender_identity`, `interested_in_genders`, `relationship_intention`) only to Dating viewers or accepted
friends/matches. Effects to accept: a person who leaves Dating immediately stops seeing Dating cards (expected); Crossed
Paths for a non-Dating viewer already shows nothing in the app. Implementation = one migration + journey, about the size
of 0459. **Not built: changes who can discover whom, so it waits for the owner.**
