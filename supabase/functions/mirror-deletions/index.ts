// Copies deleted-account records to the outside deletion record (20270466; owner 2026-12-12). Called ONLY by this project's
// cron (private.dispatch_deletion_records, vault service key): { mode: 'send' } every minute when rows are due, and
// { mode: 'reconcile' } once a day. Never called by the app or the website. Rules: _shared/deletionRecord.js.
// Secrets: DELETION_RECORD_KEY (32 random bytes, base64; also kept by the owner) and DELETION_STORE_ENDPOINT / _REGION /
// _BUCKET / _ACCESS_KEY_ID / _SECRET_ACCESS_KEY (an S3-compatible bucket outside this project, write + read + list only).
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.43.0';
import { secretKey } from '../_shared/supabaseKeys.ts';
import { recordKeys, storeClient, sendDue, reconcile } from '../_shared/deletionRecord.js';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SERVICE_KEY = secretKey() ?? '';

Deno.serve(async (req) => {
  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!SERVICE_KEY || token !== SERVICE_KEY) return new Response('Forbidden', { status: 403 });
  let mode = 'send';
  try { mode = (await req.json())?.mode === 'reconcile' ? 'reconcile' : 'send'; } catch { /* default */ }
  try {
    const keys = await recordKeys(Deno.env.get('DELETION_RECORD_KEY') ?? '');
    const store = storeClient({
      endpoint: Deno.env.get('DELETION_STORE_ENDPOINT'), region: Deno.env.get('DELETION_STORE_REGION') ?? 'auto',
      bucket: Deno.env.get('DELETION_STORE_BUCKET'), accessKeyId: Deno.env.get('DELETION_STORE_ACCESS_KEY_ID'),
      secretAccessKey: Deno.env.get('DELETION_STORE_SECRET_ACCESS_KEY'),
    });
    const db = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });
    const rpc = async (fn: string, args: Record<string, unknown>) => {
      const { data, error } = await db.rpc(fn, args);
      if (error) throw new Error(`${fn}: ${error.message}`);
      return data ?? [];
    };
    const result = mode === 'reconcile' ? await reconcile({ rpc, store, keys }) : await sendDue({ rpc, store, keys });
    return new Response(JSON.stringify({ mode, ...result }), { headers: { 'Content-Type': 'application/json' } });
  } catch (e) {
    // a configuration or store failure: the rows stay queued (retried) and check-deletion-records alerts after 1 hour
    console.error('mirror-deletions failed', String((e as Error)?.message ?? e));
    return new Response(JSON.stringify({ mode, error: 'failed' }), { status: 500, headers: { 'Content-Type': 'application/json' } });
  }
});
