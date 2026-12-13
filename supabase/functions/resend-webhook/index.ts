// Resend delivery events for infrastructure-alert emails (20270470; owner 2026-12-13: accepted is not delivered).
// Called ONLY by Resend's webhook (verify_jwt off; the Svix signature is the check). Secret: RESEND_WEBHOOK_SECRET (the
// webhook's signing secret, "whsec_..."). Without it every call is refused. Only alert emails are tracked: an id the alert
// outbox doesn't know (business emails, other projects) changes nothing. Body content is never stored: id, event, time only.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.43.0';
import { secretKey } from '../_shared/supabaseKeys.ts';
import { verifyWebhook, RESEND_EVENTS } from '../_shared/webhookSignature.js';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SERVICE_KEY = secretKey() ?? '';

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('method not allowed', { status: 405 });
  const body = await req.text();
  if (body.length > 64_000) return new Response('too large', { status: 413 });
  const v = await verifyWebhook({
    secret: Deno.env.get('RESEND_WEBHOOK_SECRET') ?? '',
    id: req.headers.get('svix-id'),
    timestamp: req.headers.get('svix-timestamp'),
    signatureHeader: req.headers.get('svix-signature'),
    body,
  });
  if (!v.ok) return new Response(JSON.stringify({ error: v.reason }), { status: v.reason === 'not_configured' ? 503 : 401 });
  let evt: { type?: string; created_at?: string; data?: { email_id?: string } };
  try { evt = JSON.parse(body); } catch (_e) { return new Response('bad json', { status: 400 }); }
  const event = RESEND_EVENTS[evt?.type as keyof typeof RESEND_EVENTS];
  const providerId = evt?.data?.email_id;
  if (!event || typeof providerId !== 'string') return new Response(JSON.stringify({ ok: true, ignored: true }));
  const admin = createClient(SUPABASE_URL, SERVICE_KEY);
  const { data, error } = await admin.rpc('record_alert_email_event', {
    provider_id_param: providerId.slice(0, 100), event_param: event, at_param: evt.created_at ?? null,
  });
  // 500 makes Resend retry the event later (its own retry schedule); a stored or unknown id answers 200
  if (error) return new Response(JSON.stringify({ error: 'record failed' }), { status: 500 });
  return new Response(JSON.stringify({ ok: true, matched: data === true }), { headers: { 'Content-Type': 'application/json' } });
});
