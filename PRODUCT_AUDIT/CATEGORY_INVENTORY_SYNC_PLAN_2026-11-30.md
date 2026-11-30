# Production category code-inventory sync: plan (2026-11-30, read-only, nothing written)

`category_code_dependencies` on production records which files use which category tag (so a taxonomy change knows what code
it breaks). The Build 89 candidate changes 4 rows. `plan` was run read-only against production
(`node scripts/taxonomy/sync-code-dependencies.js plan`, a SELECT only):

| Change | Tag | File | Consumer | Occurrences |
|---|---|---|---|---|
| new | Concerts | src/constants/onboardingInterests.js | quick_picks | 1 |
| new | Foodie | src/constants/onboardingInterests.js | quick_picks | 1 |
| changed | HVAC | docs/business.html | static_signup_export | 7 -> 10 (0450's "fix my AC" phrases) |
| changed | Nightlife | src/constants/onboardingInterests.js | quick_picks | 1 -> 2 |

No category is added, renamed or removed; production's taxonomy rows (1,584, repaired 2026-11-27) are untouched by this sync.

## When and how (owner approval, after the merge)
1. The script refuses unless HEAD == origin/main and the tree is clean, so it runs only AFTER the candidate is merged into main.
   Note: `docs/business.html` is one of the counted files; it is HELD at main's version in the merge (publishing = Pages), so
   the HVAC row will read 7 until the business page is published. Run the sync after that publish, or accept HVAC 7 now and
   re-sync after.
2. `SUPABASE_ACCESS_TOKEN=... node scripts/taxonomy/sync-code-dependencies.js plan` on main -> prints the difference + code
   (the code binds the exact difference and the commit; the one above, `taxonomy-sync:af13ccb3...`, is NOT valid: it was
   printed on an unmerged, uncommitted tree).
3. Owner approves that code -> `NEARBY_TAXONOMY_SYNC_APPROVAL=<code> node scripts/taxonomy/sync-code-dependencies.js`.
4. Verify: rerun `plan` = 0 differences.
Rollback: re-run the sync from the previous main commit (same gate). Risk: none to users (the table is read only by the
taxonomy change preview).
