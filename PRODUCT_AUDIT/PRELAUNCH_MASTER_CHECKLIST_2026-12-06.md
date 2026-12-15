# Nearby pre-launch master checklist (2026-12-06)

One list of every outstanding privacy, security, moderation and deployment requirement before outside users. Sources:
CLAUDE.md "MANDATORY PRE-LAUNCH RELEASE GATES", the deployment plans, and today's round
(`PRIVACY_SAFETY_ROUND5_2026-12-06.md`). Status words: LIVE (production, verified), STAGING (live on staging, tested
there), STAGED (file + local tests only), OPEN (not done), OWNER (needs the owner), DEVICE (needs a phone/browser check).
Production is at 0349. Public sign-up is closed and stays closed until this list is done.

## A. Deployment chain (each migration its own approval, number order, same-day verified backup)

| Step | Migrations | Status | Blocked on |
|---|---|---|---|
| Stage A | 0350-0371 | STAGED, plan ready (`STAGE_A_0350-0372_DEPLOYMENT_PLAN_2026-12-06.md`, revised: 0372 moves to the hold) | OWNER: backup passphrase, Privacy sentences for 0351/0355/0356/0357/0363 published first, per-migration codes |
| Hold | 0372 + 0373 (offer + public-text screening) | STAGED, HELD | production moderation funded + verified (Anthropic org + low-balance alert + spend limit: M6) |
| After the hold | 0374-0450 | STAGED (most on staging) | number order after 0373; build-floor gates (0442 needs Build 89 floor + strict mode, M13) |
| Round 5 | 0451 (block: gatherings), 0452 (block: plans), 0453 (live location), 0454 (deletion: notifications) | STAGING | number order; Privacy sentences for 0451/0452 (gate in `releaseGates.js`) |

## B. Privacy

| Requirement | Status |
|---|---|
| Profile columns narrowed (0348) | LIVE |
| Photo screening bound to the file (0349) | LIVE |
| Block = platform-wide rule: profiles (0382), host lists (0411), shared gatherings (0451), shared plans (0452) | STAGED / STAGING; mandatory |
| Live location: no position kept after a share ends, no re-activation, 24 h cap (0453) | STAGING |
| Account deletion removes every file + row (0391, 0400, 0402, 0403, 0454) | STAGED/STAGING; staging test 35/35; production test after deploy (adapt `account-deletion-completeness-api.js`) |
| Crossed-paths consent + presence containment (0353) | STAGED (Stage A) |
| Orientation private by default (0439), birthday opt-in (0440), people-finding privacy (0438) | STAGED |
| Privacy Policy rewrite | DRAFT on `privacy/policy-rewrite-2026-12-06` (describes production today); OWNER review + counsel (L1-L6, F1-F11) before publication |
| Per-migration Privacy sentences published with each migration | OPEN (drafted; `releaseGates.js` enforces) |
| PostHog per-person deletion, backup retention statement, event-log retention | OPEN (flags F4, F8, F9) |
| Purpose strings accurate (camera, photos, location, microphone) | OPEN: proposals in the round-5 record, OWNER approval, Build 90 |
| Bluetooth permission removed | DONE on the branch (Build 90) |
| Round 6: 0455-0465 (live share 3 h, message previews, export, retention, dating/diet/values privacy, sign-out, provider deletion) | STAGING (journeys pass 2026-12-13); production after the chain, each its own approval |
| Deletion record outside the database: 0466 + 0467 (deploy TOGETHER) + `mirror-deletions` + production R2 bucket/keys | STAGING ON and verified 2026-12-13; production bucket VERIFIED read-only 2026-12-13 (exists, private, 400-day whole-bucket delete rule, no lock, no CORS, 0 objects); production keys + 0466/0467 deploy approvals = OWNER |

## C. Moderation + storage (owner gates M1-M13)

