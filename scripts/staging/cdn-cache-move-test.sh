#!/bin/bash
# Staging-only CDN cache test for the public business-logos bucket. Never production.
set -u
S=/workspaces/Nearby/.claude/staging.json
URL=$(python3 -c "import json;print(json.load(open('$S'))['url'])"); KEY=$(python3 -c "import json;print(json.load(open('$S'))['secretKey'])")
case "$URL" in *hxsioiiulubavhogzipo*) ;; *) echo "not staging"; exit 1;; esac
P="cdn-test-$(date +%s)/logo.png"
H=(-H "apikey: $KEY" -H "Authorization: Bearer $KEY")
pub="$URL/storage/v1/object/public/business-logos/$P"
hdr(){ curl -s -o /dev/null -D - "$1" | grep -i -E "^(HTTP|cf-cache-status|age|cache-control|x-served-by)" | tr -d '\r' | tr '\n' ' '; echo; }
echo "upload:"; curl -s "${H[@]}" -H "Content-Type: image/png" -H "x-upsert: false" -H "cache-control: max-age=3600" --data-binary @a.png "$URL/storage/v1/object/business-logos/$P"; echo
for i in 1 2 3; do echo "fetch $i: $(hdr "$pub")"; sleep 2; done
echo "fetch w/ query: $(hdr "$pub?x=1")"
echo "move to a private bucket (as the quarantine does):"; curl -s -X POST "${H[@]}" -H "Content-Type: application/json" -d "{\"bucketId\":\"business-logos\",\"sourceKey\":\"$P\",\"destinationBucket\":\"business-offer-media\",\"destinationKey\":\"$P\"}" "$URL/storage/v1/object/move"; echo
for t in 0 15 15 15 15 30 60; do sleep $t; echo "after +${t}s: $(hdr "$pub")"; done

echo "cleanup:"; curl -s -X DELETE "${H[@]}" "$URL/storage/v1/object/business-offer-media/$P"; echo
