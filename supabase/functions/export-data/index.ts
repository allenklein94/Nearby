// Personal data export (Round 6: R6-3 20270457, paged + files 20270461). The caller's own session decides whose data is
// exported; the database builds it from private.personal_data_inventory (every table that names a person: exported or
// excluded with a reason), read in pages so a large account stays under the API's 8 s statement limit; the person's own
// uploaded files get 7-day signed links. service_role only. Any failure = an error, never a partial export.
// Streamed (2026-12-12): building a large account's file in memory exceeded the 256 MB edge-function limit (72 MB file =
// about 308 MB). The file is written page by page; a failure before the first byte = 500; a failure after it aborts the
// stream (the app gets a broken download and refuses any file without the final "complete": true).
// Deploy AFTER 20270461 is live: before it, this version answers 500 (the previous version keeps working until redeployed).
import { serve } from 'https://deno.land/std@0.203.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.43.0';
import { secretKey } from '../_shared/supabaseKeys.ts';
import { prepareExport, streamPersonalDataExport } from '../_shared/personalDataExport.js';
const SUPABASE_URL = Deno.env.get('SUPABASE_URL');
const SERVICE_ROLE_KEY = secretKey();

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body, null, 2), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

serve(async (req) => {
  try {
    if (!SUPABASE_URL || !SERVICE_ROLE_KEY) return json(500, { error: 'Could not build your data export. Please try again.' });
    const authHeader = req.headers.get('Authorization');
    if (!authHeader) return json(401, { error: 'Missing auth' });
    const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);
    const token = authHeader.replace('Bearer ', '');
    const { data: userData, error: userError } = await admin.auth.getUser(token);
    if (userError || !userData?.user) return json(401, { error: 'Invalid session' });
    const userId = userData.user.id;
    // deno-lint-ignore no-explicit-any
    const rpc = (name: string, args: Record<string, unknown>) => admin.rpc(name, args) as any;
    const signUrls = (bucket: string, paths: string[], seconds: number) => admin.storage.from(bucket).createSignedUrls(paths, seconds);
    const manifest = await prepareExport({ userId, rpc }); // a failure here still answers 500
    const chunks = streamPersonalDataExport({ userId, rpc, signUrls, manifest });
    const enc = new TextEncoder();
    const body = new ReadableStream({
      async pull(controller) {
        try {
          const { value, done } = await chunks.next();
          if (done) controller.close(); else controller.enqueue(enc.encode(value));
        } catch (err) {
          console.error('export-data stream error:', String(err));
          controller.error(err); // the download breaks; never a file that looks complete
        }
      },
    });
    return new Response(body, { status: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
  } catch (err) {
    console.error('export-data error:', String(err));
    return json(500, { error: 'Could not build your data export. Please try again.' });
  }
});
