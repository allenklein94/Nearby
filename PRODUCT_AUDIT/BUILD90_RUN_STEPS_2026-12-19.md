# Build 90: when and how to run it (2026-12-19)

Source: branch `post-b89/website-fixes`. App code: 29fdbfa35 (later commits are documents only). Test results: section 5.

## 1. When

**As soon as you have done section 2. It does not depend on tonight's key rotation** and does not touch production: a build only
makes a file and puts it on TestFlight. Build 90 was run against the database production has today (0349) and against every later
step up to 0477: 15 of 15 checks at each of 23 points. It also does not need Anthropic credit, the Privacy Policy or any migration.

One thing to avoid: starting it in the same hour as the rotation, so that two changes are never looked at together.

What you lose by waiting: Build 89 still crashes on Discover as soon as one gathering exists nearby, and still sends the place hidden
inside some photos and videos.

## 2. Before you start (5 minutes, once)

**2a. Switch on "Declared Age Range" for the app at Apple.** Expo's build tool switches on the abilities it knows; it does not know
this one and skips it silently (read in the tool's own code, version 28.5.0). Apple's help pages don't list it either, so the box may or
may not be there:

1. developer.apple.com > Account > **Certificates, Identifiers & Profiles** > **Identifiers**.
2. Open `com.allenklein.nearby`. In **Capabilities**, look for **Declared Age Range**.
3. **It is there:** tick it, **Save**, confirm. Apple then marks the old signing profile invalid, which is expected.
   Continue with 3, command A.
4. **It is not there:** change nothing. Use command B. The app is the same except that it doesn't ask Apple for the age range; the
   typed birthdate and the server's 18+ rule decide, as on every iPhone below iOS 26. We then ask Apple how to get it.

**2b. Optional but recommended: the support address.** Build 90 still contains no support address, so a suspended or locked-out person
sees no way to write to you. It is left out on purpose until you confirm the mailbox works: send a mail from another address to
`support@thisisnearby.com`, answer it, check the answer arrives. Then tell Claude "support address works" BEFORE the build; it is a
two-word change. After the build it needs another build.

## 3. Run it (your terminal, in the codespace)

```
cd /workspaces/.nearby-verify/wt-p3 && git status --short && git log --oneline -1
```
Expected: no files listed, and the branch's newest commit.

```
npx eas-cli build:version:get -p ios
```
Expected: `89`. (The next build then becomes 90. Anything else: stop and tell Claude.)

Command A (the box was there):
```
npx eas-cli build -p ios --profile production
```
Command B (the box was not there):
```
npx eas-cli build -p ios --profile production-no-age-range
```
Questions it may ask: "Do you want to log in to your Apple account?" **Yes** (needed this time, so that it can make a new signing
profile). "Generate a new Apple Provisioning Profile?" **Yes**. Never create a new distribution certificate; keep the existing one.

Build 87 and 89 took 5 to 7 minutes each, after a short wait.

If command A fails with "Provisioning profile … doesn't include the com.apple.developer.declared-age-range entitlement": Apple didn't
hand the ability to the profile. Run command B. The failed try uses up number 90; the good build is then 91. That is fine.

## 4. Send it to TestFlight (your own testing only)

```
npx eas-cli submit -p ios --profile production --latest
```
Internal testers only. Do NOT press "Submit for Review" in App Store Connect.

Then tell Claude "build 90 is on TestFlight" and start session 1 of `TEST_SEQUENCE_2026-12-19.md`.

## 5. What is in it, and what was checked

New since Build 89: the Discover crash fix; place, camera and time removed from photos and videos before upload on all seven upload
paths; Back on Edit Profile; honest "couldn't load" notices; new Home tiles and People header; 24 cover pictures inside the app (no
more Unsplash); clearer permission texts, no Bluetooth; sign-out wipes the phone's copy and the analytics id; analytics sends only a
short fixed list; Spotify hidden; age question at sign-up; subscription screen with period, renewal text, Terms and Privacy.

| Check | Result |
|---|---|
| App tests (at bdb896467) | 9,530 of 9,530 pass; the one later change (fallback build profile) ran its own 80 configuration and age tests |
| Database journeys | 1,858 of 1,858 pass |
| Works with today's and later databases | 15 of 15 at 23 points (run at 694208288; the app changes since are the subscription screen and the module version, no server calls) |
| iPhone bundle | exports cleanly |
| Android + website bundles, website browser checks | still running when this was written: read `/workspaces/.nearby-verify/v680/progress` |
| Compiled for a real iPhone | **NOT YET: your build is the first time the age-range module and these native settings are compiled** |
| Seen on a phone | NOT YET |

Found and fixed while preparing: the age-range module version 0.2.21 is made for the NEXT Expo version and dropped a line the current
one needs, so the build could have failed. Now pinned to 0.2.1, whose own notes say "fix compilation on sdk-54 projects".

Not in Build 90, on purpose: the new web address `thisisnearby.com` inside the app (after the domain move), Spotify, paid placements,
card payments (test mode only).
