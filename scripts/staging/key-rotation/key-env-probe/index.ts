// STAGING-ONLY diagnostic for the secret API key rotation rehearsal (owner, 2026-12-14). Never deployed to production:
// it lives outside supabase/functions so no full deploy picks it up, and probe-deploy.sh refuses the production ref.
// Answers ONLY names + 8-hex sha256 fingerprints (never a value) of what this running function sees:
//   SUPABASE_SECRET_KEYS (JSON {name: key}), the legacy-named SUPABASE_SERVICE_ROLE_KEY, and which name the caller's bearer is.
// Caller must present one of the project's secret keys as Bearer (same rule the exact-key functions use, but any name).
const BOOT = new Date().toISOString();
const fp = async (s: string) =>
  Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))))
    .map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 8);
const kind = (s: string) => (s.startsWith('sb_secret_') ? 'sb_secret' : s.startsWith('eyJ') ? 'jwt' : s ? 'other' : 'missing');

Deno.serve(async (req) => {
  let keys: Record<string, string> = {};
  try { keys = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}'); } catch { keys = {}; }
  const bearer = (req.headers.get('Authorization') ?? '').replace(/^Bearer /, '');
  const match = Object.entries(keys).find(([, v]) => v && v === bearer);
  if (!match) return new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 });
  const legacy = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  const out = {
    boot: BOOT,
    now: new Date().toISOString(),
    caller: match[0],
    secretKeys: await Promise.all(Object.entries(keys).map(async ([name, v]) => ({ name, kind: kind(v), fp: await fp(v) }))),
    legacyServiceRole: { kind: kind(legacy), fp: legacy ? await fp(legacy) : null },
  };
  return new Response(JSON.stringify(out), { headers: { 'Content-Type': 'application/json' } });
});
