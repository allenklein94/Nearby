// What is built but switched off for launch (owner decisions). One place; turning one on needs a new build.
// spotify (owner F10, 2026-12-19): no way into connecting Spotify, Music Mode, profile music or the shared playlist (which can
// only be filled through a connected Spotify account). Before turning it on: token refresh + storage fully server-side
// (owner, 2026-10-27), Spotify's own app approval, and the Privacy Policy's Spotify paragraph published.
export const LAUNCH_FEATURES = Object.freeze({ spotify: false });
