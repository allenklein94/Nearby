# Pre-launch fixes: status + consolidated browser and physical-device checklist (2026-11-28)

Branch `post-tier1/prelaunch-privacy` (W1-W5, W4a, W4b, B3 0436, B1 0437, 0438-0440). 0435 lives on
`fix/device-findings-nov27`; B2 on `post-tier1/business-web-only`. Integration check only:
`integ/prelaunch-x-device-findings` (never merge). Nothing here is merged, deployed or published.

Result codes per row: PASS / FAIL / USABILITY / SETUP-BLOCKED (setup missing: never a failure, stays unverified) /
NOT TESTED. A result from an older build or an unpublished website is SETUP-BLOCKED, never FAIL.

## 1. Status (no item is closed until integration, regression and deployment verification are done)

| ID | What | Built | Local verification | Still open |
|---|---|---|---|---|
| W5 | Website sign-out | yes | headless (mock backend) | real browser (B-1) |
| W4b | Dashboard save keeps scroll + no full reload | yes | Jest + headless | real browser (B-4) |
| W4a | 10 business sheets scroll, Title reachable | yes | Jest + headless | real browser short window (B-3) |
| W4 | Desktop layout | yes (header, page colour, tabs, sized controls, sheet width, text contrast, card grid, page field cap) | Jest guard + headless 1440/390 (147/147, 2026-11-29) | real browser (B-2, B-2g) |
| W1-W3 | Sign-in screen (N mark, width, "We sent a code to {phone}") | yes | headless | real browser (B-5); native review of W3 (10 languages) |
| B2 | Bookings first + "No bookings yet" | yes, other branch | earlier headless | integrate + publish (own approval) |
| B3 / 0436 | One Publish = one gathering | yes | journeys, rollback 0 diff | phone (D-6) |
| B1 / 0437 | Personal vs business separation | yes | journeys, rollback 0 diff | browser + phone (B-6, D-7); remediation of existing links = owner |
| 0438 | Contact matching + people lists respect blocks / hidden / suspended | yes | journey 6/6, real PostgREST, rollback | real API on prod after deploy; exposure window decision (see audit doc) |
| 0439 | Sexual orientation private by default | yes | journey, real PostgREST 25/25 (shared) | phone (D-3), native review (10 languages) |
| 0440 | Birthday sharing opt-in | yes | journey, real PostgREST | phone (D-4), native review |
| 0435 | Gathering cuisine | yes, other branch | integration replay + journeys | phone (device-findings checklist) |

## 2. Browser checklist (business website, real browser, real backend = staging; never production test data)

Run in Chrome + Safari at 1440x900 and 390x844 (responsive mode), light + dark where noted.

| # | Check | Expected |
|---|---|---|
| B-1 | Sign Out in the dashboard header and Admin review header; click twice fast | one sign-out; Login shows; Back does not reopen the dashboard; drafts + pending email link gone |
| B-2a | Desktop dashboard header | title + Sign Out inside the same centred column as the content; bar 56 px; no grey bands left/right |
| B-2b | Section tabs at 1440 | icon beside label, labels readable (14 px), tabs left-aligned; at 390 the phone tabs (equal width, stacked) |
| B-2c | Business name + address notice | sized to their text, not stretched across the page |
| B-2d | Tell Nearby "Let Nearby understand" button | not full page width at 1440; full width at 390 |
| B-2e | Secondary text (grey helper lines) | readable; light + dark |
| B-2f | Every website screen (Conversation, AI Assistant, Host a Gathering, Edit, Set Location, Gathering, chats, Community, Profile, Admin) | header aligned, Back works, screen's own header button (Conversation, CommunityChat, ViewProfile) still there |
| B-2g | Availability / More ways to offer > Packages / Rewards & Offers with 3+ items, window 1440 then 900 | two cards per row at >= 960 px, one per row below; Opportunities + Bookings always one per row; page text fields (customer notes, spend, Square code) no wider than 560 px |
| B-3 | Window 1280x600: open each of the 10 sheets (Post Availability first) | every field reachable by scrolling; Title can be filled; keyboard/tab order reaches Post |
| B-4 | Profile tab, scroll down, change a setting | page does not jump to top or reload; "Saved" shows once; a failed save keeps the typed value |
| B-5 | Sign-in at 1440 + 390 | N mark gradient visible; column centred, max 420; code screen says "We sent a code to {phone}" |
| B-6 | Coastal Coffee account: a consumer-app gathering vs Business Mode > Host a Gathering | only the Business Mode one appears in Bookings / Most Engaged |
| B-7 | B2 (after integration) | Bookings first; "No bookings yet" when empty |

## 3. Physical-device checklist (iPhone; Android where noted; the build that carries these changes, never build 87)

| # | Check | Expected |
|---|---|---|
| D-1 | Contacts: account A blocks B (Profile > Block); B taps Find friends from contacts with A's number saved | A never appears; unblock -> A appears |
| D-2 | Mutual friends on a profile after a block | the person who blocked you is not listed |
| D-3 | Profile > Sexual orientation switch | off by default; another account does not see orientation; on -> it shows (survives reload); Dating results unchanged |
| D-4 | Profile > Share my birthday switch | off by default: friend's Home has no birthday row; on -> row shows "in N days", never a year |
| D-5 | Screen reader on both switches | label + state read out |
| D-6 | Create a gathering on a slow connection / airplane mode toggled during Publish; triple-tap Publish | exactly one gathering; retry opens it |
| D-7 | Coastal Coffee account in the consumer app creates a gathering | not linked to the business (B1) |
| D-8 | 0435 cuisine (device-findings checklist) | per that checklist |

## 4. Decisions taken inside W4 (for owner review)

- Card grids (owner, 2026-11-29: finish W4 incl. card grids): ADDED for the three lists of independent, same-kind cards
  (Availability postings, Occasion Packages, Rewards & Offers), two across from a 960 px window (`webCardGridStyles`).
  Kept one per row: Opportunities + Bookings (cards carry their own actions and are scrolled to by request id from a push or
  email link), the profile groups (one expands at a time; a grid would reflow its neighbours). Home's "Today" tiles were
  already two across.
- Oversized inputs: the 9 text fields placed directly on a page are capped at 560 px (`webFieldStyle`); fields inside sheets
  were already inside the 640 px sheet.
- Sheet buttons stay full width inside their 640 px sheet (a form's own width, not the page's).
- Secondary text: darker on the website only (4.9:1 light, 5.5:1 dark); the phone app's palette is unchanged.
