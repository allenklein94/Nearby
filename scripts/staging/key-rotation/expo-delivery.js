#!/usr/bin/env node
// STAGING ONLY: one push all the way database -> send-push -> Expo, with an obviously fake device token on a fixture account
// (staging has no registered phone). Proves the new key carries the push to Expo, not that a phone shows it. Cleans up after itself.
const { readToken } = require('../../lib/supabaseTokens');
const REF = 'hxsioiiulubavhogzipo'; const FIXTURE = '7bfdc2ed-fce2-42e5-963f-19a545d21873'; const TOKEN = 'ExponentPushToken[nearby-staging-fake-01]';
const sql = async (query) => { const r = await fetch(`https://api.supabase.com/v1/projects/${REF}/database/query`, { method: 'POST', headers: { Authorization: `Bearer ${readToken('staging')}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ query }) }); const t = await r.text(); if (!r.ok) throw new Error(`SQL ${r.status} ${t.slice(0, 200)}`); return JSON.parse(t); };
(async () => {
  const [f] = await sql(`select email, exists(select 1 from private.push_tokens where user_id = '${FIXTURE}') has from auth.users where id = '${FIXTURE}'`);
  if (!String(f?.email).endsWith('@staging.nearby.invalid') || f.has) throw new Error('fixture missing or already has a token');
  const key = `keyrot-expo-${Date.now()}`;
  try {
    await sql(`insert into private.push_tokens (user_id, expo_push_token) values ('${FIXTURE}', '${TOKEN}')`);
    await sql(`select public._send_push('${FIXTURE}', 'Key rotation test', 'Staging only', '{"type":"account_security_notice"}'::jsonb, '${key}')`);
    let o; for (let i = 0; i < 15 && !o?.status_code; i += 1) { await new Promise((r) => setTimeout(r, 1500)); [o] = await sql(`select o.id, o.status, r.status_code, left(r.content, 300) answer from public.push_outbox o left join net._http_response r on r.id = o.net_request_id where o.dedupe_key = '${key}'`); }
    console.log(JSON.stringify(o));
  } finally {
    await sql(`delete from private.push_tokens where user_id = '${FIXTURE}' and expo_push_token = '${TOKEN}'`);
    console.log('tokens left on staging:', (await sql('select count(*)::int n from private.push_tokens'))[0].n);
  }
})().catch((e) => { console.error(e.message); process.exit(1); });
