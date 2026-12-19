# The one test sequence (2026-12-19)

Replaces "open 50 checklists". Every older checklist keeps its exact steps; this page says WHEN each check runs and WHO runs it.
Nothing was dropped: the table at the end lists every check number of every feature checklist and the session it belongs to.

Why it is shorter: the same four display checks (dark mode, large text, VoiceOver, Reduce Motion) were repeated in almost every
checklist. They now run once, as one pass over the screens, at the end of session 4. Sessions with the same setup are merged.

**Result words:** PASS / FAIL / USABILITY (works, but you hesitated) / SETUP-BLOCKED (something wasn't ready; never a failure) /
NOT TESTED. For a FAIL: screenshot + the minute it happened. Record in chat as "S1.4 FAIL 15:32"; Claude files it.

## Who does what

| | Claude, automatically | You, alone | You + another person |
|---|---|---|---|
| Already done per build | 9,500+ app tests, 1,858 database journeys under real sign-in roles, compatibility of the app with each database step, 400+ website checks in a real browser | | |
| Before session 1 | reads that production is healthy | install the build | |
| During | watches logs, prepares test data you approve, confirms what the server stored, resets afterwards | taps and says what you see | second phone or second account |
| Only people can tell | | feel, readability, whether wording is understood | session 8: someone who has never seen Nearby |

Never re-test by hand what is in the first column. A person is needed for: the real phone's permissions, camera, push, sound,
vibration, motion, text size, and whether anyone understands it.

## Order

| # | Session | Who | Time | Needs | What |
|---|---|---|---|---|---|
| 1 | **Smoke test of the build** | you, iPhone | 25 min | Build 90 installed | 1.1-1.14 below |
| 2 | **Privacy and age checks** | you, iPhone | 15 min | Build 90 | 2.1-2.6 below |
| 3 | **Find, Create, Ask** (session A parts 1-5) | you, iPhone | 60 min | test gatherings near you (a data plan you approve by code) | search, chips, Create, request form, map, Not interested, quick picks; run order F1-F4 |
| 4 | **A real plan, start to finish** + the display pass | you, iPhone | 45 min over 2 h | one test gathering 35 min ahead | check-in window, directions, Completed, How was it, memories, monthly count; then the four display settings over the same screens |
| 5 | **Two people** | you + a second phone | 90 min | second account with its own phone; friends with yours | joins, leaving, waitlist, invites, shared card, friend nearby, quiet notifications, location privacy, Friends and Dating lists |
| 6 | **Offer to booking** | you + the business side (website on a computer) | 90 min | Anthropic credit, staging app or a production window you approve, seeded business | request -> reply -> accept -> visit; offers, sound cues, video screening, perks |
| 7 | **Business website** | you, computer | 45 min | staging website; for offers: credit | `PRELAUNCH_BROWSER...` section 2, `BUSINESS_WEBSITE_RELEASE...` section 5, `FIRST_DEVICE...` B1-B10, plus the website steps of items 13, 49, 146 (11), 148 (6) |
| 8 | **Someone new** (session B, tasks 1-7) | a person who has never seen Nearby | 30 min | same test data as 3 | plain-word tasks; you only watch |
| 9 | **After the database stages** | Claude, then you 20 min | per stage | stages A-H deployed | real-API checks, existing-session suspension, limits; on the phone: `BUILD89` N-1..N-11, `BUILD88` 3d, 4d-4h, 6, 7a-7m |
| 10 | **Real text messages and recovery** | you + a second number | 30 min | phone-only sign-up switched on | new sign-up by SMS, number change refused/allowed, recovery rehearsal |
| 11 | **Native readers** | one reader per language | their time | export | `native-review-diff.js` list + the checks marked "native reviewer" |

Sessions 1 and 2 need nothing but the build. 3, 4, 5 and 8 need test data. 6 needs credit. 9 and 10 need deployments.
Fix loop: a FAIL in 1 or 2 stops the sequence (new build); a FAIL later is fixed in one batch, then only that session is repeated.

## Session 1, smoke test (do these in order)

1. TestFlight shows build 90; update; open. No crash, the loading mark is sharp.
2. You are still signed in. Open every tab once: Home, Discover, Create, Activity, Profile. (`BUILD88` P3)
3. Discover with nothing nearby: an honest empty state, no error. Switch List | Map and back. (C1 of the tracker: the Discover crash)
4. Edit Profile: change the bio, tap Back: "Discard changes?" appears; Cancel keeps you there; Discard leaves. Swipe back does the
   same. Then Back on Settings, Friends, a gathering, a chat, several times in a row. (`BUILD88` 1a-1e)
5. Set as Main Photo. (`IPHONE_CHECKS` A)
6. Dating > Browse. (`IPHONE_CHECKS` B)
7. Settings > Manage Subscription, then Upgrade: the price shows its period, Terms and Privacy open, Restore answers. Don't buy.
   (`IPHONE_CHECKS` C + new subscription screen)
8. No "Connect Spotify" or Music Mode anywhere (Settings, Edit Profile, a chat, a profile).
9. Profile > Your Progress opens in place. (run order "Your Progress" 1-4)
10. Settings > Safety > Emergency contacts opens in place; List Your Business opens one screen. (run order "Screen-reduction" 1, 4-6)
11. Create a gathering for tomorrow on your own, edit its title, cancel it. (host workflow, first half)
12. Turn on Airplane Mode, pull to refresh Home, Discover, Activity: "Couldn't load … Try again", never "nothing here".
13. Nothing old is left: no weekly recap, no host reputation line, no referral code. (`BUILD88` 5a-5d)
14. Dark mode on for one minute: every tab readable.

## Session 2, privacy and age (Build 90 only)

1. Find a photo on your phone taken with location on (Photos > info shows a map). Send it in a chat to your second account, or set
   it as a profile photo. Tell Claude "sent": Claude checks the stored file carries no place. Same with a short video: it arrives
   upright and plays.
2. Take one photo and one video with the app's own camera; same check.
3. iOS 26 or newer, NEW account only (do this in session 10, not on your own account): after the birthdate, Apple's "share your age
   range" sheet appears once. Share = sign-up goes on. Decline = sign-up goes on with the typed birthdate.
4. Type a birthdate under 18: sign-up stops with a clear message. (same new account)
5. Sign out, sign in with the second account on the same phone: nothing of the first account shows (names, chats, search words).
6. iPhone Settings > Nearby: the permission texts name what they are for; Bluetooth is not listed.

## Sessions 3 to 6

Run the checks listed in the table below for that session. Also part of them, from the multi-part lists:
- Session 3: run order "Session A" 1-5, quick-pick check, lens, map-consistency, card-scan and Next-step watches;
  `FIRST_DEVICE` C2, C9-C12, C14-C16, C18, C21, C23-C25; `BUILD88` 2a-2c, 4c; device findings (`BUILD87_DEVICE_FINDINGS`).
- Session 4: `FIRST_DEVICE` C4, C13; run order Upcoming/Past watch, gathering stage watch, host workflow.
- Session 5: `FIRST_DEVICE` C17, C20, C22, C26; run order Leave, invite, Interested-sharing, quiet-when-shown watches; `PRELAUNCH`
  D-1..D-8; `BUILD88` 3a-3c; report findability in a chat.
- Session 6: `FIRST_DEVICE` C3, C5, C6, C19; run order request-deadline, offer-expiry, ask-again, booked-card, button watches;
  `BUILD88` 4a, 4b; real push: two replies, a deleted app, one forced failure (after PUSH-1 is on staging).
- Sponsored placements (`FIRST_DEVICE` F) stay off at launch: not tested.

**Display pass (end of session 4):** set once, walk Home, Discover list + map, a gathering, Create steps 1-5, the request screen, a chat,
Profile, Settings: (a) dark mode; (b) largest text; (c) VoiceOver; (d) Reduce Motion. Offer screens get the same four in session 6.

## Where every check went

Numbers are the check numbers inside each file. 45 feature checklists, 701 checks.

| Session | Checklist | Checks | Where each runs |
|---|---|---|---|
| 3 | `ITEM_120_MAP_AREA_ACTIVITY_DEVICE_CHECKLIST_2026-10-16` | 14 | session 3: 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 10b; VoiceOver pass: 11, 11b; native reviewer: 12 |
| 3 | `ITEM_153_NOT_INTERESTED_DEVICE_CHECKLIST_2026-10-17` | 21 | session 3: 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18; VoiceOver pass: 19; Reduce Motion pass: 20; native reviewer: 21 |
| 3 | `ITEM_36_WEATHER_LAYER_DEVICE_CHECKLIST_2026-10-11` | 10 | session 3: 1, 2, 3, 4, 5, 6, 8, 9; look pass: 10; Reduce Motion pass: 7 |
| 3 | `ITEM_37_STRONG_MATCH_DEVICE_CHECKLIST_2026-10-11` | 10 | session 3: 1, 2, 3, 4, 5, 6; look pass: 8; VoiceOver pass: 9; Reduce Motion pass: 7; native reviewer: 10 |
| 3 | `ITEM_43_GATHERING_FORMATION_DEVICE_CHECKLIST_2026-10-11` | 8 | session 3: 1, 2, 3, 4, 5; look pass: 8; VoiceOver pass: 7; Reduce Motion pass: 6 |
| 3 | `ITEM_44_PIN_TO_SHEET_DEVICE_CHECKLIST_2026-10-11` | 12 | session 3: 1, 2, 3, 4, 5, 6, 7, 8, 10, 12; look pass: 11; Reduce Motion pass: 9 |
| 3 | `ITEM_45_ASK_UNDERSTOOD_DEVICE_CHECKLIST_2026-10-11` | 13 | session 3: 1, 2, 3, 4, 5, 6, 7, 8, 9; look pass: 11; VoiceOver pass: 12; Reduce Motion pass: 10; native reviewer: 13 |
| 3 | `ITEM_46_REFINE_NEXT_STEP_DEVICE_CHECKLIST_2026-10-11` | 12 | session 3: 1, 2, 3, 4, 5, 6, 7, 9, 11; look pass: 8; VoiceOver pass: 12; Reduce Motion pass: 10 |
| 3 | `ITEM_54_NOTICED_ACTIVITY_DEVICE_CHECKLIST_2026-10-12` | 11 | session 3: 1, 2, 3, 4, 5, 6, 7, 8, 10; look pass: 9; native reviewer: 11 |
| 3 | `ITEM_55_NEARBY_PULSE_DEVICE_CHECKLIST_2026-10-12` | 9 | session 3: 1, 2, 3, 4, 5, 7, 9; look pass: 8; Reduce Motion pass: 6 |
| 3 | `ITEM_82_CREATE_FROM_ASK_DEVICE_CHECKLIST_2026-10-12` | 13 | session 3: 1, 2, 3, 4, 5, 6, 6a, 6b, 7, 8, 10; look pass: 11; Reduce Motion pass: 9 |
| 3 | `ITEM_84_REQUEST_FROM_ASK_DEVICE_CHECKLIST_2026-10-12` | 15 | session 3: 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 13, 14, 15; look pass: 11 |
| 3 | `ITEM_86_SEARCH_TO_PEOPLE_DEVICE_CHECKLIST_2026-10-12` | 15 | session 3: 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 14, 15; look pass: 12 |
| 3 | `UNDERSTOOD_CHIP_REMOVAL_DEVICE_CHECKLIST_2026-10-15` | 18 | session 3: 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 14, 15, 16, 17, 18; VoiceOver pass: 13 |
| 4 | `GATHERING_CHECK_IN_WINDOW_DEVICE_CHECKLIST_2026-10-17` | 14 | session 4: 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 14; look pass: 12 |
| 4 | `ITEM_122_GATHERING_MEMORY_DEVICE_CHECKLIST_2026-10-16` | 14 | session 4: 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13; VoiceOver pass: 14 |
| 4 | `ITEM_123_MEMORY_COUNT_ON_PAST_CARD_DEVICE_CHECKLIST_2026-10-16` | 10 | session 4: 1, 2, 3, 4, 5, 6, 7, 10; look pass: 8; VoiceOver pass: 9 |
| 4 | `ITEM_145_GATHERING_DIRECTIONS_DEVICE_CHECKLIST_2026-10-17` | 11 | session 4: 1, 2, 3, 4, 5, 6, 7, 8, 10; look pass: 11; VoiceOver pass: 9 |
| 4 | `ITEM_34_PLAN_COMPLETE_DEVICE_CHECKLIST_2026-10-11` | 12 | session 4: 1, 2, 3, 4, 6, 7, 8, 9, 10, 11, 12; Reduce Motion pass: 5 |
| 4 | `ITEM_53_PLANS_THIS_MONTH_DEVICE_CHECKLIST_2026-10-12` | 13 | session 4: 1, 2, 3, 4, 5, 7, 9, 10, 11, 13; look pass: 8; Reduce Motion pass: 6; native reviewer: 12 |
| 5 | `IDEA_156_FRIENDS_LIST_FIRST_DEVICE_CHECKLIST_2026-10-17` | 29 | session 5: 1, 2, 3, 4, 5, 7, 8, 9, 10, 11, 12, 13, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27; look pass: 15, 29; VoiceOver pass: 6, 14, 28 |
| 5 | `ITEM_121_DATING_CONSENT_DEVICE_CHECKLIST_2026-10-16` | 7 | session 5: 1, 2, 3, 4, 5, 6, 7 |
| 5 | `ITEM_143_WAITLIST_PROMOTION_DEVICE_CHECKLIST_2026-10-17` | 14 | session 5: 1, 2, 3, 4, 5, 6, 7, 9, 10, 12, 13, 14; VoiceOver pass: 11; Reduce Motion pass: 8 |
| 5 | `ITEM_146_PRECISE_LOCATION_DEVICE_CHECKLIST_2026-10-17` | 13 | session 5: 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12; look pass: 13 |
| 5 | `ITEM_147_NON_PUBLIC_GATHERING_ROWS_DEVICE_CHECKLIST_2026-10-17` | 12 | session 5: 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12 |
| 5 | `ITEM_148_STORY_SIGHTING_LOCATION_DEVICE_CHECKLIST_2026-10-17` | 10 | session 5: 1, 2, 3, 4, 5, 6, 7, 8, 9, 10 |
| 5 | `ITEM_28_FRIEND_JOINS_DEVICE_CHECKLIST_2026-10-12` | 17 | session 5: 1, 2, 3, 4, 5, 6, 7, 8, 9, 11, 12, 14, 15, 16, 17; look pass: 13; Reduce Motion pass: 10 |
| 5 | `ITEM_39_FRIEND_NEARBY_DEVICE_CHECKLIST_2026-10-11` | 15 | session 5: 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12; look pass: 13; VoiceOver pass: 14; native reviewer: 15 |
| 5 | `ITEM_40_FRIEND_ACTIVITY_COLLISION_DEVICE_CHECKLIST_2026-10-11` | 15 | session 5: 1, 2, 3, 4, 5, 6, 7, 8, 9, 12, 15; look pass: 11; VoiceOver pass: 13; Reduce Motion pass: 10; native reviewer: 14 |
| 5 | `ITEM_41_FRIENDS_PLANNING_DEVICE_CHECKLIST_2026-10-11` | 12 | session 5: 1, 2, 3, 4, 5, 6, 7, 12; look pass: 8, 11; VoiceOver pass: 10; Reduce Motion pass: 9 |
| 5 | `ITEM_93_INTENT_VISIBILITY_DEVICE_CHECKLIST_2026-10-15` | 8 | session 5: 1, 2, 3, 4, 5, 6; look pass: 7; native reviewer: 8 |
| 6 | `IDEA_169_SOUND_CUES_DEVICE_CHECKLIST_2026-10-18` | 17 | session 6: 1, 2, 4, 5, 6, 7, 8, 9, 11, 12, 13, 14, 15, 16, 17; VoiceOver pass: 3; Reduce Motion pass: 10 |
| 6 | `ITEM_13_OFFER_PROGRESS_DEVICE_CHECKLIST_2026-10-16` | 8 | session 6: 1, 2, 3, 4, 5, 7; look pass: 8; Reduce Motion pass: 6 |
| 6 | `ITEM_160_PLANS_REPLY_COUNT_DEVICE_CHECKLIST_2026-10-18` | 11 | session 6: 1, 2, 3, 4, 5, 6, 7, 8, 9, 10; native reviewer: 11 |
| 6 | `ITEM_32_DEVICE_CHECKLIST_2026-10-11` | 21 | session 6: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7; Reduce Motion pass: 3.8 |
| 6 | `ITEM_47_OFFER_COUNTDOWN_DEVICE_CHECKLIST_2026-10-11` | 12 | session 6: 1, 2, 3, 4, 5, 6, 10, 11, 12; look pass: 7; VoiceOver pass: 9; Reduce Motion pass: 8 |
| 6 | `ITEM_48_SIGNAL_RECEIVED_DEVICE_CHECKLIST_2026-10-11` | 12 | session 6: 1, 2, 3, 4, 5, 6, 7, 8, 11, 12; look pass: 10; Reduce Motion pass: 9 |
| 6 | `ITEM_49_LIVE_CUSTOMER_PREVIEW_DEVICE_CHECKLIST_2026-10-12` | 14 | session 6: 1, 2, 3, 4, 5, 6, 7, 8, 11, 12, 13, 14; look pass: 9; VoiceOver pass: 10 |
| 6 | `ITEM_51_FIRST_OFFER_CONFIRMATION_DEVICE_CHECKLIST_2026-10-12` | 9 | session 6: 1, 2, 3, 4, 5, 6, 7, 8; native reviewer: 9 |
| 6 | `ITEM_52_FIRST_REDEMPTION_DEVICE_CHECKLIST_2026-10-12` | 9 | session 6: 1, 2, 3, 4, 6, 8; look pass: 7; Reduce Motion pass: 5; native reviewer: 9 |
| 6 | `ITEM_62_REPLY_PUSH_REPLACE_DEVICE_CHECKLIST_2026-10-12` | 10 | session 6: 1, 2, 3, 4, 5, 6, 7, 8, 9, 10 |
| 6 | `OFFER_EXPERIENCE_DEVICE_CHECKLIST_2026-10-10` | 83 | session 6: 1.1, 1.2, 1.3, 1.5, 1.6, 1.7, 1.8, 1.9, 1.10, 2.1, 2.2, 2.3, 2.4, 3.1, 3.2, 3.3, 3.4, 3.5, 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.7, 4.8, 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.7, 5.8, 5.9, 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 7.1, 7.2, 7.3, 8.1, 8.2, 8.3, 9.1, 9.2, 9.3, 9.4, 9.5, 9.6, 9.7, 10.1, 10.2, 10.3, 10.4, 10.5, 10.6, 10.7, 10.8, 11.1, 11.2, 11.3, 11.4, 11.6, 11.7, 12.1, 12.2, 12.3, 12.4, 13.1, 13.2, 13.3, 14.1, 14.2, 14.3, 14.4, 14.5; look pass: 11.5; VoiceOver pass: 4.9; Reduce Motion pass: 1.4 |
| 6 | `OFFER_SCREEN_WIDE_MOTION_DEVICE_CHECKLIST_2026-10-12` | 10 | session 6: 1, 2, 3, 4, 5, 6, 7, 8, 9; Reduce Motion pass: 10 |
| 6 | `PERK_REDEMPTION_DEVICE_CHECKLIST_2026-10-12` | 13 | session 6: 1, 2, 3, 4, 5, 6, 7, 8, 11, 12, 13; look pass: 9; VoiceOver pass: 10 |
| 6 | `VIDEO_SCREENING_DEVICE_TEST_CHECKLIST` | 65 | session 6: 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7, 2.8, 2.9, 2.10, 3.1, 3.2, 3.3, 3.4, 3.5, A.1, A.2, A.3, A.4, A.5, A.6, A.7, B.1, B.2, B.3, B.4, B.5, C.1, C.2, C.3, C.4, D.1, D.2, D.3, D.4, D.5, D.6, 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.7, 5.8, 5.9, 5.10, 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 6.7, 6.8, 6.9, 7.2, 7.3, 7.4, 7.5, 7.6, 7.7, 7.8, 7.9; look pass: 7.1 |

Multi-part lists, mapped above by section instead of by number: `FIRST_PHONE_SESSION_RUN_ORDER`, `FIRST_DEVICE_SESSION_CHECKLIST`,
`BUILD88_DEVICE_CHECKLIST`, `BUILD89_CONSOLIDATED_CHECKLIST`, `PRELAUNCH_BROWSER_DEVICE_CHECKLIST`, `BUSINESS_WEBSITE_RELEASE_CHECKLIST`,
`IPHONE_CHECKS`, `BUILD87_DEVICE_FINDINGS`. `FIRST_DEVICE` C1, C7, C8 run in session 1 (cold start, Settings, share card and
calendar). Video screening sections 1, 9 and 10 are setup and pass rules, section 8 is evidence to keep: not checks.
Not phone checklists, so not in the table: `BUSINESS_EMAIL_RESEND_STAGING_CHECKLIST` (its open steps E11, E13-E16 run with session 6,
E23 after the domain move), `OFFER_SCREENING_ACTIVATION_CHECKLIST`, `STAGING_SETUP_CHECKLIST` and `PRELAUNCH_MASTER_CHECKLIST` (setup and
deployment steps; they live in the deployment sequence and the tracker).
Android: every session repeats on a real Android phone once an Android build exists; nothing has run there.
