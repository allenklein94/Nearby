# Anthropic credit: affected features + restore steps (2026-11-29)

Evidence the outage is real: production `resweep-business-content`, 2026-11-29 04:00:03 UTC, HTTP 500,
`contentClassifier: SERVICE_FAILURE ... "Your credit balance is too low"` (see `AI_CREDIT_AND_MODERATION_FAILURE_AUDIT_2026-11-29.md`).
Nothing was purchased. Every Anthropic call in Nearby uses one secret, `ANTHROPIC_API_KEY` (Supabase project secret), and
one model, `claude-haiku-4-5-20251001`.

## 1. Every feature that needs Anthropic credit

### Safety (fail closed: nothing unscreened is published while credit is out)

| Edge function | Feature | While credit is out |
|---|---|---|
| `screen-business-content` | Business offers, profile text + logo, availability, perks, updates, packages, experiences, creatives, notes | "We couldn't finish reviewing this" + Try again; nothing published. LIVE today. Automatic retries (0420, staged) stop on credit errors (permanent). |
| `resweep-business-content` (+ cron `submit-business-content-resweeps` 04:00 UTC, `apply-business-content-resweeps`) | Nightly re-check of live business content | Re-check skipped, content stays as it was. Silent today; alerts admins once with 0443 (staged). |
| `screen-user-content` (0373, STAGED, not live) | Public text: profile, gathering, community, Q&A, photo comments; group-chat post-screen | Once live: public text can't be posted ("Couldn't check this right now"); group chat delivers, post-screen retried up to 48 times. |
| `create-sponsored-checkout` | Sponsored placement text check | Sponsored stays inert (allow-list empty), no live impact. |
| `moderate-chat-image` | (no caller) | none |

Not Anthropic, for completeness: profile photos = AWS Rekognition (`moderate-photo`); the in-app text check = AWS Comprehend
(`moderate-text`, fails closed from this branch). Both alert separately with 0443.

### Convenience (unavailable while credit is out; nothing unsafe)

| Edge function | Feature (app) | While credit is out |
|---|---|---|
| `create-assistant` | Typed asks ("coffee tonight") on Home / Discover, Create's understanding | Falls back to the deterministic rules (item 61): works, less smart. The failed call still counts toward the person's daily AI allowance (minor, recorded). |
| `business-onboarding-assistant` | Tell Nearby (business) | Error; the keyword reader still runs (merged result, owner 2026-11-14). |
| `business-ai-assistant` | Business AI assistant | Error ("Thinking…" then failure). |
| `read-offer-creative` | "Read this for me" (offer creative) | Error. |
| `rewrite-offer-plain-language` | "See it in plain language" | Error. |
| `translate-message` | Translate a chat message | "Translation failed". |
| `generate-icebreaker`, `generate-courage-message` | Chat helpers | Error. |
| `generate-introduction` | Compatibility report introduction | Error. |
| `generate-strengths` | Dating strengths | Error. |
| `rehearsal-chat` | Rehearsal Room | Error. |
| `ai-concierge` | (no caller in the app) | none |

## 2. Restore steps (owner; no purchase without the owner)

1. **Find the organization the production key belongs to.** console.anthropic.com -> Settings -> API keys: the key Supabase
   uses is the one whose name / creation date matches what was set as `ANTHROPIC_API_KEY` (Supabase dashboard -> Project
   `enmosvippabmuqslzrox` -> Edge Functions -> Secrets shows only a digest; never paste the key in chat). Owner decision
   2026-11-21 stands: **staging uses a SEPARATE organization** (own email + billing); never add staging traffic to production's org.
2. **Add credit** (Billing -> Buy credits). Expected use at current scale is small (Haiku; screening only runs on business
   submissions, public text once 0373 is live, and the nightly re-check), but set an amount the owner is comfortable losing
   if something misbehaves.
3. **Turn on auto-reload or a low-balance email** (Billing -> auto-reload threshold, or usage notifications) so a balance near
   zero is noticed before it blocks screening.
4. **Set a monthly spend limit** (Settings -> Limits) at a level that stops a runaway loop without blocking normal screening.
5. **Verify, read-only, the next morning** (no test content needed): the 04:00 UTC re-check must log no SERVICE_FAILURE:
   `node scripts/live-verify/supabase-logs.js function --name=resweep-business-content --since=<today>T03:55:00Z` (supported
   Management API logs endpoint; an API error exits non-zero, never as "no lines"; Free plan keeps 1 day of logs). Or, sooner: type an ask on the phone (Home search)
   and confirm the result chips come from the understanding step (item 45) rather than the fallback.
6. **Once 0443 is live**, a credit failure alerts every admin once ("Content screening is unavailable — The provider reports no
   remaining credit…"), one reminder per 24 h while it lasts, and once on recovery. Until 0443 is live, check step 5 daily.

## 3. Launch gate

Anthropic funded + a low-balance alert configured (steps 2-4) before any outside business or user: after 0372 / 0373
deploy, no credit = no business can publish and nobody can post public text.
