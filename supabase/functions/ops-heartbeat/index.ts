// External heartbeat (20270470; owner 2026-12-13: who watches the watchdog). Inside the database the watchdog and the alert
// email worker watch each other; neither can report pg_cron or the database itself being down. An OUTSIDE scheduler
// (.github/workflows/ops-heartbeat.yml) calls this; a non-200 makes that run fail, and GitHub emails the workflow's owner.
// verify_jwt off; the caller must send x-heartbeat-token = HEARTBEAT_TOKEN (without it every call is refused).
// Answers ages and counts only: no addresses, names or content.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.43.0';
import { secretKey } from '../_shared/supabaseKeys.ts';
import { heartbeatProblems } from '../_shared/heartbeat.js';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SERVICE_KEY = secretKey() ?? '';

function sameText(a: string, b: string) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i += 1) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

Deno.serve(async (req) => {
  const expected = Deno.env.get('HEARTBEAT_TOKEN') ?? '';
  const given = req.headers.get('x-heartbeat-token') ?? '';
  if (expected.length < 32) return new Response(JSON.stringify({ error: 'not_configured' }), { status: 503 });
  if (!sameText(given, expected)) return new Response(JSON.stringify({ error: 'unauthorized' }), { status: 401 });
  const admin = createClient(SUPABASE_URL, SERVICE_KEY);
  // A database that can't answer within 10 s counts as down (the outside check fails, which is the point).
  const timeout = new Promise<{ data: null; error: { message: string } }>((r) =>
    setTimeout(() => r({ data: null, error: { message: 'timeout' } }), 10_000));
  const { data, error } = await Promise.race([admin.rpc('ops_heartbeat'), timeout]) as { data: Record<string, unknown> | null; error: unknown };
  if (error || !data) return new Response(JSON.stringify({ ok: false, problems: ['database_unreachable'] }), { status: 503 });
  const problems = heartbeatProblems(data);
  return new Response(JSON.stringify({ ok: problems.length === 0, problems, ...data }),
    { status: problems.length ? 503 : 200, headers: { 'Content-Type': 'application/json' } });
});
