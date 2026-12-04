import { secretKey } from '../_shared/supabaseKeys.ts';
// Supabase Edge Function: moderate-photo

import { serveWeb as serve } from '../_shared/serveWeb.ts'; // browser access for the website (webCors.js)
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.43.0';
import jpeg from 'npm:jpeg-js@0.4.4';
import { perceptualHashes } from '../_shared/perceptualHash.js';
import { appVersionRefusal } from '../_shared/appVersion.ts';
import { reportScreeningHealth, awsFailureKind } from '../_shared/screeningHealth.js';
import { memoryVerdict, memoryRequester } from '../_shared/memoryScreening.js';

// 20270443: every Rekognition call reports its health (source 'photo' = the aws_rekognition outage), so an AWS key,
// quota or outage problem alerts admins once instead of silently leaving every new photo unverified. Never changes a verdict.
const reportPhotoHealth = (ok: boolean, kind: string | null = null, status: number | null = null) =>
  reportScreeningHealth({ ok, kind, status, source: 'photo' }, { url: SUPABASE_URL, key: SERVICE_ROLE_KEY });

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE_ROLE_KEY = secretKey()!;
const AWS_ACCESS_KEY_ID = Deno.env.get('AWS_ACCESS_KEY_ID') ?? '';
const AWS_SECRET_ACCESS_KEY = Deno.env.get('AWS_SECRET_ACCESS_KEY') ?? '';
const AWS_REGION = Deno.env.get('AWS_REGION') ?? 'us-east-1';

const NSFW_REJECT_THRESHOLD = 80;
const MINOR_AGE_FLAG_THRESHOLD = 18;

async function sha256Hex(data: Uint8Array | string): Promise<string> {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
  const hashBuffer = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(hashBuffer)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function hmac(key: Uint8Array, message: string): Promise<Uint8Array> {
  const cryptoKey = await crypto.subtle.importKey(
    'raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']
  );
  const signature = await crypto.subtle.sign('HMAC', cryptoKey, new TextEncoder().encode(message));
  return new Uint8Array(signature);
}

function toHex(bytes: Uint8Array): string {
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function getSignatureKey(secretKey: string, dateStamp: string, region: string, service: string): Promise<Uint8Array> {
  const kDate = await hmac(new TextEncoder().encode('AWS4' + secretKey), dateStamp);
  const kRegion = await hmac(kDate, region);
  const kService = await hmac(kRegion, service);
  return await hmac(kService, 'aws4_request');
}

async function callRekognition(action: string, body: Record<string, unknown>) {
  const service = 'rekognition';
  const host = `rekognition.${AWS_REGION}.amazonaws.com`;
  const endpoint = `https://${host}/`;

  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);

  const payload = JSON.stringify(body);
  const payloadHash = await sha256Hex(payload);

  const canonicalHeaders =
    `content-type:application/x-amz-json-1.1\n` +
    `host:${host}\n` +
    `x-amz-date:${amzDate}\n` +
    `x-amz-target:RekognitionService.${action}\n`;
  const signedHeaders = 'content-type;host;x-amz-date;x-amz-target';

  const canonicalRequest = `POST\n/\n\n${canonicalHeaders}\n${signedHeaders}\n${payloadHash}`;

  const credentialScope = `${dateStamp}/${AWS_REGION}/${service}/aws4_request`;
  const stringToSign =
    `AWS4-HMAC-SHA256\n${amzDate}\n${credentialScope}\n${await sha256Hex(canonicalRequest)}`;

  const signingKey = await getSignatureKey(AWS_SECRET_ACCESS_KEY, dateStamp, AWS_REGION, service);
  const signature = toHex(await hmac(signingKey, stringToSign));

  const authorizationHeader =
    `AWS4-HMAC-SHA256 Credential=${AWS_ACCESS_KEY_ID}/${credentialScope}, ` +
    `SignedHeaders=${signedHeaders}, Signature=${signature}`;

  let response: Response;
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-amz-json-1.1',
        'X-Amz-Date': amzDate,
        'X-Amz-Target': `RekognitionService.${action}`,
        Authorization: authorizationHeader,
      },
      body: payload,
    });
  } catch (e) {
    await reportPhotoHealth(false, awsFailureKind({ error: e }));
    throw e;
  }

  const result = await response.json().catch(() => null);
  if (!response.ok || !result) {
    await reportPhotoHealth(false, awsFailureKind({ status: response.status, body: result, keyMissing: !AWS_ACCESS_KEY_ID || !AWS_SECRET_ACCESS_KEY }), response.status);
    throw new Error(`Rekognition ${action} failed: ${JSON.stringify(result)}`);
  }
  await reportPhotoHealth(true);
  return result;
}

