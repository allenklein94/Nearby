# Legal review package, Round 6 (2026-12-12): one list for counsel

Nothing here is legal advice and nothing is published. Production is at migration 0349; every behaviour below is described
as BUILT (staged) or LIVE, never assumed live. Evidence = the files named. Earlier packs this one sits on top of:
`privacy-review/PRIVACY_CONSOLIDATED_REVIEW_2026-11-30.md` (published text vs end state, every PRIVACY_REQUIRED sentence),
`PRIVACY_LEGAL_REVIEW_2026-11-27.md`, `PRIVACY_SAFETY_ROUND5_2026-12-06.md`, `ROUND6_PRIVACY_AUDITS_2026-12-12.md`.

| # | Question for counsel | What Nearby does (status) | Evidence |
|---|---|---|---|
| L1 | Special-category / sensitive data (ethnicity, religion, sexual orientation, substance use, family plans): is opt-in display + matching use enough consent, and what consent wording is needed? Is the Dating "fits my ethnicity preference" yes/no a disclosure? | Ethnicity private by default (existing accounts too), shown only when turned on; dating answers only in Dating, per answer; orientation private by default; matching uses them server-side only (BUILT 0439/0459) | Round 6 audit §1; `SENSITIVE_PROFILE_FIELDS_AUDIT_2026-12-06.md` |
| L2 | Right of access: is excluding these 78 record types acceptable (each listed with its reason)? Must messages RECEIVED in a 1:1 chat be exported? Is a 7-day download link acceptable? | Export = 106 record types + own files (7-day links), ID images listed without a link (BUILT 0457/0461) | Round 6 audit §3, §3a |
| L3 | Erasure: may Nearby keep (a) a deleted account's id + time for 13 months only to keep it deleted after a backup restore, (b) safety evidence and reports for 12 months after resolution, (c) business payment records? | (a) BUILT 0462; (b) BUILT 0374/0402/0406; (c) Stripe test mode only | Round 6 audit §5, §7 |
| L4 | Retention periods: internal events 180 d, notification records 90 d, undelivered pushes 7 d, run log 400 d, raw typed asks 180 d, crossings 48 h, presence 1 h. Any legal minimums or maximums? | BUILT 0458/0460 (owner approved as engineering defaults) | Round 6 audit §2 |
| L5 | Processors and transfers: DPAs and US transfers for Supabase, AWS, Anthropic (inputs kept up to 30 days), Expo, Twilio, Brevo, Resend, RevenueCat, PostHog, Sentry, Google, Stripe, Cloudflare, GIPHY, Spotify, GitHub Pages. Does deletion need calls to any provider besides RevenueCat (now built)? | Provider table | Round 6 audit §5 |
| L6 | ID verification: periods (7 d after approval, 30 d after rejection, 60 d unreviewed), the content-free deletion log (proposed 24 months), whether the submission record outlives account deletion | BUILT 0400 (uploads OFF; 0 submissions in production) | Round 6 audit §6 |
| L7 | Facial analysis: profile and memory photos are checked with AWS Rekognition DetectFaces (age range, to hide photos that may show a minor; no face template stored, no identification). Do biometric laws (e.g. Illinois BIPA, Texas CUBI, Washington) apply, and is notice/consent needed? | LIVE on production since before 0349 (moderate-photo) | `supabase/functions/moderate-photo/index.ts` |
| L8 | Backups: 35-day retention proposal, owner-held encrypted copies, restore procedure | Proposed; restore re-deletion BUILT 0462 | Round 6 audit §7 |
| L9 | Permission texts and App Store privacy details: consistent? Contacts label when numbers are matched but not stored? | 11 languages BUILT (10 awaiting native review) | Round 6 audit §4 |
| L10 | Policy changes: 9 inconsistencies to correct with their migrations; publication order; is a change notice needed (today all accounts are the owner's)? | Draft only | Round 6 audit §8 |
| L11 | Dating discoverability (D3): should only people in Dating be able to see Dating profiles and dating fields? | Explained, not built (owner decision) | Round 6 audit §9 |
| L12 | Message previews off by default; disappearing chats always generic: adequate for intimate content? | BUILT 0456 (staging verified) | Round 5/6 records |
