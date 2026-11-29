# Public logo bucket: real CDN cache behaviour (staging, 2026-11-29)

Project: nearby-staging (hxsioiiulubavhogzipo, Free plan, same CDN tier as production). Bucket `business-logos` (public).
Test image: an 8x8 generated PNG at `cdn-test-<epoch>/logo.png`, uploaded with the service key, removed after each run;
0 test objects left (checked with a storage.objects query). Script: `scripts/staging/cdn-cache-move-test.sh` (refuses any
URL that is not staging). Production was not touched.

| Run | Upload cache-control | Removal | Edge after removal |
|---|---|---|---|
| 1 | none sent (stored `no-cache`) | delete | HIT (200) at +0/+5/+15/+30 s; 400 BYPASS from +60 s |
| 2 | `max-age=3600` (= supabase-js default, what builds 87/88 send) | delete | HIT at +0/+30 s; 400 BYPASS from +60 s |
| 3 | `max-age=3600` | cross-bucket move to a private bucket (as 0446's quarantine does) | HIT at +0..+45 s; 400 BYPASS from +60 s |

Also seen: a `?x=1` query variant was a HIT on the same entry (the cache key ignores the query string), so a query string
neither bypasses nor busts the cache.

## What this means for builds 87/88 logo uploads (0446 quarantine)
- Supabase's edge purges a removed object within about 60 s whether it is deleted or moved, regardless of max-age.
- Anyone who fetched the file during that window gets `public, max-age=3600`, so their browser or any proxy in between may
  keep the copy for up to an hour. Nothing server-side can recall those copies.
- Residual window with 0446 alone = seconds to the move + up to ~60 s at the edge + up to 1 h in a fetcher's own cache.
  Only 0442 (no client write to the public bucket at all, needs build 89) closes it. Confirms the owner's gate: build 89 +
  0442 before public launch; the 0446 window is never accepted as the permanent answer.
