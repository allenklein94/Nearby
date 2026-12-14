# thisisnearby.com cutover: approval packet (2026-12-13)

Prepared, NOT executed. Production is unchanged. Supersedes the order in `CUSTOM_DOMAIN_CUTOVER_2026-11-18.md`
(branch `post-tier1/custom-domain`, 776 commits behind main) for the website part; that runbook's audit stays the reference.

## Why now

`https://thisisnearby.com` (and `business.thisisnearby.com`, which redirects there) currently fails with a certificate
error: DNS points at GitHub Pages, but the Pages site has no custom domain, so GitHub serves its `*.github.io`
certificate. Checked 2026-12-13 (`curl -v`; `gh api repos/allenklein94/Nearby/pages`: cname null).

## What the change is

Branch `cutover/thisisnearby-2026-12-13`, from main 64c8e492d (pushed, NOT merged). Merging it to main = the cutover
(GitHub Pages publishes main `/docs`). Two commits, each separately approvable:

| Commit | Change | Effect |
|---|---|---|
| `095def6eb` | `docs/CNAME` = `thisisnearby.com`; the published business website's base path `/Nearby/business` -> `/business` (28 asset paths in the bundle + 2 in its index.html) | Pages serves the domain; the business website keeps working at `/business/`. The website CODE is the currently published one, unchanged (paths only), so no new website release is bundled in. |
| `9abaad5c8` (optional) | privacy.html + terms.html contact `allenklein94@gmail.com` -> `support@thisisnearby.com` (3 places) | Fixes published-text error #5 (Gmail contact). support@ forwarding was tested by the owner 2026-11-18. Text change only; the pending Privacy Policy rewrite stays separate. |

