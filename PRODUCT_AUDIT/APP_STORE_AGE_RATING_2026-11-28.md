# App Store age rating (2026-11-28)

**Status: COMPLETED by the owner in App Store Connect, 2026-11-28. All seven sections saved. Apple's calculated rating: 18+.**

Answers were based on the read-only audit of what is live: build 87 (`build-87-ios`, 2a28c8e85) + production on 0347.

| Section / question | Owner's saved answer | Audit basis |
|---|---|---|
| Age Assurance | No | Self-declared birthdate only: onboarding blocks < 18 (`CompleteProfileScreen.js`, `MIN_AGE = 18`), DB check `must_be_18_plus` on `profiles.birthdate` (not null). No ID / age verification, estimation or parental controls; "ID Verified" doesn't check age. |
| Social Media | Yes | Profiles, friends, gatherings, stories, Dating discovery. |
| Social Media Disabled for Users Under 13 | No | No Declared Age Range API or under-13 mode exists; the minimum is the self-declared 18+ gate (owner's choice of answer). |
| Messaging and Chat | Yes | 1:1 chat, gathering chat, plan chat, business conversations. |
| Shared Location | Yes | Date check-in live share + snapshot (exact), Crossed Paths (approximate area + name), Friend is nearby (yes/no ~1 mi), gathering meet-up point (approved attendees), approximate gathering distance + public story pins, Dating Browse area (~6-7 mi). |
| Advertising | No | Sponsored code ships in build 87 but nothing can be served or sold: allow-list 0 rows, 0 placements, 0 payments, no Stripe secrets on prod. Temporary Boost is free (routing preference). |
| Dating and Relationships | Yes | Dating discovery (Crossed Paths, Browse), match flow, date check-in. |

## Pre-launch improvements (tracked; SEPARATE from Batch 1, never a gate on 0348-0354)
None started. Each needs its own owner decision before any build.

| # | Item | Notes |
|---|---|---|
| AR1 | Evaluate + implement Apple's Declared Age Range API where applicable | Needs a native module (new build), iOS version check, behaviour when declined; Android equivalent separate. |
| AR2 | Strengthen age assurance beyond self-declared birthdates | Options to evaluate (privacy, retention, cost): AR1's signal, age estimation, ID check; ID retention is still not built. |
| AR3 | Accounts with incomplete profiles must not read restricted social content via the API | Today a signed-in account with no `profiles` row can't write (every social table references `profiles(id)`) but can read some content (e.g. profiles visible to signed-in users). Check after Batch 1 (0348 narrows profile reads) before designing the fix. |
| AR4 | Verify content moderation supports the declarations | Public-text screening (0373), offer screening (0372), photo moderation, reports (0355/0370) are mostly STAGED, not live; re-check once deployed. |
| AR5 | Revisit the Advertising declaration before activating paid sponsored placements | Turning on the allow-list / Stripe live = change Advertising to Yes first. |
| AR6 | Revalidate all seven sections against the final release build | Build 88+ changes Crossed Paths (0353 consent + pool-only presence) and other answers' basis; re-audit before submission. |