| Gate | Status |
|---|---|
| M1 0372 + 0373 live | STAGED, HELD (moderation funding) |
| M2 0388-0390 (stories/covers/moments paused or host-only) | STAGED |
| M3 0441 + edge functions | STAGED |
| M4/M13 0442 + Build 89 floor + strict mode; public logo upload = 403 on production | STAGED; OWNER |
| M5 0443 alerts seen end to end on staging | IN PROGRESS. M5-7 (2026-12-13) FAIL: a PAUSED job was never flagged (0443 reads active jobs only) -> fix 20270469 STAGED (local 25/25, rolled back = the 2 new cases fail), needs staging deploy + M5-7 re-run. Email channel 20270468 VERIFIED ON STAGING (open + recovery emails, backup recipient, dedupe, email while push undeliverable, no admin rights; live retry not forceable). M5-1..6 still need staging Anthropic + AWS keys (owner). Production: 1 admin with a push token = alerts reach one phone until 0468 is live with a recipient. Section J |
| M6 Anthropic funded + alert + spend limit | OPEN: OWNER |
| M7 0444 memory photos, M8 0445 messages to businesses, M10 0446/0447, M11 0448, M12 0449 + guest pages published | STAGED |
| M9 only Build 89+ in use | OWNER (App Store Connect) |

## D. Security + trust

| Requirement | Status |
|---|---|
| Suspension real (0351) + existing-session test through the real API | STAGED; test plan in CLAUDE.md account-state section |
| Phone-only sign-up hook (0367) + switch | STAGED; separate approval |
| Account recovery gates (0375) | STAGED; OPEN decisions |
| B5 Auth settings (min password, reauth) | OPEN: OWNER |
| CAPTCHA enforcement | OFF until device-tested |
| Business website CORS for the 19 functions (F1) | STAGING only |
| Supabase support ticket (HS256 admin route) | OPEN: awaiting Supabase |
| Exposed production secret API key c4c977e5 rotated (replacement first; `SECRET_KEY_ROTATION_RUNBOOK_2026-12-14.md`) | OPEN: staging rehearsal waiting on a temporary API-keys token; production needs separate approval |
| PUSH-1 push hand-off: a refused/failed send-push call must never count as sent (bounded retries, response check, no duplicates, failure alert; `PUSH_HANDOFF_DEFECT_2026-12-14.md`) | OPEN: MANDATORY pre-launch; owner 2026-12-15: build + test right after the production key rotation is verified |

## E. Business website + product blockers

W5 sign-out, W4a sheets scroll, W4b no full reload on save, W4 desktop layout, B1 personal vs business activity (0437),
B3 publish lock (0436): implemented + locally tested; real browser + phone OUTSTANDING. Website re-export + publish = its own
approval.

## F. Devices, review, builds

