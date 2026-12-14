# Staging Auth config token (owner, 2026-12-02)

**Purpose:** let Claude renew the staging test sign-in code's expiry without the owner using the dashboard each week.
Used ONLY by `scripts/staging/renew-test-otp.js`. Nothing else reads it.

**Scope (set when creating it in Supabase):**
- Project: `nearby-staging` (hxsioiiulubavhogzipo) only. Never production, never "all projects".
- Permissions: Auth config read + write + project admin write (Supabase refuses any auth config change without
  `project_admin_write`, found 2026-12-02: the first token, Auth config only, got 403 and was deleted). Nothing else.
- Expiry: the end of the staging test period (owner sets the date; record it below).

**Storage:** one line in the gitignored `/workspaces/Nearby/.claude/staging-auth-token`, mode 600. Never printed, pasted in
chat or committed. The ordinary staging token (`.claude/staging-access-token`) is unchanged and is never used for this.

**What the script enforces (tests: `renew-test-otp.test.js`):** production must refuse the token (401/403) before anything runs;
the token must not be the account token or the ordinary staging token; staging ref only from `stagingTarget.js`; only an
existing test-number list is renewed (never created or changed); expiry in the future and at most 14 days ahead; the write sends
the unchanged list + the new expiry only; every other auth setting is re-read and compared (hash) after the write; numbers and
codes are never printed.

**Known limit:** Auth config write as a permission could change ANY staging auth setting if used outside this script. The script
is the safeguard, not the token. Production is unaffected either way.

**Revocation (when staging testing ends, or at once if the token is ever exposed):**
1. Supabase Dashboard > Account > Access Tokens: delete the token.
2. Claude confirms it now gets 401 on staging, then deletes `.claude/staging-auth-token` (shred).
3. Record the date below.

| Event | Date | Notes |
|---|---|---|
| Created (1st, Auth config only) | 2026-12-02 | could not write (403 project_admin_write); deleted by the owner |
| Created (2nd, + project admin write, temporary) | 2026-12-02 | production 403 checked; renewal applied |
| Renewed | 2026-12-02 | test code expiry 2026-11-28 15:23 -> 2026-12-09 23:59:59 UTC; list hash unchanged; no other auth setting changed (all keys compared); real sign-in on staging: code request 200 (test-otp, no SMS), verify 200, session 200, signed out 204 |
| Renewed | 2026-12-14 | 3rd token (`nearby-staging-auth-task`; Supabase now names the permissions **Auth Config** Read-write + **Project Settings** Read-write, = the old "project admin write"; Supabase docs: "Update auth service config" requires both); production 403 checked; expiry 2026-12-25 23:59:59 (found already extended outside the script, likely the dashboard) -> 2026-12-27 23:59:59 UTC (the 14-day cap; the owner asked for the 28th); list hash 0033970554d9 unchanged; script: only the expiry changed; real sign-in on staging: code request 200 (test code, no SMS), verify 200, session 200, signed out 204. The test number belongs to a bare account with NO profile, not the staging admin (admin last sign-in 2026-11-21). Token to be deleted by the owner after this row |
| Revoked | 2026-12-02 | owner deleted the temporary token; verified: staging 401 + production 401; local file shredded. Next renewal (code expires 2026-12-09) needs a new temporary token, same steps |
| Re-checked | 2026-12-04 | owner reported the temporary token revoked. `.claude/staging-auth-token` is absent (shredded 2026-12-02); no other auth-config token file exists, so there is nothing left to delete and the 401 can't be re-run without the token (it was recorded on 2026-12-02: staging 401 + production 401). The ordinary staging token (`.claude/staging-access-token`, not temporary) is unchanged and still works: staging 200, production 403; kept for staging testing. The staging test code still expires 2026-12-09; renewing it needs a new temporary token. |