serve(async (req) => {
  // Minimum supported app version (20270434): the database's policy decides, before any work (_shared/appVersion.ts).
  const versionRefusal = await appVersionRefusal(req);
  if (versionRefusal) return versionRefusal;
  try {
    const authHeader = req.headers.get('Authorization');
    if (!authHeader) {
      return new Response(JSON.stringify({ error: 'Missing auth' }), { status: 401 });
    }

    const supabaseAuth = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);
    const token = authHeader.replace('Bearer ', '');
    // deno-lint-ignore no-explicit-any
    let body: any = null;
    try {
      body = await req.json();
    } catch {
      // No body sent — that's fine, means "moderate the current primary photo."
    }
    // 20270444 (M7): a gathering memory photo, asked for by its poster or by the retry worker (service key).
    if (typeof body?.memoryStoryId === 'string' && body.memoryStoryId) {
      return await screenMemory(supabaseAuth, token, body);
    }
    const { data: userData, error: userError } = await supabaseAuth.auth.getUser(token);
    if (userError || !userData?.user) {
      return new Response(JSON.stringify({ error: 'Invalid session' }), { status: 401 });
    }
    const userId = userData.user.id;

    const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);

    if (!AWS_ACCESS_KEY_ID || !AWS_SECRET_ACCESS_KEY) {
      return new Response(
        JSON.stringify({ error: 'AWS credentials not configured.' }),
        { status: 500 }
      );
    }

    const extraPhotoId: string | null = body?.extraPhotoId ?? null;

    let resolvedPath: string | null = null;

    if (extraPhotoId) {
      const { data: photoRow, error: photoRowError } = await admin
        .from('profile_photos')
        .select('photo_url, user_id')
        .eq('id', extraPhotoId)
        .single();

      if (photoRowError || !photoRow || photoRow.user_id !== userId) {
        return new Response(JSON.stringify({ error: 'Photo not found or not owned by this user' }), { status: 404 });
      }
    }

    // The exact file version being screened (owner, 2026-10-28): its path AND storage object id, read BEFORE the
    // download. The verdict is recorded only for that object (record_photo_screening), so a photo replaced or re-uploaded
    // while this runs is never approved by this result.
    const { data: targetRows, error: targetError } = await admin.rpc('photo_screening_target', {
      p_user: userId,
      p_extra: extraPhotoId,
    });
    const target = Array.isArray(targetRows) ? targetRows[0] : targetRows;
    if (targetError || !target?.path || !target?.object_id) {
      return new Response(JSON.stringify({ error: extraPhotoId ? 'Photo not found or not owned by this user' : 'No primary photo found for this user' }), { status: 404 });
    }
    resolvedPath = target.path;
    const screenedObjectId: string = target.object_id;

    const { data: fileData, error: downloadError } = await admin.storage
      .from('profile-photos')
      .download(resolvedPath!);

    if (downloadError || !fileData) {
      return new Response(JSON.stringify({ error: 'Could not access uploaded photo' }), { status: 400 });
    }

    const imageBytes = new Uint8Array(await fileData.arrayBuffer());

    // I1 (20270357): SHA-256 of these exact bytes, recorded for this storage object before screening so it is kept even
    // if screening fails. Only for admin duplicate review; never sent anywhere else. Before 20270357 the function doesn't
    // exist and this is skipped.
    try {
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', imageBytes));
      const sha256 = Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
      const { error: fpError } = await admin.rpc('record_photo_fingerprint', {
        p_user: userId,
        p_object_id: screenedObjectId,
        p_sha256: sha256,
      });
      if (fpError && fpError.code !== 'PGRST202') console.error('moderate-photo fingerprint not recorded:', fpError.message);
    } catch (fpErr) {
      console.error('moderate-photo fingerprint failed:', fpErr);
    }

    // 20270368: perceptual hashes of the same bytes (whole, centre 90%, centre 80%, each also mirrored) for admin near-duplicate review.
    // JPEG only (the app always uploads JPEG); anything else, or a file that can't be decoded, gets no hash and exact
    // matching still applies. Never sent anywhere else; never affects screening. Before 20270368 the function doesn't
    // exist and this is skipped.
    try {
      if (imageBytes.length > 2 && imageBytes[0] === 0xff && imageBytes[1] === 0xd8) {
        const pixels = jpeg.decode(imageBytes, { useTArray: true, formatAsRGBA: true, maxResolutionInMP: 40, maxMemoryUsageInMB: 256 });
        const hashes = perceptualHashes(pixels);
        if (hashes.length) {
          const { error: phError } = await admin.rpc('record_photo_perceptual_hashes', {
            p_user: userId,
            p_object_id: screenedObjectId,
            p_hashes: hashes,
          });
          if (phError && phError.code !== 'PGRST202') console.error('moderate-photo similarity hashes not recorded:', phError.message);
        }
      }
    } catch (phErr) {
      console.error('moderate-photo similarity hashes failed:', phErr);
    }

    let binaryString = '';
    for (let i = 0; i < imageBytes.length; i++) {
      binaryString += String.fromCharCode(imageBytes[i]);
    }
    const imageBase64 = btoa(binaryString);

    const moderationResult = await callRekognition('DetectModerationLabels', {
      Image: { Bytes: imageBase64 },
      MinConfidence: 50,
    });

    const flaggedLabels = (moderationResult.ModerationLabels ?? []).filter(
      (label: { Confidence?: number }) => (label.Confidence ?? 0) >= NSFW_REJECT_THRESHOLD
    );
    const failedModeration = flaggedLabels.length > 0;

    // Critical: age-detection failures must fail CLOSED, not open.
    // Previously, if this specific check errored (network blip,
    // etc.), possibleMinorFlag silently stayed false and the photo
    // could still be marked "verified" — meaning the one check most
    // directly tied to child safety could fail to run at all
    // without anyone knowing. Now, a failure here blocks
    // verification entirely rather than defaulting to "safe."
    let possibleMinorFlag = false;
    let ageCheckSucceeded = false;
    try {
      const facesResult = await callRekognition('DetectFaces', {
        Image: { Bytes: imageBase64 },
        Attributes: ['AGE_RANGE'],
      });
      ageCheckSucceeded = true;
      for (const face of facesResult.FaceDetails ?? []) {
        if ((face.AgeRange?.Low ?? 99) < MINOR_AGE_FLAG_THRESHOLD) {
          possibleMinorFlag = true;
        }
      }
    } catch (faceErr) {
      console.error('MODERATION_FAIL_CLOSED moderate-photo age check failed:', faceErr);
    }

    const isSafe = !failedModeration && !possibleMinorFlag && ageCheckSucceeded;

    const { data: applied, error: recordError } = await admin.rpc('record_photo_screening', {
      p_user: userId,
      p_extra: extraPhotoId,
      p_path: resolvedPath,
      p_object_id: screenedObjectId,
      p_safe: isSafe,
    });
    if (recordError) throw recordError;

    if (!isSafe) {
      await admin.from('reports').insert({
        reporter_id: userId,
        reported_id: userId,
        reason: possibleMinorFlag
          ? 'Automated: possible minor detected in profile photo'
          : !ageCheckSucceeded
            ? 'Automated: age-verification check failed to complete, treated as unverified'
            : 'Automated: photo failed content moderation',
        details: JSON.stringify({ flaggedLabels, possibleMinorFlag, ageCheckSucceeded, extraPhotoId }),
      });
    }

    return new Response(JSON.stringify({ ok: true, verified: applied === true, stale: isSafe && applied !== true }), {
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (err) {
    console.error('moderate-photo error:', err);
    return new Response(JSON.stringify({ error: String(err) }), { status: 500 });
  }
});

// ---- gathering memory photos (20270444, M7) ----
// Reads the exact stored object first, screens those bytes, records the verdict only for that object. Anything that
// can't complete (AWS keys missing, a Rekognition error, the file unreadable for a moment) leaves the memory pending and
// schedules a retry: it is never shared and never refused because of an outage.
const jsonResponse = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { 'Content-Type': 'application/json' } });

