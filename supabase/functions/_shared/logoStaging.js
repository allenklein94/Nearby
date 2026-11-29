// Business logos: unscreened bytes never sit in a public bucket (owner, 2026-11-29; 20270441 / 20270442).
// Pure: storage is injected, so the same code runs in screen-business-content, publish-business-logo and Jest.
//
// The logo's public address stays the one shape every reader already uses (builds 87 / 88, the website,
// get_screened_business_logos): `${SUPABASE_URL}/storage/v1/object/public/business-logos/<partner id>/<file>`.
// A new build uploads to the PRIVATE bucket business-logo-uploads at the SAME path and sends that public address. The server:
//   1. reads the bytes from the private bucket (a build <= 88 that uploaded straight to the public bucket: read from there),
//   2. classifies exactly those bytes (the caller does this, with the SHA-256 computed here),
//   3. only when they are approved, writes the same bytes into the public bucket, and refuses if a different file is
//      already at that address (never overwrites, never publishes bytes that weren't classified).

export const LOGO_PUBLIC_BUCKET = 'business-logos';
export const LOGO_UPLOAD_BUCKET = 'business-logo-uploads';
export const MAX_LOGO_BYTES = 5 * 1024 * 1024;
export const LOGO_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];

const PUBLIC_PREFIX = '/storage/v1/object/public/business-logos/';

// The path inside the bucket a logo address names, only when it is this business's own folder and a plain file name.
export function logoPathFromUrl(supabaseUrl, partnerId, logoUrl) {
  if (typeof logoUrl !== 'string' || !supabaseUrl || !partnerId) return null;
  const prefix = `${String(supabaseUrl).replace(/\/+$/, '')}${PUBLIC_PREFIX}`;
  if (!logoUrl.startsWith(prefix)) return null;
  const path = logoUrl.slice(prefix.length);
  const [folder, file, ...rest] = path.split('/');
  if (folder !== String(partnerId) || !file || rest.length > 0) return null;
  if (!/^[A-Za-z0-9._-]{1,120}$/.test(file) || file.startsWith('.')) return null;
  return path;
}

