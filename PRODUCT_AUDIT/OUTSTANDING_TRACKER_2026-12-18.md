# Nearby outstanding-items tracker (2026-12-18, evening). ONE list; supersedes reading the master checklist + Round 6 tracker + prep pack separately.

> Superseded the same day by `CONSOLIDATED_TRACKER_2026-12-18.md` (complete, corrected).
Sources reconciled: PRELAUNCH_MASTER_CHECKLIST_2026-12-06 (updated 12-15), BUILD90_READINESS_ROUND6_2026-12-06, PRODUCTION_READINESS_PREP_2026-12-13,
OWNER_INFRA_WALKTHROUGH_2026-12-14, PUSH_HANDOFF_DEFECT_2026-12-14, SECRET_KEY_ROTATION_RUNBOOK_2026-12-14, CLAUDE.md open work, tonight's checks.
Production = database 0349, sign-up closed. "Tonight" = can be finished by Claude alone without production, staging only where marked.
Interferes = could affect tonight's 12:31 AM key rotation. Nothing below changes production.

Status: DONE (evidence cited) / PART (built, a check outstanding) / STAGED (file + local/staging tests, not production) / OPEN (not started) / DEFERRED (with reason re-checked tonight).

## 1. Security + infrastructure
| Item | Status + evidence | Tonight? | Owner needed | Interferes |
|---|---|---|---|---|
| Exposed production secret key c4c977e5 | PART: staging rotation + recovery PASSED 12-15/12-17; Option B dropped 12-18 (runbook s5: API-keys token can mint + reveal a key) | YES: 12:31 AM, Option A | YES (dashboard steps, 2 approvals) | is the rotation |
| PUSH-1 failed hand-off counted as sent | STAGED 12-18 02:15 UTC: 0473 + send-push built and verified locally (replay 597/597, journeys 1835/1835 incl. new 9/9 which fail on 0472, rollback = 0472 schema, two concurrent sweeps settle each row once, handler Jest 12, deno clean); NOT on staging; record PUSH_HANDOFF_DEFECT | deploy NO | staging + production approvals (send-push first) | NO (nothing deployed) |
| HS256 admin route (Supabase ticket) | OPEN: awaiting Supabase reply since 2026-10-28 | NO | check inbox | NO |
| Old all-projects token revocation (dashboard crash) | OPEN: ticket text ready (`OLD_TOKEN_EXPOSURE_2026-12-14.md`) | NO | send ticket / retry dashboard | NO |
| Four refused send-push calls (India, `opencode`, no auth header, 12-16) | DONE as far as possible: refused before our code ran, nothing else from that address in 24 h (PRODUCTION_STEPS readiness). Owner asked if known: answer outstanding | NO more to do | answer "known?" | NO |
| Production read-only token replacement | DEFERRED BY DESIGN: revoked at rotation step P1; a new one = separate decision afterwards | after rotation | YES | it is step P1 |
| Credential expiry heartbeat (scheduled run) | DONE: credential-expiry scheduled run 12-15 success; ops-heartbeat scheduled runs succeed | - | - | - |
| NEW 12-18: ops-heartbeat runs far less often than scheduled | FINDING: `*/15` cron, but GitHub ran it 10 times in 3.4 days (longest gap 17.5 h). A dead database could go unnoticed most of a day. Fix options: Cloudflare Worker cron trigger (reliable) or an outside uptime service | NO | decision + Cloudflare change | NO |
| 13 source-less edge functions recovered into repo | DONE 2026-10-28 (guard `edgeFunctionKeys.test.js`) | - | - | - |
| Unused edge functions on STAGING (krt-*, key-env-probe) | OPEN: kept on purpose until production rotation done, then `norename.js cleanup` | after rotation | NO | NO |
| Expired-sightings cleanup | DONE: LIVE + verified (20270339, cron every 10 min, first run 2026-10-23) | - | - | - |
| Deletion record outside DB (R2) | STAGED: staging ON + verified 12-13; prod bucket verified read-only; prod keys + 0466/0467 deploy = owner | NO | YES | NO |
| Cloudflare backup/R2 reconciliation | DONE on staging (daily reconciliation verified 12-13); production after 0466 | NO | - | NO |
| 0469 paused-job watchdog | STAGED; staging deploy needs approval (checklist J) | NO (approval) | approval | NO |
| W2 jobs that only queue a call | DRAFT proposal (freeze) | NO | decision | NO |
| Domain cutover thisisnearby.com (HTTPS error today) | PREPARED (packet + `github-pages.js verify-cutover`) | NO | approval | NO |
| Public repo separation | OPEN, only discussed (INFRA_AUTOMATION / OPS prep); no plan approved | NO | decision | NO |
| GitHub Pages rehearsal | DONE + CLOSED 12-14 | - | - | - |

