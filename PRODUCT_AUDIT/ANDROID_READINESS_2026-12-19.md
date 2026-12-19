# Android: what is ready and what it needs (2026-12-19)

No Android build has ever been made. The JavaScript bundle for Android exports cleanly and is tested with every run; the native app has
never been compiled.

## Ready in the code
- Package name `com.allenklein.nearby`, adaptive icon, target and compile level 36 (Google requires 36 for new apps since 2026-08-31).
- Own Maps key and push file are REQUIRED: a production Android build without `GOOGLE_MAPS_ANDROID_API_KEY` or `GOOGLE_SERVICES_JSON` stops
  with a clear message instead of shipping blank maps or no notifications.
- Contacts are read-only (write permission removed). Google Age Signals is wired to the same rule as Apple's age range.
- Subscription and settings texts name Google on Android.

## What you need to set up, in order

| # | What | Cost | Notes |
|---|---|---|---|
| 1 | Google Play developer account | $25 once | **Choose an ORGANISATION account if you have or can get a D-U-N-S number.** A personal account must run a closed test with 12 people for 14 days in a row before it may publish |
| 2 | Firebase project + Android app `com.allenklein.nearby` -> `google-services.json` | free | saved as the Expo file variable `GOOGLE_SERVICES_JSON`, never in Git |
| 3 | FCM v1 service key uploaded to Expo (`eas credentials -p android`) | free | without it no notification arrives |
| 4 | Second Maps key, restricted to Maps SDK for Android + this package + the signing certificate's fingerprint | within the current free use | the fingerprint exists only after the first build, so the key is restricted right after it |
| 5 | Play products for the subscription + RevenueCat Android app and its public key | free | the Android key is not in the app yet |
| 6 | A real Android phone (mid-range, Android 14 or newer) | a phone | an emulator can't judge push, location in the background or speed |

## Automated checks that can run without a phone
Android bundle export (passes today), app tests, configuration tests. After step 2: a first `preview` build, installed on the phone.

## What the Play review will ask
- **Background location:** a separate declaration, a short video of the feature, and a screen in the app that explains it BEFORE the
  system question. This is the hardest part; Crossed Paths is the only feature that needs it. Easiest first release: Android without
  background location (Crossed Paths works only while the app is open). Your decision when Android starts.
- Data safety form: same answers as Apple's privacy questionnaire (`APP_STORE_SUBMISSION_PACK_2026-12-19.md` section 5).
- Account deletion must also be possible from a web page (Apple doesn't ask for this). Not built: one page with instructions.
- Content rating 18+, dating category rules, login for the reviewer.

## Recommendation
Launch on iPhone first. Start steps 1 and 2 whenever you like, because account approval and (for a personal account) the 14-day test
take calendar time, not work.

Sources: [closed test rule](https://support.google.com/googleplay/android-developer/answer/14151465),
[target level](https://developer.android.com/google/play/requirements/target-sdk).
