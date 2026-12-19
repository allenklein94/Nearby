# App Store submission pack (2026-12-19). DRAFT, nothing submitted or entered

For your review. Based on Build 90's code and the data inventory, not on plans. Re-check section 5 and the age rating on the
final build (AR6). "Submit for Review" is only ever pressed by you.

## 1. Must be true before you press Submit

| # | Blocker | Why Apple would refuse |
|---|---|---|
| S1 | Support address working, and in the app (`constants/support.js` is still empty) | 1.2 (user content) asks for published contact information; the listing needs a support address too |
| S2 | `https://thisisnearby.com` working (domain move) or the github.io addresses used in the listing | Support and privacy addresses must open |
| S3 | Privacy Policy rewrite published | The published one says things that are no longer true (email sign-up, blocking, contact) |
| S4 | **Terms corrected** (section 7): NEW finding 12-19 | Terms say an email address is required and lack a plain "no tolerance" sentence for abusive content, which 1.2 reviewers look for |
| S5 | Reviewer can sign in and sees real content (section 6) | 2.1: sign-up is closed and the area around the reviewer is empty |
| S6 | Public-text screening live (0372, 0373) with Anthropic credit | 1.2: a method for filtering objectionable material |
| S7 | Subscription products "Ready to Submit" in App Store Connect, attached to this version | 3.1.1/3.1.2: the subscription screen otherwise shows "Premium isn't available right now" |
| S8 | Anything switched off is not mentioned: Spotify, card payments, paid placements, Google places | 2.3.1: no hidden or non-working features |

## 2. Listing text (English; character counts checked against Apple's limits by a script, see the end)

**Name (30):** `Nearby: Plans & People`
**Subtitle (30):** `Find something to do tonight`
**Category:** Social Networking (primary), Lifestyle (secondary). Not Dating-only: Dating is one opt-in part.
**Promotional text (170):**
`Say what you feel like doing. Nearby finds gatherings, people and local businesses around you, and helps you turn it into a plan.`

**Keywords (100, comma separated, no spaces):**
`events,meetup,friends,local,tonight,activities,gatherings,dating,coffee,dinner,hiking,hangout,group`

**Description (4000):**

```
What do you want to do nearby?

Type it the way you'd say it: "coffee tonight", "pickleball Saturday", "dinner for four". Nearby shows what's happening around you and helps you make it happen.

FIND SOMETHING TO DO
Browse gatherings near you today, tonight or this weekend, on a list or a map. See how far they are and how many people are going.

START YOUR OWN
Pick what, when and where, choose who can join, and publish. You decide whether people join directly or ask first.

ASK LOCAL BUSINESSES
Tell nearby businesses what you're looking for. They reply with an offer, you choose the one you like, and it goes into your plan. They don't see your name until you accept.

MEET PEOPLE, YOUR WAY
Looking for friends, dates, or both? You choose. You only appear in Dating if you turn it on.

MADE WITH PRIVACY IN MIND
- Your exact location isn't shown on your profile or to people browsing.
- A gathering's exact meeting point is shown only to the host and the people approved to attend.
- "Interested" is private.
- Block or report anyone, any time. Blocking works in both directions.
- Delete your account in the app.

NEARBY PREMIUM (OPTIONAL)
See everyone who's noticed you, send unlimited Notices and get a wider Crossed Paths radius. Premium is a subscription that renews automatically unless you cancel at least 24 hours before the end of the period. Payment is charged to your Apple account. Manage or cancel it in your Apple account settings.

Nearby is for adults aged 18 and over.

Terms: https://thisisnearby.com/terms.html
Privacy: https://thisisnearby.com/privacy.html
```

Left out on purpose: "AI-suggested icebreaker" (listed on the subscription screen, but it can't answer while there is no AI credit: S6/E1
first, or the line has to come off the screen before review); any number of users or businesses; "safe" or "verified people".

**What's New (first version):** not shown for a first release.
**Copyright:** `2026 Allen Klein`
**Support address:** `https://thisisnearby.com/` · **Privacy address:** `https://thisisnearby.com/privacy.html`
Until the domain move: `https://allenklein94.github.io/Nearby/` and `.../privacy.html`.
**Other languages:** the app has 11, the listing can start in English only. Machine-translated listing text needs a native reader first.

