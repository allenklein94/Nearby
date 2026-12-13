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

Owner asked for the rehearsal before cutover approval. Claude could not create the repo (the codespace GitHub token is
refused `createRepository`); the three files (index.html + x.html print their own URL, CNAME = rehearsal.thisisnearby.com)
are ready. Owner steps + Claude's checks: see the session reply; results to be recorded here.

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