export async function sha256Hex(bytes, subtle) {
  const digest = await subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

const READ_ERROR = "We couldn't read that logo image. Try a different file.";

function checkBytes(bytes, contentType) {
  if (!bytes || bytes.byteLength === 0) return { error: READ_ERROR };
  if (!LOGO_TYPES.includes(contentType)) return { error: "That logo image type isn't supported — use a JPEG, PNG, GIF, or WebP." };
  if (bytes.byteLength > MAX_LOGO_BYTES) return { error: 'That logo image is too large (max 5MB) — try a smaller file.' };
  return null;
}

// deps.download(bucket, path) -> { bytes: Uint8Array, contentType } | null (missing) ; throws on a storage failure.
// deps.remove(bucket, path) ; throws on a storage failure.
// Result: { bytes, contentType, sha256, staged: true, moved } | { error } (input problem) | { service: true } (retry).
// A build <= 88 uploads straight into the PUBLIC bucket (still allowed until 20270442). Such a file is moved into the private
// bucket and removed from the public one BEFORE it is classified, so from here on it is handled exactly like a new build's
// upload: public again only once approved (publishLogo / publishApprovedLogo), never while held, refused, or while the
// classifier is down. The move is refused (nothing classified) if the public copy can't be removed.
export async function readLogo(deps, path) {
  let found;
  let moved = false;
  try {
    found = await deps.download(LOGO_UPLOAD_BUCKET, path);
    if (!found) {
      found = await deps.download(LOGO_PUBLIC_BUCKET, path);
      // 20270446: the quarantine worker may have moved it between those two reads: then it is in the private bucket now.
      if (!found) found = await deps.download(LOGO_UPLOAD_BUCKET, path);
      else {
        const contentType = String(found.contentType || '').split(';')[0].trim();
        const bad = checkBytes(found.bytes, contentType);
        if (bad) {
          await deps.remove(LOGO_PUBLIC_BUCKET, path); // an unusable public upload never stays reachable either
          return bad;
        }
        const put = await deps.upload(LOGO_UPLOAD_BUCKET, path, found.bytes, contentType);
        if (put === 'exists') {
          const staged = await deps.download(LOGO_UPLOAD_BUCKET, path);
          const same = staged && (await sha256Hex(staged.bytes, deps.subtle)) === (await sha256Hex(found.bytes, deps.subtle));
          if (!same) {
            await deps.remove(LOGO_PUBLIC_BUCKET, path); // audit 2026-11-29: the unscreened public copy never stays reachable
            return { error: 'This logo changed while it was being checked. Upload it again.' };
          }
        }
        await deps.remove(LOGO_PUBLIC_BUCKET, path);
        moved = true;
      }
    }
  } catch (_e) {
    return { service: true };
  }
  if (!found) return { error: READ_ERROR };
  const contentType = String(found.contentType || '').split(';')[0].trim();
  const bad = checkBytes(found.bytes, contentType);
  if (bad) return bad;
  return { bytes: found.bytes, contentType, sha256: await sha256Hex(found.bytes, deps.subtle), staged: true, moved };
}

// Writes approved bytes to the public address. deps.upload(bucket, path, bytes, contentType) -> 'ok' | 'exists' ; throws on
// failure. An existing public file counts only if it is byte-identical (a retry, or a build <= 88 upload that was the file
// classified); anything else is refused so a different file can never be published under an approved address.
// Result: { ok: true } | { service: true } | { error, code: 'logo_mismatch' }.
export async function publishLogo(deps, path, bytes, contentType, expectedSha) {
  try {
    const sha = await sha256Hex(bytes, deps.subtle);
    if (expectedSha && sha !== expectedSha) return { error: 'This logo changed after it was checked. Upload it again.', code: 'logo_mismatch' };
    const result = await deps.upload(LOGO_PUBLIC_BUCKET, path, bytes, contentType);
    if (result === 'ok') return { ok: true };
    const existing = await deps.download(LOGO_PUBLIC_BUCKET, path);
    if (existing && (await sha256Hex(existing.bytes, deps.subtle)) === sha) return { ok: true };
    return { error: 'This logo changed after it was checked. Upload it again.', code: 'logo_mismatch' };
  } catch (_e) {
    return { service: true };
  }
}

// An approved screening's logo, published from the private bucket (publish-business-logo, after an admin approves a held
// logo). approved = { partner_id, logo_path, sha256 } from approved_logo_for_screening. The private file must still be the
// exact bytes the classifier saw (SHA-256), else nothing is published.
export async function publishApprovedLogo(deps, approved) {
  if (!approved?.logo_path || !approved?.sha256) return { error: 'No approved logo to publish.', code: 'not_approved' };
  let found;
  try {
    found = await deps.download(LOGO_UPLOAD_BUCKET, approved.logo_path);
  } catch (_e) {
    return { service: true };
  }
  if (!found) {
    // Already public (a build <= 88 upload, or published before): only fine if those are the approved bytes.
    try {
      const pub = await deps.download(LOGO_PUBLIC_BUCKET, approved.logo_path);
      if (pub && (await sha256Hex(pub.bytes, deps.subtle)) === approved.sha256) return { ok: true, already: true };
    } catch (_e) {
      return { service: true };
    }
    return { error: 'The checked logo file is missing. Upload it again.', code: 'logo_missing' };
  }
  const contentType = String(found.contentType || '').split(';')[0].trim();
  if (checkBytes(found.bytes, contentType)) return { error: 'The checked logo file is unreadable. Upload it again.', code: 'logo_missing' };
  return publishLogo(deps, approved.logo_path, found.bytes, contentType, approved.sha256);
}

// 20270446: the quarantine worker. A client file in the PUBLIC bucket (a build <= 88 upload the app may never screen) is
// copied to the private upload bucket at the same path and removed from the public one, without classifying it (the
// app's screening, or a later re-upload, does that). Never leaves it public: unusable bytes are just removed; a different
// file already waiting privately at that path keeps its place and the public one is still removed.
// Result: { moved: true } | { gone: true } (nothing public there) | { removed: true } (public copy removed, private kept
// or unusable) | { service: true } (retry).
export async function quarantinePublicLogo(deps, path) {
  try {
    const found = await deps.download(LOGO_PUBLIC_BUCKET, path);
    if (!found) return { gone: true };
    const contentType = String(found.contentType || '').split(';')[0].trim();
    if (checkBytes(found.bytes, contentType)) {
      await deps.remove(LOGO_PUBLIC_BUCKET, path);
      return { removed: true };
    }
    const put = await deps.upload(LOGO_UPLOAD_BUCKET, path, found.bytes, contentType);
    await deps.remove(LOGO_PUBLIC_BUCKET, path);
    return put === 'ok' ? { moved: true } : { removed: true };
  } catch (_e) {
    return { service: true };
  }
}