## 3. Screenshots

Apple accepts one iPhone set: 6.9-inch at 1260x2736, 1290x2796 or 1320x2868 (portrait), 1 to 10 pictures; smaller phones reuse it. No
iPad set (the app is iPhone only). Your iPhone gives a usable size only if it is a Plus, Pro Max or Air; otherwise the 6.5-inch set is
accepted instead. Take them on Build 90 or later, English, light mode, full battery, test data that looks real and names nobody real.

| # | Screen | Caption |
|---|---|---|
| 1 | Home with the question and three picks | What do you want to do nearby? |
| 2 | Discover, Tonight, list with 4-5 gatherings | See what's on tonight |
| 3 | Discover map | Find it around you |
| 4 | A gathering's page with Join | Join in one tap |
| 5 | Create, "When & where" | Or start your own |
| 6 | A business's reply with "I'll take this one" | Local businesses answer you |
| 7 | Your Plan, booked | One place for the whole plan |
| 8 | Settings > privacy switches | You decide what others see |

Needs first: session 3's test data; picture 6 also needs Anthropic credit. Real people's photos only with their written permission.
Not shown: Dating profiles of invented people as if they were users (2.3.3 and misleading).

## 4. Age rating (entered 2026-11-28: 18+). Changes Build 90 + 0477 make

