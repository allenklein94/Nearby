# iOS permission texts in the app's languages (Round 6, 2026-12-12)

English = `app.json` (`ios.infoPlist`) + the expo-location / expo-calendar plugin text. Each file here gives the same 7 texts
(9 Info.plist keys) in one language; Expo writes them to `<lang>.lproj/InfoPlist.strings` at build time (`expo.locales`).
iOS shows the prompt in the PHONE's language (not the app's own language setting); `CFBundleAllowMixedLocalizations` lets it.

ALL 10 FILES ARE MACHINE-AUTHORED, AWAITING NATIVE-LANGUAGE REVIEW (never "reviewed" until a native speaker signs off).
Feature names follow the app's own translations (`src/i18n/ui/features.js`: Crossed Paths, Gatherings). `zh-Hans` = the app's
`zh` (Simplified). `fil.json` = copy of `tl.json` (iOS calls Filipino `fil`). `ht` (Haitian Creole) is not an iOS system
language, so iPhones never show it; kept so the set matches the app's 11 languages. A guard (`nativePermissions.test.js`)
keeps every file's keys equal to the English keys.
