# Private app repository + public website repository (F8)

PREPARED AND REHEARSED LOCALLY. Nothing pushed, renamed, created or made private. Every step in section 4 needs your approval.

## 1. The one thing that decides the order

Everything outside (the app on your iPhone, invite links, the legal pages, the business website) points at
`https://allenklein94.github.io/Nearby/...`. That address belongs to **whichever repository is called `Nearby`**. GitHub unpublishes a
free account's Pages site the moment its repository becomes private, and it does not redirect site addresses after a rename.

So the names swap: the app's repository becomes **`nearby-app`** (private), and a new, small, public repository takes the name
**`Nearby`**. The old addresses then keep working, before and after the domain move.

## 2. Rehearsal result (2026-12-19)

- `scripts/infra/public-site.js build origin/main`: 44 files, 14 MB; no credential, no internal name, every local link resolves.
- `compare-live`: 43 of 43 compared files identical to what is served today (developer comments removed on purpose).
- A fresh one-commit repository made from it is clean and complete. It carries **no history** of the app.
- Not rehearsed, because it needs GitHub changes: the rename, Pages on the new repository, and the HTTPS certificate. The same Pages
  steps were proven on a throwaway repository on 2026-12-14.

## 3. What breaks if nobody prepares for it

| Thing | Effect when private on GitHub Free | Preparation |
|---|---|---|
| Website | unpublished | the new `Nearby` repository publishes first thing after the rename; a gap of some minutes |
| Git address in this codespace | the old address would point at the WEBSITE repository after the swap: a push would go to the wrong, public place | change the address to `nearby-app` **before** the new `Nearby` exists; a push guard refuses any other address |
| Protected environment for the staging sign-in token | environment secrets don't exist for private repositories on Free | renew the code by hand every two weeks, or GitHub Pro ($4 a month at last check; price to confirm) |
| Scheduled checks | public = free; private = a monthly free allowance, each run rounded up to a minute | move the heartbeat to the Cloudflare Worker first (tracker B3), then GitHub's copy to once an hour |
| Workflows that check the repository's name | stop running | change `allenklein94/Nearby` to the new name in the workflows, same commit |
| `docs/` edits in the app repository | would no longer publish anything | publishing becomes: build the tree, compare, push to the website repository, each with your approval |
| Codespace, Expo, Supabase | not connected to the repository's name | codespace: restart once; check the token still reaches both |

Making it private does not recall what was public since the start: anyone may have copied it. So the split reduces what strangers
read from now on; **exposed credentials are fixed only by replacing them** (section 5).

## 4. Steps on the day (about 30 minutes; rollback after each)

Not on the day of the key rotation. Best in the same session as the domain move, **before** it.

| # | Who | Step | Check | Undo |
|---|---|---|---|---|
| 1 | Claude | build the tree from `main`, compare with the live site | 0 differences | nothing to undo |
| 2 | owner | GitHub > Nearby > Settings > rename to `nearby-app` (site goes down) | page opens under the new name | rename back |
| 3 | Claude | set this codespace's Git address to `nearby-app`; verify with a read | address shown, branches read | set back |
| 4 | owner | create a new **public** repository `Nearby`, empty; add a website-only token (contents + pages, that repository, 1 day) | empty repository | delete it, rename back |
| 5 | Claude | push the one-commit tree; switch on Pages from `main`, root folder | every file compared with step 1 | step 2 undone |
| 6 | both | open invite, guest, business, privacy and terms pages on the phone and a computer | all open | step 2 undone |
| 7 | owner | `nearby-app` > Settings > change visibility > **private** | signed out: "404" for the app, website still opens | make public again |
| 8 | Claude | workflows' name + schedule, remove `docs/` publishing from the routine, update the credential list | a manual run passes | revert the commit |

If step 5 fails, renaming back (after deleting the new repository) restores today's state.

## 5. Credentials in the public history

See section 6: none found. Already known and handled: the old database signing key (revoked
2026-10-28), the old all-projects token (never committed; revoked 2026-12-14), the production secret key (never committed; rotation planned).

## 6. Scan result

**No private credential was ever committed.** Scanned 2026-12-19: every distinct line (580,194) of all 18,445 text file versions in every
branch, with gitleaks 8.21.2 and our own patterns for 13 kinds of key; the two zip files were opened and checked too. Values were masked.

| Found | Verdict |
|---|---|
| Supabase publishable keys, PostHog project key, GIPHY app key | meant to be inside an app; not secret. GIPHY's can be used up by strangers: replace it at GIPHY if its limits are ever hit |
| one old-style Supabase key in `docs/track.html`, role `anon` (public role) | old-style keys have been switched off since 2026-07-23 |
| `sb_secret_…`, `re_…`, `AIza…`, passwords in test scripts | invented test values |
| 24 checksums in a category document, 39 hits in website bundles | not keys |

Also public today: 0 forks, 0 releases, 0 stored workflow files, 0 issues, no wiki. 104 branches are public, including unfinished security
work and these audit documents. One of your personal addresses is in the code or documents, and Git itself shows your commit address on every commit.

Not covered: third-party code in `node_modules` (committed by mistake for a day in July, 6 commits); pictures; GitHub's own secret alerts and visitor
numbers (this codespace's token may not read them: GitHub > Nearby > Security, and > Insights > Traffic > "Git clones").
The keys stored in this codespace were not compared one by one with the history; the pattern scan would have shown their formats.
