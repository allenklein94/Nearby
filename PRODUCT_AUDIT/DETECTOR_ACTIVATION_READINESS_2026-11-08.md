# Shared-device + shared-text detectors: activation readiness (2026-11-08)

**Status: PREPARED, NOT ON. Both detectors stay disabled and store nothing. Staged on `post-tier1/detector-activation-readiness` (stacked on 0406's branch); no migration here, no number set, not merged, not deployed, not in build 87.** Turning either on needs the owner's separate approval, per detector, per run.

## What was built

- `scripts/trust-safety/detector-switch.js`: status (read-only), `on --detector=device|text`, `off --detector=device|text|all`. **This replaces the "separate activation migration" 0376 and 0378 describe:** a numbered migration would sit in the deploy chain and could be deployed along with the others by mistake. A guard test fails if any migration sets a detector number.
- `on` refuses until every gate holds, each read from the thing itself: migration deployed, secret present, no client or service-role access, retention job scheduled, the published Privacy Policy carries the disclosure, approval code bound to the numbers and the migration's exact text. It commits the numbers, then backfills once in a separate transaction.
- `off` is instant. Cases stay for an admin; stored keys age out.
- Journey `detectorActivationReadiness`: runs the switch's own statements through the scenario matrix below.

## Exactly what each one reads and stores

| | Shared device (0376) | Shared text (0378) |
|---|---|---|
| Reads | the Expo push token the app already registers | a published bio; the description of a PUBLIC, visible gathering. Never messages, friends-only or invite-only text |
| Stores | HMAC of the token, account id, first + last seen | HMAC of the normalized text, account id, source, gathering id, first + last seen |
| Never stores | the token, device model, OS, IP, location, ad id | the text, an excerpt, its length or language |
| Kept | 90 days after last registered (12 months for a suspended account's keys; 90 days under 0406 for an unresolved one) | 30 days after last posted |
| Deleting the account | sightings go, except the two kept-key cases above | sightings go |
| Sent elsewhere | nothing | nothing |
| Does | one private admin case. Never restricts, scores or notifies | same |

## False positives: what can be said today

**No real false-positive rate can be measured.** Production has about 10 accounts, all the owner's. These are the ordinary situations tested, at the proposed numbers:

| Situation | Result |
|---|---|
| Couple sharing a phone (2) | nothing |
| 3 accounts on one phone (the owner's iPhone today) | nothing |
| Household of 4 with no other signal | nothing (many-accounts needs an independent case too) |
| Family member of a suspended person on the same phone | **one case about them. A real false positive, by design:** the case says it isn't proof, nobody is told or restricted |
| Short bio (< 80 chars or < 12 distinct words) | ignored |
| One host repeating a description on 6 gatherings | nothing |
| Friends-only description | never read |
| 4 accounts with the same long bio | nothing |
| 5 co-organisers with the same long bio | **one case. The known false positive;** the only remedy is closing it or `exclude_shared_text` |
| Same text with different capitals + punctuation | still a copy (so simple edits don't hide it) |

## Findings

1. **The published Privacy Policy forbids the device detector today.** Line 38 says the token is "used solely to deliver notifications". The switch refuses while that sentence is there. The policy must change first, and that's a real change for anyone who agreed to the old wording.
2. **Secrets are readable by the `postgres` and `supabase_read_only_user` roles** (checked on the local stack). Anyone holding those can test a guessed number or token against stored keys, and rotating a secret orphans every key. They are not reachable from a client or the service role. Needs the owner's secret review (already a recorded gate); 0406 raises the stakes by keeping more number keys.
3. **Shared text misses some languages.** The word gate counts space-separated words, so Chinese, Japanese and Thai bios will rarely reach 12 words: a false negative, not a false positive. Not fixed (no new detection work ordered).
4. **The device check takes a global lock on every token write**, which includes every app launch that re-registers. Fine at today's volume; measure before real scale.
5. **The 4-account and 5-account numbers are your recorded preferences, not validated.** The 5 is provisional by your own note.
6. **Token behaviour is unverified on real devices:** whether a reinstall or restore changes the token decides how often this fires or misses. Only real phones show that.

## Recommendation

Turn on only after external users exist, and in this order: policy published -> secret review -> `device` -> `text` a little later, so a surprise is attributable. Review after 30 days: how many cases, and how many closed "No action needed". If most close that way, raise the number or switch that detector off. Don't turn on before launch for its own sake: with only the owner's accounts there's nothing to detect.

## Owner decisions (2026-11-08)

1. **Numbers kept as provisional testing thresholds, not evidence of accuracy:** 4 accounts (shared device), the existing suspended-reuse rule, 5 accounts (shared text). They open review cases only, never an automatic restriction.
2. **Production activation stays disabled until privacy review and validation are complete.** Line 38's "solely" must be corrected and reviewed before any expanded use of the token; the switch refuses until then.

Still open: the policy wording above is a draft for counsel, NOT published ("To help protect people from repeat abuse, we may compare a protected, one-way form of your notification token, your public bio and your public gathering descriptions with those on other accounts. We don't keep the token or text in this form, and a match only prompts a private review by our team. We keep this for up to 90 days (token) and 30 days (text)."). The 30-day review in the recommendation stands unless changed.

## Not verified

No production run; no real push token; no real phone; prod journeys, grants vs prod and the prod aborted rollback remain deploy gates for 0376 and 0378.

## Verification results (local only)

Run 2026-11-09 on an isolated local stack (Supabase Postgres 17.6.1.003, never production), top of the stack at `f5447880`. Log: `/workspaces/.nearby-verify/v407/progress.log` (not in Git).

- Journey `detectorActivationReadiness` 20/20, running the switch's own statements through the scenario matrix above. All journeys 1348/1348; `shared-device-concurrency` and `shared-text-concurrency` pass; Jest 557 suites, 7527 passed, 11 todo; iOS + web bundles export cleanly.
- The false-positive table above is these scenarios at the provisional numbers. **It shows what the rules do, not how often they'd be wrong on real people.** Neither detector was turned on anywhere outside these tests.

## Update 2026-12-19: all detectors on one page

Owner: prepare everything, no production activation. **State: every detector off and none deployed (production is at 0349).**
Numbers read from the migrations and switch scripts on `post-b89/website-fixes`.

| Detector | Migration | Opens a case when | Number | Comes on with |
|---|---|---|---|---|
| Repeated messages | 0363 + 0365 | similar message to 5 people in 60 min | approved | 0365 |
| Several limits reached | 0363 + 0365 | 3 different limits in 60 min | approved | 0365 |
| Join burst, location jumps | 0363 + 0365 | only together with a second, different signal within 24 h | approved | 0365 |
| Same photo | 0357 + 0358 | exact photo on 3 accounts, or 2 with similar names | approved | 0358 |
| Similar photo | 0368 + 0380 | near-identical photo, same account rule | distance 10/10 (0 wrong in 49,141 unrelated pairs) | 0380; off/on by `photo-detection-switch.js` |
| Gathering signals, repeated cancellations | 0385 + 0386, 0412 | short-notice or repeated cancelling on real attendees | approved, not calibrated on real use | 0386 / 0412 |
| Shared device | 0376 | 4 accounts on one phone, or a suspended person's phone | provisional | `detector-switch.js --detector=device` |
| Shared text | 0378 | the same long public text on 5 accounts | provisional | `--detector=text` |
| Shared website | 0413 | the same website from 5 accounts in 30 days | provisional | `--detector=link` |

So the first six rows switch on **with their migrations**: approving those migrations in production is the activation. To deploy without
activating, 0365, 0380 and 0386 have to wait, and number order then holds back everything after them. Decide that before stage B.

**The same for all:** a detector opens a private case for an admin. None refuses, hides, limits, scores or informs anyone. New cases are capped
per day. "No action needed" changes nothing for the person.

**Handling wrong alarms:** (1) read what matched; it is a reason to look, never proof. (2) Close as "No action needed" with a note.
Families, couples and co-organisers are the known wrong alarms (table above). (3) If more than half of one detector's cases end that way
over 30 days, switch that one off and discuss its number.

**Undo:** the switch scripts' `off` works at once; for the migrations' numbers the rollback scripts. Open cases stay readable. Only a person can
restrict an account, and that is reversible (Reinstate / Lift Pause, appeals procedure).

**Still missing before any of it, in order:** the migrations themselves; the Privacy sentences for 0357, 0363, 0376, 0378 and 0413 published
(the published policy says the push token is used only for notifications, and the device switch refuses while it does); the review of which
database roles can read the comparison keys; real users. With 10 accounts, all yours, your own phone would be the first case.

**Recommendation:** rows 1-6 with their migrations, rows 7-9 about 30 days after launch, one a week.
