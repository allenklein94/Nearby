# iPhone checks: Set as Main Photo, Dating Browse, Manage Subscription (owner, 2026-12-05)

Production database: 0349 (0348 + 0349 live since 2026-11-29). Use **Build 89** from TestFlight if it shows as available
(TestFlight app > Nearby > Build 89 > Install); otherwise Build 87 (already installed) is fine for all three: the server
fixes they depend on are live. Write down which build you used (Profile > Settings, bottom: version line), the iOS
version, and Light or Dark mode.

Result codes: PASS / FAIL / USABILITY (works but confusing) / SETUP-BLOCKED (couldn't set it up; never a failure).
Nothing here spends money: an in-app purchase on a TestFlight build is a free sandbox purchase, but don't buy anyway.

## A. Set as Main Photo (device finding 20; the server half passed 32/32 on 2026-11-29)

You need at least one photo under **More Photos** that is NOT marked "Pending" (a pending photo is still being checked).

1. Open the **Profile** tab. Scroll to **More Photos**.
2. If there's no extra photo, tap **+**, pick any photo of yourself, and wait until its "Pending" label disappears
   (pull down on Profile to refresh; screening can take a few seconds to a minute). Still pending after 5 minutes =
   SETUP-BLOCKED (note it), not a failure of this test.
3. Note which photo is your main photo now (the big one at the top).
4. **Press and hold** the extra photo. Expected: a "Photo options" sheet with **Set as Main Photo**, **Remove**, **Cancel**.
5. Tap **Set as Main Photo**. Expected within a few seconds, with no error message:
   - the photo you held is now the big main photo;
   - your previous main photo now sits under More Photos.
6. Leave Profile (go to Home), come back to Profile. Expected: the swap is still there.
7. Force-quit the app, open it again, go to Profile. Expected: still swapped.
8. Swap back (press and hold the old main photo under More Photos > Set as Main Photo). Expected: original order restored.
9. Optional: on Discover > People, or anywhere your face shows, the main photo is the new one.

FAIL if: an error appears ("couldn't complete that"), the swap reverts on its own, or a photo disappears.
If it fails: screenshot the screen + note the time (to the minute); I can read the server log for that minute.

## B. Dating Browse (device finding 19; fixed on the server by 0348)

What to expect: **production has 4 profiles and none is opted into Dating** (read-only check, 2026-12-05). So Browse
cannot show a card yet; this test checks that it says so honestly instead of erroring or spinning forever.

1. Discover tab > **People** > **Dating**.
2. If it asks you to turn on Dating ("What are you looking for?"), note the wording. To test Browse you must opt in:
   choose an option that includes Dating. **This makes your own account discoverable in Dating** (to others who also
   opted in: today nobody). Turn it back off at the end (step 7) if you don't want it.
3. Choose **Browse** (not Crossed Paths). Expected within ~5 seconds: an empty state that says nobody matches yet /
   nobody nearby yet, with a next step. NOT expected: an endless spinner, a blank screen, or "Couldn't load".
4. Pull down to refresh. Expected: still Browse (not switched to Crossed Paths), same honest empty state.
5. Tap **Crossed Paths**. Expected: its own honest empty state (nobody you've crossed paths with).
6. Turn on Airplane Mode, pull down to refresh in Browse. Expected: "Couldn't load" + **Try Again** (NOT the "nobody
   yet" message: that would be the exact bug the failed-read fixes target). Turn Airplane Mode off, tap Try Again:
   back to the empty state. (Build 89 and later; on Build 87 note what you see.)
7. Undo step 2 if you opted in only for the test (Profile > Edit Profile > What are you looking for?).

A card appearing needs a second account opted into Dating within your age/distance preferences (e.g. the applereview
account on another phone). That is optional and not part of this pass; say if you want a seeded test person instead
(the phone-session seed has test people, needs its own approval).

## C. Manage Subscription (device finding 22)

1. Profile tab > gear icon (Settings) > tap **💳 Manage Subscription**. Expected: it opens IN PLACE under the row (no new
   screen), shows a loader briefly, then ONE of:
   - **Free plan** card with **Upgrade to Premium** + **Restore Purchases** (expected for your account), or
   - **Subscription status unavailable** ("This device/build can't reach the store…"): means the store connection
     isn't set up in this build; record it (SETUP-BLOCKED, not a failure).
   NOT expected: a spinner that never ends.
2. Tap **Restore Purchases**. Expected: "Nothing to restore" (you have no subscription). Any other message: screenshot.
3. Tap **Upgrade to Premium**. Expected: the plan screen opens with prices. **Do not buy.** Close it (Back / ✕).
   Expected: you return to Settings with the section still open.
4. Tap **💳 Manage Subscription** again. Expected: the section closes.
5. Turn on Airplane Mode, open the section again. Expected: either "Subscription status unavailable" (the store
   couldn't be asked) or your last known plan (Apple's store may answer from its cache). NOT expected: a spinner that
   never ends. Turn Airplane Mode off.

## Report back
For each of A, B, C: result code, build number, and one line on anything that felt confusing. Screenshots only for
failures. These three close device findings 19, 20 and 22 in `BUILD87_DEVICE_FINDINGS_2026-11-27.md`.
