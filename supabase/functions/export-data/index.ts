// Personal data export (Round 6: R6-3 20270457, paged + files 20270461). The caller's own session decides whose data is
// exported; the database builds it from private.personal_data_inventory (every table that names a person: exported or
// excluded with a reason), read in pages so a large account stays under the API's 8 s statement limit; the person's own
// uploaded files get 7-day signed links. service_role only. Any failure = an error, never a partial export.
// Deploy AFTER 20270461 is live: before it, this version answers 500 (the previous version keeps working until redeployed).
import { serve } from 'https://deno.land/std@0.203.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.43.0';
import { secretKey } from '../_shared/supabaseKeys.ts';
import { buildPersonalDataExport } from '../_shared/personalDataExport.js';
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
    const data = await buildPersonalDataExport({
      userId: userData.user.id,
      rpc: (name: string, args: Record<string, unknown>) => admin.rpc(name, args),
      signUrls: (bucket: string, paths: string[], seconds: number) => admin.storage.from(bucket).createSignedUrls(paths, seconds),
    });
    return json(200, data);
  } catch (err) {
    console.error('export-data error:', String(err));
    return json(500, { error: 'Could not build your data export. Please try again.' });
  }
});
