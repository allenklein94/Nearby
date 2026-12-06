// Personal data export (Round 6 R6-3, 20270457). The caller's own session decides whose data is exported; the database
// function public.export_personal_data builds it from private.personal_data_inventory (every table that names a person:
// exported or excluded with a reason). service_role only. Any failure = an error, never a partial export (the earlier
// version, recovered from the live bundle v9, read 15 tables and turned a failed read into an empty list).
// Deploy AFTER 20270457 is live: before it, this version answers 500 (the old version keeps working until redeployed).
import { serve } from 'https://deno.land/std@0.203.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.43.0';
import { secretKey } from '../_shared/supabaseKeys.ts';
const SUPABASE_URL = Deno.env.get('SUPABASE_URL');
const SERVICE_ROLE_KEY = secretKey();

const json = (status, body) => new Response(JSON.stringify(body, null, 2), { status, headers: { 'Content-Type': 'application/json' } });

serve(async (req) => {
  try {
    if (!SUPABASE_URL || !SERVICE_ROLE_KEY) return json(500, { error: 'Could not build your data export. Please try again.' });
    const authHeader = req.headers.get('Authorization');
    if (!authHeader) return json(401, { error: 'Missing auth' });
    const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);
    const token = authHeader.replace('Bearer ', '');
    const { data: userData, error: userError } = await admin.auth.getUser(token);
    if (userError || !userData?.user) return json(401, { error: 'Invalid session' });
    const { data, error } = await admin.rpc('export_personal_data', { p_user: userData.user.id });
    if (error || !data) {
      console.error('export-data error:', error?.code, error?.message);
      return json(500, { error: 'Could not build your data export. Please try again.' });
    }
    return json(200, data);
  } catch (err) {
    console.error('export-data error:', String(err));
    return json(500, { error: 'Could not build your data export. Please try again.' });
  }
});