Not in it, by design: no app change (Build 90 frozen; old links keep working through GitHub's redirect), no edge
function redeploy, no production setting.

## Dependencies checked (2026-12-13)

| Dependency | State | Needed at cutover |
|---|---|---|
| DNS (Cloudflare) | apex A x4 + AAAA x4 = GitHub Pages, DNS-only (public DNS returns GitHub's addresses); www CNAME allenklein94.github.io; `_github-pages-challenge` TXT present (domain verified on the account) | nothing |
| business.thisisnearby.com | proxied, 302 to `https://thisisnearby.com/business/` keeping the query (tested) | nothing; 302 -> 301 only after verification |
| SSL | GitHub issues the certificate after `docs/CNAME` lands (usually minutes, up to ~1 h) | tick "Enforce HTTPS" once issued |
| Business website | local proof: docs served at the site root -> `/business/` + all 31 assets 200, all 8 pages 200; headless Chromium (outside requests blocked) renders the Sign in screen, no page errors | owner's signed-in pass after cutover |
| Supabase Auth callbacks | `site_url` = localhost, redirect allow list empty (read 2026-12-13, filtered): sign-in is phone codes, nothing redirects to the website | nothing |
| App deep links | custom scheme `nearby://` only; no universal links / associatedDomains, no apple-app-site-association | nothing |
| Turnstile | widget hostnames allenklein94.github.io + thisisnearby.com + www (checked via API 2026-12-13) | keep github.io while builds <= 90 exist |
| Edge function CORS | production answers `*`; Build 90's allow list already includes thisisnearby.com + www + github.io | nothing |
| Email | production has no Resend secrets / `BUSINESS_WEB_URL` (checked: names only); staging links use its own setting | later, own approval |
| Stripe fallbacks | test mode; fall back to the old business URL, which redirects | later redeploy, own approval |
| Share links in builds 87/89/90 | `allenklein94.github.io/Nearby/...` | Relies on GitHub redirecting project-site URLs to the custom domain WITH path + query. GitHub's docs do NOT state this (read 2026-12-13). Proven only by step 3 below, or beforehand by the optional rehearsal |

## Known risk during the switch

Once `docs/CNAME` is live, GitHub redirects `allenklein94.github.io/Nearby/*` to thisisnearby.com. Until the certificate
is issued, those redirected links can also show a certificate error (minutes, up to ~1 h). Today only the owner's
accounts use the app, so do it at a quiet time and watch.

## Optional rehearsal (removes the one unproven assumption before touching the real site)

A throwaway public repo `nearby-pages-rehearsal` with Pages on, `CNAME` = `rehearsal.thisisnearby.com`, one page that
prints its own URL, plus a Cloudflare DNS record `rehearsal` CNAME `allenklein94.github.io` (DNS only). Then check
`allenklein94.github.io/nearby-pages-rehearsal/x.html?g=1` -> `rehearsal.thisisnearby.com/x.html?g=1` and how long the
certificate takes. Delete repo + record after. Needs the owner (new repo + one DNS write; Claude's Cloudflare token
is read-only). Without it, step 3 below is the proof and a failure there = immediate rollback.

GitHub's docs also say extra A/AAAA records on `@` "may prevent the HTTPS certificate from generating": today the apex
has only GitHub's 4 A + 4 AAAA (checked).

## Rehearsal status (2026-12-13)

Repo `allenklein94/nearby-pages-rehearsal` created by the owner (public, README only). Claude's push was refused (HTTP 403):
the codespace's GitHub token covers only `allenklein94/Nearby`, whatever the account's own rights. Widening it (a
devcontainer repository grant) was declined by the owner, so the owner does the browser steps below. Synthetic files only.
`rehearsal.thisisnearby.com` does not exist yet (NXDOMAIN, 2026-12-13); apex unchanged (GitHub's 4 A records only).

### Owner steps (about 5 minutes, in this order)
1. Repo > Add file > Create new file. Name `x.html`. Content (one line):
   `<!doctype html><title>x</title><p>Synthetic rehearsal page. URL: <code id=u></code><script>u.textContent=location.href</script>`
   > Commit changes. (No index.html needed; the README serves as the home page. No CNAME file: step 4 makes it.)
2. Repo > Settings > Pages > Build and deployment: Source "Deploy from a branch", Branch `main`, folder `/ (root)` > Save.
3. Cloudflare > thisisnearby.com > DNS > Add record: Type CNAME, Name `rehearsal`, Target `allenklein94.github.io`,
   Proxy status **DNS only** (grey cloud), TTL Auto > Save. Touch no other record.
4. Back in Settings > Pages > Custom domain: `rehearsal.thisisnearby.com` > Save. Wait for "DNS check successful".
   Tell Claude "rehearsal steps done". (Enforce HTTPS: Claude says when the certificate is ready; then tick it, step 5.)

### Claude's checks (read-only; results recorded below)
R1 Pages API: `cname = rehearsal.thisisnearby.com`, build OK; certificate state over time (time from step 4 to `approved`).
R2 `https://rehearsal.thisisnearby.com/x.html` 200 with a valid certificate; `http://` -> https once Enforce HTTPS is on.
R3 THE cutover question: `https://allenklein94.github.io/nearby-pages-rehearsal/x.html?g=1&r=a%2Fb` -> 301 to
   `https://rehearsal.thisisnearby.com/x.html?g=1&r=a%2Fb` (path AND query kept, encoding intact); plus a deeper path
   and no-query variants, and the repo root.
R4 Unknown path -> 404 on the custom domain (no redirect loop).
R5 Cloudflare read-only check afterwards: only the `rehearsal` record added.

### Results
DNS record: applied 2026-12-13 23:36:59 UTC by `scripts/infra/cloudflare-dns.js` (owner code dns:74d35fe186cf0134);
20/20 existing records identical by id + every field (pre/post backups compared); public resolvers return it.
Owner set the custom domain ~23:44 UTC. Interim (23:45-23:50 UTC, before the certificate):
- R1: CNAME resolves; custom domain serves the page over http (200). Pages API needs auth from here (404 unauthenticated).
- R2: certificate NOT yet issued (GitHub still presents `*.github.io`); http -> https pending Enforce HTTPS.
- R3: an uncached old address answers 301 to the custom domain keeping path AND query, percent-encoding intact
  (`/enc….html?g=1&r=a%2Fb&s=%20%26x` -> same path + query; `/business/?n=x&r=<uuid>&b=…` -> same); deep paths and the
  root too. FINDING: a page already in GitHub's CDN cache keeps answering 200 at the OLD address for up to its
  `max-age=600` (10 min), and the cache key ignores the query string. For the real cutover: old links work throughout
  (same content), they move to the new domain within ~10 minutes; verification step 3 must wait 10 minutes or use
  uncached paths. The redirect target is `http://` until Enforce HTTPS is on (re-check after).
- R4: missing page on the custom domain = 404, no redirect loop.
- R5: zone has 21 records = the 20 + `rehearsal` (DNS script status; the read-only connection is a separate open issue).
- R2 (cont.): certificate issued (Let's Encrypt, CN=rehearsal.thisisnearby.com), valid by 23:45:29 UTC, ~1-2 min after the domain was saved (it failed at 23:44:59); https 200.
Pending: Enforce HTTPS (owner), then http -> https and the R3 redirect target becoming https.

### Cleanup (after the results are recorded)
1. Settings > Pages > Custom domain: Remove; then Source: None (unpublishes).
2. Cloudflare DNS: delete the `rehearsal` CNAME record (only that one).
3. Delete the repo: Settings > General > Danger Zone > Delete this repository (type the name).
Claude then confirms: `rehearsal.thisisnearby.com` NXDOMAIN, repo 404, apex records unchanged.
A dangling CNAME to github.io is a takeover risk only if the domain were unverified; thisisnearby.com is a verified
domain on the account (protects subdomains), but the record still goes, so nothing points at GitHub needlessly.

## Approval

Approve: "Merge `cutover/thisisnearby-2026-12-13` into main at `095def6eb`" (without the contact change) or
"... at `9abaad5c8`" (with it). Claude then fast-forwards main and pushes; nothing else.

## Verification right after (Claude runs; record PASS/FAIL + time)

1. Pages API shows `cname: thisisnearby.com`; certificate state `approved`; then Enforce HTTPS ticked (owner, Settings > Pages).
2. `https://thisisnearby.com/` 200, valid certificate; `http://` -> https; `https://www.thisisnearby.com/` -> apex.
3. Old addresses keep path + query: `allenklein94.github.io/Nearby/privacy.html`, `.../Nearby/invite.html?g=<id>`,
   `.../Nearby/business/?n=x&r=<uuid>&b=<uuid>` -> same page + query on thisisnearby.com.
4. `https://business.thisisnearby.com/?n=x&r=<uuid>` -> `https://thisisnearby.com/business/?n=x&r=<uuid>`, page loads.
5. `https://thisisnearby.com/business/`: assets 200, Turnstile renders (headless); owner's signed-in pass (sign in,
   five tabs) on a real browser.
6. Cloudflare read-only check: Turnstile + DNS unchanged.

## Rollback (one commit, minutes)

Revert the merge commit on main and push: `docs/CNAME` gone + the `/Nearby/business` export restored; GitHub serves
`allenklein94.github.io/Nearby/` again (domain returns to today's certificate error). If GitHub keeps the domain in
Settings > Pages, the owner clears the field there.

## After it passes (each its own approval, not needed for the cutover)

Cloudflare redirect 302 -> 301; `BUSINESS_WEB_URL` + Resend secrets on production; Stripe functions redeploy; App
Store Connect privacy/support URLs; a later build switching app links + Turnstile host (`webAddresses.js` on
`post-tier1/custom-domain`, needs porting).

## Rehearsal result: HTTPS + redirects (2026-12-14 00:37 UTC, owner approved gh:365db5f31c25cac8)
Enforce HTTPS turned on for `nearby-pages-rehearsal` by `scripts/infra/github-pages.js` (read back = desired; audit row in
`evidence/github-changes.md`). Checked with curl right after:
- http://rehearsal.thisisnearby.com/<path>?<query> -> 301 to https, path + query kept (3 URLs).
- https: 200, certificate verifies (Let's Encrypt YR1, CN + SAN rehearsal.thisisnearby.com, valid to 2027-03-13).
- **project-site URLs: https and http `allenklein94.github.io/nearby-pages-rehearsal/<path>?<query>` -> 301 to
  `https://rehearsal.thisisnearby.com/<path>?<query>`, path + query kept.** This is the open question in the share-links
  row above, answered for a project site on this account (production `Nearby` is also a project site; still re-check after the real cutover).
- production `allenklein94/Nearby` Pages unchanged: main:/docs, cname null, https_enforced true (github.io default), built; github.io/Nearby/ 200.

## Rehearsal cleanup (2026-12-14, each step owner-approved; audit rows in evidence/dns-changes.md + evidence/github-changes.md)
1. 00:39 UTC DNS record `rehearsal.thisisnearby.com` removed (dns:b9af61ddb7753e0d); zone 21 -> 20, every other record identical.
   Public DNS: Cloudflare NXDOMAIN at once; Google's caches served the old CNAME ~3 min more (different backends disagree):
   github-pages.js refused Pages-off on the first try (safeguard worked), applied after 6 consecutive Google NXDOMAINs.
2. 00:43 UTC rehearsal Pages off (gh:63ad3ae2c7d48c22); read back = disabled, no domain. github.io/nearby-pages-rehearsal/
   still answered a CACHED 301 (x-cache HIT, age 344 s) for a few minutes: CDN cache, not a setting.
3. 00:44 UTC repository deleted (ghdel:9baf0532cd8e0349); API 404.
Production `allenklein94/Nearby` Pages unchanged throughout (main:/docs, cname null, https_enforced true, built; github.io/Nearby/ 200).
Lessons for the real cutover: wait for every Google backend (repeat checks, not one) before acting on a DNS removal; expect
github.io redirects to be CDN-cached for minutes after a Pages change.
4. Owner revokes the GitHub + Cloudflare DNS task tokens in their dashboards; local token files shredded.

## Automated cutover runbook (prepared 2026-12-14; NOT executed; each step its own owner approval)
Tooling: `scripts/infra/github-pages.js` now accepts production `allenklein94/Nearby` for ONE change only (Enforce HTTPS on
thisisnearby.com, from exactly main:/docs + cname thisisnearby.com + HTTPS off), code prefix `ghprod:` in
`NEARBY_GH_PROD_APPROVAL`; Pages off, source/domain changes, rollback, delete-plan and delete stay refused on production in
code (tests 23/23; mutation: removing the production limit or allowing delete fails tests). `verify-cutover` = read-only
checks 2-5 below as PASS/FAIL (dry run 2026-12-14 before the cutover: 7/8 FAIL as expected, certificate error; business
subdomain 302 PASS). No DNS change is needed (apex/www already point at GitHub).
1. Owner approves the merge (`095def6eb` or `9abaad5c8`). Claude fast-forwards main + pushes (existing access).
2. Claude polls `status` until cname = thisisnearby.com and the certificate is approved (rehearsal: ~1-2 min; allow 1 h).
3. Owner creates a task token: fine-grained, ONLY `allenklein94/Nearby`, Pages read/write ONLY (no Administration, no
   Contents), expiry tomorrow; saved with the hidden-prompt command. Claude: `check-token`, then `plan` -> `ghprod:` code.
4. Owner approves the code; Claude applies, read-back verified, audit row.
5. Claude waits 10 min (CDN cache, rehearsal finding), runs `verify-cutover` until all PASS; then
   `cloudflare-readonly-check.js` (DNS + Turnstile unchanged). Owner's signed-in browser pass on /business/.
6. Owner revokes the token; file shredded. Rollback = revert the merge commit (Claude, after approval); GitHub may keep the
   domain in Settings, then a separate decision (the script will not clear it on production).
Lessons applied: repeated DNS checks, not one; CDN-cached redirects for minutes; redirect target is http:// until HTTPS is enforced.