| Question | Saved answer | With Build 90 and 0477 live |
|---|---|---|
| Age Assurance | No | **Yes** becomes the accurate answer once BOTH are live (Apple's age range asked at sign-up, server refuses under 18) and only if you build with command A. With command B: stays No |
| Social Media, Messaging, Shared Location, Dating | Yes | unchanged |
| Advertising | No | unchanged while paid placements are off |

## 5. App Privacy questionnaire (App Store Connect > App Privacy)

"Do you or your partners collect data?" **Yes.** Tracking: **No** for every type (no advertising SDK, no advertising id, no data
broker, nothing joined with other companies' data for ads). Therefore no tracking permission question.

"Linked" = connected to the account. App Functionality = AF, Analytics = AN, Personalization = PP.

| Apple's type | Collected | Linked | Purposes | What it is here |
|---|---|---|---|---|
| Name | yes | yes | AF | display name |
| Email address | yes | yes | AF | older accounts, business contact |
| Phone number | yes | yes | AF | sign-in |
| Other contact info | no | | | |
| Physical address | yes | yes | AF | business address only |
| Precise location | yes | yes | AF | meeting point, request, live share, distances |
| Coarse location | yes | yes | AF, PP | Crossed Paths, friend nearby, search area, weather |
| Sensitive info | yes | yes | AF, PP | orientation, ethnicity, gender identity, religion/values if entered |
| Contacts | yes | yes | AF | numbers sent once to find friends, not stored. Apple's exception covers data used only to answer a request and not kept; declared anyway, the careful answer |
| Photos or videos | yes | yes | AF | profile, chat, stories, memories, ID photos (off at launch) |
| Audio data | yes | yes | AF | voice messages, voice intro |
| Emails or text messages | yes | yes | AF | in-app messages |
| Customer support | yes | yes | AF | reports, recovery requests |
| Other user content | yes | yes | AF, PP | gatherings, posts, comments, birthdate, profile answers |
| Search history | yes | yes | AF, PP | typed asks (words kept 180 days) |
| User ID | yes | yes | AF | account id |
| Device ID | yes | yes | AF | push token |
| Purchase history | yes | yes | AF | subscription status (RevenueCat) |
| Product interaction | yes | **yes for the app's own activity signals**; PostHog's are pseudonymous | AF, AN, PP | declare linked: one answer covers both |
| Crash data, performance data | yes | no* | AF | Sentry. *no account id is set; IP handling is a Sentry project setting you should check (data scrubbing: "Prevent storing of IP addresses") |
| Other diagnostic data | yes | no | AF | app version, build |
| Health, fitness, financial, credit, browsing history, gameplay, advertising data, hands, head, environment | no | | | card payments off; a business's Stripe details would need "Payment info" when switched on |

Check on the same day: **the Privacy Policy must say the same** (it lists every row above except that the questionnaire has Apple's names).

## 6. App Review: sign-in and notes

- The sign-in path exists: phone `555-555-0199`, then the reviewer PIN. It signs into the dedicated review account without a text
  message, also while public sign-up is closed. The PIN is a production secret; type it only into App Store Connect's sign-in field.
- **Check it on Build 90 before submitting** (session 1, after 1.14): sign out, sign in with that number and PIN, sign back in. It has
  not been exercised recently. Never redeploy `review-login` without `REVIEWER_EMAIL` set (B19).
- The reviewer is probably in California: Discover there is empty. Without content the review fails on 2.1. Needs your approval before
  submission: 3 clearly labelled sample gatherings near Cupertino on the review account's own side, removed after approval. Not built.

Notes text (under 4000 characters):

```
Nearby helps adults find something to do near them: gatherings, people and local businesses.

SIGN IN: enter the phone number and then the code given in the sign-in fields. No text message is sent for this number. New public registration is open only by phone code; this account is already set up.

WHERE TO LOOK
1. Home: type "coffee tonight".
2. Discover: list and map of gatherings. Sample gatherings are near Cupertino, CA and are labelled "(sample)".
3. Create: start a gathering (you can cancel it in Edit).
4. Any profile, message, photo or gathering: ... menu > Report or Block.
5. Settings > Delete account: deletes the account in the app.

USER CONTENT (1.2): photos and public text are checked automatically before others see them. Every profile, message and gathering can be reported, users can be blocked, reports are reviewed by us, and offenders are suspended. Contact: support@thisisnearby.com.

LOCATION: "While using" is enough for everything except two optional features. Background location is used only by Crossed Paths (off unless the person picks Dating and allows it) and by a live location share the person starts for a date, which ends after at most 3 hours.

AGE: 18+. Birthdate is required and checked on the server; on iOS 26 and later we also use the Declared Age Range API.

SUBSCRIPTION: Profile > Upgrade. Finding, joining and hosting gatherings works without it. Meals or tickets offered by local businesses are real-world goods and are paid at the business, not in the app.

Not active in this version: identity-document checks.
```
Every sentence must be true on the day. Two are not yet: "checked automatically" for text (0373 not live) and sample gatherings.
The "Declared Age Range" half-sentence comes out if you built with command B.

**Export compliance:** already answered in the build (no non-exempt encryption). **Content rights:** the app shows Google Maps,
GIPHY and OpenStreetMap content, each with its required credit. **Advertising identifier:** not used.

## 7. Terms page: changes needed (S4). Draft for you and counsel, not published

| Today | Problem | Proposed |
|---|---|---|
| "You must provide a valid email address and complete profile setup, including a profile photo" | sign-up is by phone | "You sign up with your mobile phone number and must complete your profile setup." |
| section 4 describes only Crossed Paths; section 7 "users who have been in physical proximity" | the app is mostly gatherings and businesses | "Nearby helps you find and create gatherings, meet people, and get offers from local businesses." plus "Businesses and hosts are responsible for what they offer. We don't organise, supervise or guarantee gatherings or offers." |
| section 5 lists prohibited conduct, without consequence for content | 1.2 wants it plain | "We have no tolerance for objectionable content or abusive users. We remove such content and suspend or end the accounts of people who post it." |
| section 6 "immediately and permanently prevents"; "not notified" | blocking can be undone | "Blocking stops contact in both directions until you undo it. The other person isn't told." |
| section 9 "from the Profile tab" | it is in Settings | "in Settings" |
| section 12 "through the App or by email" | no such notice system exists | counsel: how changes are announced |
| section 15 personal address | | support@thisisnearby.com |
| (absent) | businesses accept no terms at application | counsel: business terms (legal pack) |

## 8. Order on the day
1 final build on TestFlight and tested · 2 S1-S8 true · 3 enter sections 2-6 · 4 attach build and subscriptions · 5 release option
**"Manually release this version"** · 6 you press Submit · 7 public sign-up opens only after approval, as its own step.

Sources: [screenshot sizes](https://developer.apple.com/help/app-store-connect/reference/app-information/screenshot-specifications/),
[privacy details](https://developer.apple.com/app-store/app-privacy-details/),
[data use and tracking](https://developer.apple.com/support/user-privacy-and-data-use/).