| Item | Status |
|---|---|
| Staging sign-in code renewal | DONE: valid to 2026-12-25 23:59 UTC (checked 2026-12-13); renew again before then |
| iPhone checks: Set as Main Photo, Dating Browse, Manage Subscription | OWNER, one at a time (`IPHONE_CHECKS_2026-12-05.md`) |
| Tier 1 + session A/B on a current build | OPEN |
| Native-language review (all machine-authored strings, incl. today's block sentence) | OPEN |
| App Store age-rating items AR1-AR6 | OPEN (tracked separately) |
| Build 90 | NOT STARTED: OWNER approval; contents = this branch at approval. Readiness 2026-12-13 at 4fa82d3a1: Jest 683/683 suites, 9,305 tests |
| Subscription deletion: RevenueCat customer deletion (staging project, API-created customer) AND the subscription warning after a sandbox purchase (production TestFlight build, sandbox tester, no money) | REQUIRED BEFORE LAUNCH (owner 2026-12-13); not started |

## I. Infrastructure (Cloudflare read-only check, 2026-12-13, `scripts/infra/cloudflare-readonly-check.js`)

| Item | Status |
|---|---|
| Read-only token works | PASS (active; expires 2027-12-13 = owner's deliberate one-year choice; **rotate by 2027-11-29**) |
| Token scope | EXPLAINED (2026-12-13): token has exactly the six listed permissions; members readable = Account Settings: Read (documented); Workers list readable but empty = undocumented, list only (subdomain + KV refused), check FAILS if a Worker appears. No token change. Cloudflare MCP needs Account Settings: Read + User Details: Read (owner decision, `INFRA_AUTOMATION_2026-12-13.md` section 5) |
| R2 production `nearby-deletion-records-prod` | PASS: r2.dev off, no custom domain, enabled whole-bucket delete after 400 days (34,560,000 s), no bucket lock, no CORS, 0 objects |
| R2 staging `nearby-staging-deletion-records` | PASS: same settings (400-day rule too), 13 objects / 1,495 bytes |
| DNS thisisnearby.com | Zone active; apex A/AAAA = GitHub Pages, www CNAME allenklein94.github.io, business proxied (302 to /business/ keeping the query), MX + SPF = Cloudflare Email Routing, DMARC p=none, Resend SPF/MX/DKIM on mail. No CAA record (optional) |
| HTTPS on thisisnearby.com | FINDING: certificate error today (Pages site has no custom domain). Cutover PREPARED 2026-12-13: branch `cutover/thisisnearby-2026-12-13` (docs-only, not merged), local proof 31/31 assets + 8/8 pages + headless render; packet `DOMAIN_CUTOVER_APPROVAL_PACKET_2026-12-13.md`. AWAITING OWNER approval to merge |
| Supabase staging connection | DONE 2026-12-13: MCP `supabase-staging`, read-only, staging token (production 403) |
| RevenueCat staging | OWNER: walkthrough in `INFRA_AUTOMATION_2026-12-13.md` 6a |
| AWS staging | after RevenueCat |
| Turnstile | PASS: widget "Nearby Production", managed mode, hostnames allenklein94.github.io, thisisnearby.com, www.thisisnearby.com |

## J. Alerting (M5-7 + 20270468 + 20270469, 2026-12-13; evidence `evidence/m5-staging-outage.md`)

| Item | Built | Tested locally | Staging | Production |
|---|---|---|---|---|
| 0468 alerts by email too (always, no admin rights) + send-push action | yes | v629 23/23 | DEPLOYED 13:55 UTC; end to end PASS (live retry not forceable) | no |
| 0469 watchdog flags a paused job | yes | v636 25/25; rolled back 2 fail; re-applied 25/25 | NOT deployed (approval) | no |
| M5-7 paused-job alert | - | - | **PASS, CLOSED (2026-12-13)**: incident 62 (open + recovery, both in the owner's inbox) and the repeat cycle, incident 63 (opened 15:00, second failure at 15:15 deduped onto it, closed 15:30, one email each way). Stuck in-progress run: LOCAL ONLY | - |
| Inbox receipt of the staging emails | - | - | CONFIRMED by the owner for incident 62 (failure 9:16 + recovery 9:46 AM EST); incident 63's two emails not separately confirmed | - |
| 0470 on staging (watchdog reads finished runs only; found by M5-7) | yes | v638b 38/38; rolled back 13 fail; re-applied 38/38, schema identical | DEPLOYED 14:36:47 UTC; incident 62 closed by itself 14:45, one recovery email, both emails in the owner's inbox | no |
| 0470 edge functions (send-push update, resend-webhook, ops-heartbeat) | yes; deno check clean (resend-webhook type defect fixed 4527299da) | unit 40/40 | DEPLOYED 2026-12-13 after M5-7 passed (owner approved): send-push v10 (JWT on), resend-webhook v1 + ops-heartbeat v1 (JWT off); both answer 503 `not_configured` until RESEND_WEBHOOK_SECRET / HEARTBEAT_TOKEN are set; no outside caller of ops-heartbeat yet (blind spot W1, `OPS_INTEGRATIONS_PREP_2026-12-13.md`) | no |
| Watchdog coverage: 20270471 (owner approved 2026-12-13) | yes: all 67 jobs monitored with a label, criticality and schedule-aware limit; did-it-work checks for 9 privacy clean-ups; coverage incident for any new job without a decision; unit guard `watchdogCoverage.test.js` | v641/v641b: replay 595/595; journeys 43/43; rolled back = exactly 0471's 5 cases fail; re-applied 43/43, schema identical | DEPLOYED 2026-12-13 21:33 UTC via deploy.js (check first); 67/67 decided, 0 unlabelled, clients can't run it; first scheduled run: see evidence | no |
| Full Jest, Build 90 branch | - | v640 at commit 4dedfd0e4ed25284153a9a5e7855d1e7bc1c20b4: 684/684 suites, 9,327/9,327 tests, exit 0; the real staging lock was not held afterwards (unit-test isolation fix). Earlier v639 at 508a5af4f: 684/684, 9,326/9,326 (that run held the real lock) | - | - |
| Stuck in-progress run detection | journey case | v638b | locally only, deliberately not forced on staging | - |
Staging now keeps support@thisisnearby.com as its alert recipient with delivery on (staging's open Anthropic incident reminds daily 04:00 UTC); remove with `scripts/ops/alert-recipients.js disable`.

## K. Deferred until Anthropic is funded (owner 2026-12-13: no credit purchase now; these stay OPEN, never PASS or waived)

Staging has no Anthropic key and production's organization has no credit, so every check below is SETUP-BLOCKED:

| Blocked check | Why it needs Anthropic | Gate |
|---|---|---|
| M5-1 baseline (public text + business offer screened `approved`) | text + offer screening call Anthropic (the memory-photo half needs AWS only) | M5 |
| M5-2 Anthropic outage (held text/note, chat delivered then queued, ONE admin alert) + M5-3 recovery | the outage is simulated by swapping a working staging key for a revoked one: needs a working key first | M5 |
| Website saves on staging: send an offer, post availability, save screened profile text, B1/B3 Host a Gathering, AI assistant | each goes through `screen-business-content` / screening before it saves (fails closed today) | W-series, B1, B3 |
| 0372 + 0373 verified on staging (offer + public-text screening bound to the saved text) | screening | M1 |
| 0414 real two-business identical-image upload | logo/offer-photo screening via `screen-business-content` | 0414 deploy gate |
| 0415 availability/decline notes saved with a screening result | screening | 0415 |
| 0420 automatic screening retry against a real temporary failure | needs a real screening run | 0420 |
| Offer experience end to end (request -> hand-written offer -> accept -> booking) + idea "210" demo | hand-written offers are screened | offer checklist |
| Intent extractor, Tell Nearby extraction, "Read this for me", "See it in plain language", create-assistant | AI functions | device sessions |
| 0448 group-plan chat after-delivery screening + 0449 guest-page host text | `screen-user-content` uses Anthropic | M11, M12 |
| M6 production funding + low-balance alert + spend limit | the owner's purchase | M6 (launch) |

Not blocked by this: everything AWS-only (M5-4/5/6, memory photos 0444, logo quarantine 0446), email/alerting (J), Supabase/RevenueCat staging access, domain cutover preparation.

## G. Never claimed

Nothing above is production-verified unless marked LIVE. Staging passes are evidence, not production approval.

## H. Launch day (owner 2026-12-13)

| Step | Status |
|---|---|
| Reopen production registration: Auth `disable_signup` true -> false (closed 2026-11-28). Only after every pre-launch gate above is met (incl. 0367 phone-only sign-up hook live + switched on and verified, 0436-0440 live, M1-M13, B5 applied), with its own approval; then one real new phone sign-up on a real phone, the signup-closed check expecting OPEN, and the B5 script's expected value changed back | OPEN (do not reopen before) |

