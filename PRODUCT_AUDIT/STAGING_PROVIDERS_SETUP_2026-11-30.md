# Staging AWS + Anthropic: setup and live outage/recovery test (gate M5) (2026-11-30)

Nothing here touches production. Staging = `nearby-staging` (ref hxsioiiulubavhogzipo).

## State checked (read-only, 2026-11-30)
- Staging secrets: NO `ANTHROPIC_API_KEY`, NO `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` / `AWS_REGION`, no
  `GOOGLE_WEB_RISK_API_KEY` (`node scripts/staging/provider-secrets.js status`). Production has its own Anthropic + AWS secrets.
- Staging database ledger: through 20270432. 0433-0450 (incl. 0443's provider-health alerts) are NOT on staging.
- This session has no AWS access (no CLI, no credentials) and no Anthropic console access. Creating either credential needs the
  owner's account; nothing below can be done for you there.

## What the providers are used for (from the code)
| Provider | Calls | Functions | Secret names |
|---|---|---|---|
| Anthropic | Messages API (`claude-haiku-4-5-20251001`) | screen-user-content, screen-business-content, moderate-text fallback, the AI features | `ANTHROPIC_API_KEY` |
| AWS Rekognition | `DetectModerationLabels`, `DetectFaces` | moderate-photo | `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_REGION` (default us-east-1) |
| AWS Comprehend | `DetectToxicContent` | moderate-text | same |

## Owner steps (the only ones that need your accounts)
1. **Anthropic (separate organization, owner decision 2026-11-21):** console.anthropic.com -> new organization with a new email
   -> Billing: add a small prepaid credit (e.g. $10) + a monthly spend limit (e.g. $20) + a low-balance email -> API keys:
   create `nearby-staging`. Never add credit to production's organization for this; never reuse production's key.
2. **AWS (staging-only IAM user):** IAM -> Users -> Create `nearby-staging-moderation` (no console access) -> attach an inline
   policy = `scripts/staging/aws-moderation-iam-policy.json` (exactly 3 actions, us-east-1 only; Rekognition/Comprehend have no
   resource-level permissions, so Resource is `*`) -> Security credentials -> Create access key ("Application running outside
   AWS"). Optional: a Budgets alert at $5/month on the account.
3. Put the keys into staging yourself (input hidden, never in chat or a file):
   `! node scripts/staging/provider-secrets.js set anthropic` and `! node scripts/staging/provider-secrets.js set aws`
   The script refuses production's project and refuses a key whose sha256 equals production's stored digest.
4. **One approval** for the staging rollout below (staging only; codes from `deploy.js --target=staging --check`).

## Staging rollout needed for M5 (prepared, needs that one approval)
0433 -> 0450 in number order through `deploy.js --target=staging` (needs `NEARBY_STAGING_ACCESS_TOKEN`), then
`scripts/staging/functions-deploy.sh` from the candidate commit for: moderate-photo, moderate-text, screen-user-content,
screen-business-content, resweep-business-content, publish-business-logo, send-push.

## The live test (Claude runs it once 1-4 are done; each step's expected result)
| # | Step | Expected |
|---|---|---|
| M5-1 | baseline: screen a public text, a memory photo, a business offer | all `approved`; no open outage row |
| M5-2 | Anthropic outage: set staging `ANTHROPIC_API_KEY` to a revoked staging key, post public text + a group-plan chat message + a business note | text/note held "Couldn't check this right now" + Try again (never published); chat delivered then queued; ONE admin alert "Content screening is unavailable" (provider anthropic), not one per item |
| M5-3 | recovery: restore the key | retry worker decides each queued item once; outage row closed; one "recovered" alert |
| M5-4 | Rekognition outage: invalid AWS secret, upload a memory photo + a logo | photo stays poster-only `pending`; logo stays private; ONE alert (aws_rekognition) |
| M5-5 | Comprehend outage (same key): moderate-text call | fails CLOSED; ONE alert (aws_comprehend), separate from M5-4's |
| M5-6 | recovery: restore AWS secret | pending photo approved by the retry worker, visible to attendees; alerts close |
| M5-7 | stalled job: pause the `screen-gathering-memories` cron 10 min | 0443's job monitor raises one stall alert; resume clears it |
| M5-8 | cleanup | test rows removed by recorded ids; secrets restored; nothing else changed |

Results recorded in `PRODUCT_AUDIT/evidence/m5-staging-outage.md` (PASS/FAIL per row). Until then M5 stays OPEN (SETUP-BLOCKED).