// deno-lint-ignore no-explicit-any
async function screenMemory(admin: any, token: string, body: any): Promise<Response> {
  const storyId: string = body.memoryStoryId;
  let userId: string | null = null;
  if (!(body?.worker === true && token === SERVICE_ROLE_KEY)) {
    const { data: userData, error: userError } = await admin.auth.getUser(token);
    if (userError || !userData?.user) return jsonResponse({ error: 'Invalid session' }, 401);
    userId = userData.user.id;
  }
  const { data: rows, error: targetError } = await admin.rpc('memory_screening_target', { p_story: storyId });
  const target = Array.isArray(rows) ? rows[0] : rows;
  if (targetError) {
    if (targetError.code === 'PGRST202') return jsonResponse({ error: 'not_installed' }, 404);
    return jsonResponse({ error: 'Could not read this memory right now.', unavailable: true }, 503);
  }
  const who = memoryRequester({ token, serviceKey: SERVICE_ROLE_KEY, worker: body?.worker, userId, posterId: target?.user_id });
  if (!target?.story_id || !who) return jsonResponse({ error: 'Memory not found' }, 404);
  if (target.status !== 'pending') return jsonResponse({ ok: true, status: target.status });

  const retryLater = async (kind: string) => {
    await admin.rpc('fail_memory_screening', { p_story: storyId, p_kind: kind });
    return jsonResponse({ ok: false, status: 'pending', unavailable: true }, 503);
  };
  if (!target.object_id) return await retryLater('file_missing');
  if (target.media_type !== 'image') return await retryLater('not_an_image');  // 20270390 refuses memory videos anyway
  if (!AWS_ACCESS_KEY_ID || !AWS_SECRET_ACCESS_KEY) {
    await reportPhotoHealth(false, 'key_missing', null);
    return await retryLater('key_missing');
  }

  const { data: fileData, error: downloadError } = await admin.storage.from('stories').download(target.media_path);
  if (downloadError || !fileData) return await retryLater('download_failed');
  const imageBytes = new Uint8Array(await fileData.arrayBuffer());
  let binaryString = '';
  for (let i = 0; i < imageBytes.length; i++) binaryString += String.fromCharCode(imageBytes[i]);
  const imageBase64 = btoa(binaryString);

  // deno-lint-ignore no-explicit-any
  let labels: any[] | null = null;
  // deno-lint-ignore no-explicit-any
  let faces: any[] | null = null;
  try {
    const m = await callRekognition('DetectModerationLabels', { Image: { Bytes: imageBase64 }, MinConfidence: 50 });
    labels = m.ModerationLabels ?? [];
    const f = await callRekognition('DetectFaces', { Image: { Bytes: imageBase64 }, Attributes: ['AGE_RANGE'] });
    faces = f.FaceDetails ?? [];
  } catch (err) {
    console.error('MODERATION_FAIL_CLOSED moderate-photo memory check failed:', err);
  }
  const verdict = memoryVerdict(labels, faces);
  if (!verdict.decided) return await retryLater('provider_error');

  const { data: applied, error: recordError } = await admin.rpc('record_memory_screening', {
    p_story: storyId, p_object_id: target.object_id, p_object_version: target.object_version, p_safe: verdict.safe,
  });
  if (recordError) return await retryLater('record_failed');
  if (applied === 'refused') {
    await admin.from('reports').insert({
      reporter_id: target.user_id,
      reported_id: target.user_id,
      // 20270370's codes (the photo ones); details name the memory so an admin can open it (admin_decide_memory_photo)
      reason: verdict.reason === 'possible_minor' ? 'auto_possible_minor' : 'auto_photo_failed',
      details: JSON.stringify({ memoryStoryId: storyId, labels: verdict.labels ?? [], reason: verdict.reason }),
    });
  }
  return jsonResponse({ ok: true, status: applied });
}
