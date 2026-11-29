// publish-business-logo (owner, 2026-11-29; 20270441): after an admin approves a business profile edit that was held for
// review WITH a new logo, the approved logo still sits in the private business-logo-uploads bucket. This copies exactly those
// bytes (SHA-256 must equal what the classifier saw) to the public business-logos address the approved profile already
// names. Admins only; idempotent (a second call answers ok). Nothing else ever writes the public bucket except
// screen-business-content after a low-risk result. Called by the website's Content Review "Approve" (AdminContentReviewScreen).
import { serve } from 'https://deno.land/std@0.203.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.43.0';
import { secretKey } from '../_shared/supabaseKeys.ts';
import { appVersionRefusal } from '../_shared/appVersion.ts';
import { publishApprovedLogo, quarantinePublicLogo } from '../_shared/logoStaging.js';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL');
const SERVICE_ROLE_KEY = secretKey();
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-nearby-build, x-nearby-platform',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

function storage(admin: any) {
  return {
    subtle: crypto.subtle,
    async download(bucket: string, path: string) {
      const { data, error } = await admin.storage.from(bucket).download(path);
      if (error) {
        const status = Number((error as any)?.statusCode ?? (error as any)?.status ?? 0);
        if (status === 400 || status === 404 || /not.?found/i.test(String((error as any)?.message ?? ''))) return null;
        throw error;
      }
      return { bytes: new Uint8Array(await data.arrayBuffer()), contentType: data.type };
    },
    async upload(bucket: string, path: string, bytes: Uint8Array, contentType: string) {
      const { error } = await admin.storage.from(bucket).upload(path, bytes, { contentType, upsert: false });
      if (!error) return 'ok';
      const status = Number((error as any)?.statusCode ?? (error as any)?.status ?? 0);
      if (status === 409 || /exists|duplicate/i.test(String((error as any)?.message ?? ''))) return 'exists';
      throw error;
    },
    async remove(bucket: string, path: string) {
      const { error } = await admin.storage.from(bucket).remove([path]);
      if (error) throw error;
    },
  };
}

// 20270446: the quarantine worker (service key only; called by the storage trigger and the 1-minute sweep). Acts only
// while the queued object is still the one in the public bucket (logo_quarantine_target).
// deno-lint-ignore no-explicit-any
async function quarantine(admin: any, objectId: string) {
  const { data: rows, error } = await admin.rpc('logo_quarantine_target', { p_object: objectId });
  if (error) return json({ error: 'Try again in a moment.', service: true }, 503);
  const target = Array.isArray(rows) ? rows[0] : null;
  if (!target?.path) {
    await admin.rpc('finish_logo_quarantine', { p_object: objectId, p_ok: false, p_kind: 'not_current' });
    return json({ ok: true, skipped: true });
  }
  const result = await quarantinePublicLogo(storage(admin), target.path);
  const ok = !('service' in result);
  await admin.rpc('finish_logo_quarantine', { p_object: objectId, p_ok: ok, p_kind: ok ? null : 'storage_error' });
  return ok ? json({ ok: true, ...result }) : json({ error: 'Try again in a moment.', service: true }, 503);
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  const versionRefusal = await appVersionRefusal(req, cors);
  if (versionRefusal) return versionRefusal;
  try {
    const token = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
    if (!token || !SERVICE_ROLE_KEY) return json({ error: 'Missing auth' }, 401);
    const admin = createClient(SUPABASE_URL!, SERVICE_ROLE_KEY);
    if (token === SERVICE_ROLE_KEY) {
      const b = await req.clone().json().catch(() => ({}));
      if (typeof b?.quarantineObjectId === 'string' && /^[0-9a-f-]{36}$/i.test(b.quarantineObjectId)) {
        return await quarantine(admin, b.quarantineObjectId);
      }
    }
    const { data: userData, error: userError } = await admin.auth.getUser(token);
    if (userError || !userData?.user) return json({ error: 'Invalid session' }, 401);
    const { data: isAdmin, error: adminError } = await admin.rpc('check_is_admin', { uid: userData.user.id });
    if (adminError) return json({ error: 'Try again in a moment.', service: true }, 503);
    if (isAdmin !== true) return json({ error: 'Admins only' }, 403);

    const body = await req.json().catch(() => ({}));
    const screeningId = typeof body?.screeningId === 'string' ? body.screeningId : '';
    if (!/^[0-9a-f-]{36}$/i.test(screeningId)) return json({ error: 'Missing screeningId' }, 400);

    const { data: rows, error } = await admin.rpc('approved_logo_for_screening', { screening_id_param: screeningId });
    if (error) return json({ error: 'Try again in a moment.', service: true }, 503);
    const approved = Array.isArray(rows) ? rows[0] : null;
    if (!approved) return json({ error: 'No approved logo for this review.', code: 'not_approved' }, 404);

    const result = await publishApprovedLogo(storage(admin), approved);
    if ('service' in result) return json({ error: 'Try again in a moment.', service: true }, 503);
    if ('error' in result) return json({ error: result.error, code: result.code }, 409);
    return json({ ok: true });
  } catch (e) {
    console.error('publish-business-logo: failed', String(e));
    return json({ error: 'Try again in a moment.', service: true }, 503);
  }
});