## 2. Deployment chain + privacy (production approvals, number order)
| Item | Status | Tonight? | Owner | Interferes |
|---|---|---|---|---|
| Stage A 0350-0371 | STAGED, plan ready; needs backup passphrase, Privacy sentences published first, per-migration codes | NO | YES | must not run during rotation |
| Hold 0372/0373 | STAGED, HELD on Anthropic funding (M6) | NO | spending | NO |
| 0374-0472 | STAGED (most on staging) | NO | approvals | NO |
| Privacy Policy rewrite | DRAFT; counsel + owner review | NO | YES + counsel | NO |
| PostHog per-person deletion, backup retention statement, event-log retention (F4/F8/F9) | OPEN | NO | decision | NO |
| Purpose strings | DONE locally for Build 90 (R6-10) | - | in Build 90 | NO |
| R6-5 deletion re-audit | DONE as a written audit 12-12 (ROUND6_PRIVACY_AUDITS s5-5c); the Round 6 tracker row was never updated | - | counsel | NO |
| R6-6 ID retention, R6-7 backups, R6-11 counsel pack | DONE as written 12-12 (ROUND6_PRIVACY_AUDITS s6-7, LEGAL_REVIEW_PACKAGE_ROUND6) | - | counsel | NO |
| R6-8 provider inventory | DONE 12-18 (PROVIDER_INVENTORY_R6-8): policy rewrite is MISSING Resend, Unsplash, GitHub Pages, Google Web Risk; Brevo correctly named (production Auth SMTP relay, CORRECTED 12-18); NEW: phones load 24 cover images straight from Unsplash (viewer IP to a third party) | - | policy wording + Unsplash fix decision | NO |
| 0375 account recovery decisions R1-R10 | OPEN | NO | YES | NO |
| B5 Auth settings | OPEN, script ready | NO | approval | NO |

## 3. Moderation gates M1-M13
M1 (0372/0373) HELD; M2/M3/M7/M8/M10/M11/M12 STAGED; M4/M13 STAGED + Build 89 floor (owner); M5 PART (email + paused-job alert PASS on staging; Anthropic outage half blocked); M6 OPEN (funding); M9 owner (App Store Connect). None can move tonight without spending or production approval.

## 4. App + website functionality (items named 12-18; checked against current code/records)
| Item | Status + evidence | What's left |
|---|---|---|
| Business dashboard scroll jumps after saving a setting (W4b) | PART: built; staging browser run 12-04 26/28 (the 2 = refresh-keeps-tab, then built as F2 on post-b89) | real browser + phone |
| Business Mode estimated revenue vs redemptions | DONE by design (idea "343": only real redemptions x owner prices, "Not a measure of what customers spent") | phone/browser look |
| Business website sign-out (W5) | PART: staging browser 28/28 (12-04) | phone |
| Availability description cut off | Code checked 12-18: the description has no length cap and every place shows it in full (no numberOfLines); W4a's sheet-scroll fix covers the form | owner: which screen + a screenshot, if it still happens |
| Discover keeps old search filters | PART: fixed in device findings (stale Discover context), unit-tested | phone |
| Natural-language search | PART: resolver unit tests + benchmark (clock frozen); AI path blocked (no credit) | phone + credit |
| Editing a gathering title loses the activity | DONE server-side (0346 LIVE: activity stored separately, title free) | phone |
| Home -> Discover navigation | PART: navigation tests | phone |
| Onboarding / Edit Profile Back dead on iPhone | PART: fixed + native patch in Build 90 branch, compiled only by the next EAS build | Build 90 + phone |
| Loading-screen N logo | PART: defringed; still to judge on phone | phone |
| Signed-in API tests (items 147/148) | PART: Plans + N1 signed-in reads PASS 10-28; 147/148 full real-API test still open (needs production writes = approval) | approval |
| Fake profile prevention | STAGED design (0350/0352/0357/0367/0368/0370/0374/0376), not live | deploy chain |
| Failed reads, D1-D8, Option B tiles, Build 90 contents | PART: built + tested locally | Build 90 + Tier 1 |

## 5. Devices, builds, reviews
| Item | Status | Owner |
|---|---|---|
| Build 90 | NOT STARTED, scope frozen 12-12 | approval + EAS |
| iPhone checks A-C (Set as Main Photo, Dating Browse, Manage Subscription) | OPEN | YES, one at a time |
| Tier 1 + sessions A/B | OPEN (recommended on Build 90) | YES |
| Native-speaker review | OPEN (list at /workspaces/.nearby-verify/v634/native-review-b90.md) | reviewers |
| RevenueCat staging deletion test + sandbox subscription warning | OPEN, REQUIRED before launch | RevenueCat project |
| Staging sign-in code | valid to 2026-12-27 23:59 UTC; renew before | workflow / token |
| App Store age items AR1-AR6 | OPEN, tracked separately | YES |

## 6. Deferred items re-checked tonight (not kept deferred just because they were)
| Item | Still deferred? | Why |
|---|---|---|
| Everything AI (section K of master checklist) | YES | needs Anthropic credit (spending = owner); nothing can make it pass without |
| Google discovery | YES | needs written Google/counsel answer |
| G1 Nearby businesses in Discover category view | YES | needs real business data + phone session |
| Dating % badge, tattoos/piercings merge, appearance | YES | owner: judged on iPhone |
| Momentum/B9 relationship tools, Option B "You're here" | YES | needs usage/phone evidence (gate unchanged) |
| Multi-location shared campaigns | YES | needs a real multi-location business |
| PUSH-1 | NO -> building now (owner order: build+test right after rotation; local build now saves time, deploy still after) | - |
| Staging krt-* cleanup | NO -> after tonight's rotation | - |

## 7. Tonight (Claude, in order). Progress 02:20 UTC: (1) DONE locally; pre-checks scheduled in THIS session for 05:13 UTC (the earlier session's schedule did not exist here)
1. PUSH-1: migration 20270473 + send-push outbox-id guard + journey; test on a rolled-back staging transaction or local replay. No deploy.
2. 05:13 UTC: production pre-checks C1-C3, then the rotation with the owner.
3. Update this tracker with results.
