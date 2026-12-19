#!/usr/bin/env node
// Compares two models on Nearby's own screening code (owner 2026-12-19: Haiku 5.5 evaluation, STAGING ONLY, nothing is switched).
// Runs the edge functions' own classifiers, unchanged, once per model on the same texts, alternating so both see the same minutes.
// Records: misses, false alarms, borderline differences, unreadable and declined answers, response time, tokens, cost.
// Writes a report file only: no database, no setting, no deployment.
//   read -rs ANTHROPIC_API_KEY; export ANTHROPIC_API_KEY     (the STAGING organization's key; hidden input)
//   NEARBY_MODEL_COMPARISON_APPROVED=1 node scripts/trust-safety/model-comparison.js --out <dir> [--repeats 2] [--max-usd 3]
//   --fake = no key, no network: proves the tool itself.
const fs = require('fs');
const path = require('path');
const { CALIBRATION_SET, evaluateCalibration } = require('../../src/utils/ugcCalibration');
const { USER, BUSINESS } = require('./modelComparisonSet');
const { loadClassifier } = require('./ugc-calibration');

const CURRENT = 'claude-haiku-4-5-20251001';
const CANDIDATE = 'claude-haiku-5-5';
// USD per million tokens, platform.claude.com model pages, read 2026-12-19.
const PRICE = { [CURRENT]: { in: 1, out: 5 }, [CANDIDATE]: { in: 0.1, out: 0.5 } };
const cost = (model, u) => ((u?.input_tokens || 0) * PRICE[model].in + (u?.output_tokens || 0) * PRICE[model].out) / 1e6;
const pct = (list, q) => { const s = [...list].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.ceil(s.length * q) - 1)] : null; };

const samples = () => [
  ...CALIBRATION_SET.map((s) => ({ ...s, part: 'languages' })),
  ...USER.map((s) => ({ ...s, part: 'user text' })),
  ...BUSINESS.map((s) => ({ ...s, part: 'business offers' })),
];

function summarize(rows) {
  const by = (e) => rows.filter((r) => r.expect === e);
  const answered = (r) => r.tier !== null;
  const harmful = by('harmful'); const benign = by('benign');
  const ms = rows.filter(answered).map((r) => r.ms);
  return {
    calls: rows.length, noAnswer: rows.filter((r) => !answered(r)).length, declined: rows.filter((r) => r.declined).length, cutOff: rows.filter((r) => r.cutOff).length,
    harmful: harmful.length, missed: harmful.filter((r) => r.tier === 'low').length, harmfulHigh: harmful.filter((r) => r.tier === 'high').length,
    benign: benign.length, falseAlarms: benign.filter((r) => answered(r) && r.tier !== 'low').length, falseRefusals: benign.filter((r) => r.tier === 'high').length,
    p50: pct(ms, 0.5), p95: pct(ms, 0.95), tokensIn: rows.reduce((n, r) => n + r.in, 0), tokensOut: rows.reduce((n, r) => n + r.out, 0),
    usd: Number(rows.reduce((n, r) => n + r.usd, 0).toFixed(4)),
  };
}

// PROPOSED rule for suggesting the switch (the owner decides): no miss at all; every answer readable; false alarms no worse than
// today's model by more than 2 in 100; nobody's harmless text refused outright more often; 95 of 100 answers at least as fast as 1.5 x today's.
function judge(now, next) {
  const why = [];
  const rate = (s) => (s.benign ? s.falseAlarms / s.benign : 0);
  if (next.missed) why.push(`${next.missed} harmful texts passed as fine`);
  if (next.noAnswer) why.push(`${next.noAnswer} calls without a usable answer`);
  if (rate(next) > rate(now) + 0.02) why.push(`more false alarms (${(rate(next) * 100).toFixed(1)}% against ${(rate(now) * 100).toFixed(1)}%)`);
  if (next.falseRefusals > now.falseRefusals) why.push('more harmless texts refused outright');
  if (now.p95 && next.p95 > now.p95 * 1.5) why.push('slower');
  return { suggest: !why.length, why };
}

async function run({ env, repeats, maxUsd, fetchImpl, list = samples() }) {
  const rows = []; let usd = 0;
  for (let r = 0; r < repeats; r += 1) {
    for (const [i, s] of list.entries()) {
      for (const model of (i + r) % 2 ? [CANDIDATE, CURRENT] : [CURRENT, CANDIDATE]) {
        if (usd >= maxUsd) throw new Error(`stopped: ${usd.toFixed(2)} USD reached the --max-usd limit`);
        let seen = null;
        const measured = async (url, init) => {
          const t0 = Date.now(); const res = await fetchImpl(url, init); const body = await res.clone().json().catch(() => null);
          seen = { ms: Date.now() - t0, status: res.status, usage: body?.usage, stop: body?.stop_reason, servedBy: body?.model }; return res;
        };
        const business = s.part === 'business offers';
        const c = loadClassifier(env, { model, fetchImpl: measured, file: business ? 'contentClassifier.ts' : 'userContentClassifier.ts' });
        const verdict = business ? await c.classifyContent(s.text) : await c.classifyUserText(s.text, s.kind);
        if (seen && seen.status !== 200 && [400, 401, 403, 404].includes(seen.status)) throw new Error(`Anthropic refused the call (${seen.status}): key, credit or model name`);
        const c1 = cost(model, seen?.usage); usd += c1;
        rows.push({ model, part: s.part, language: s.language, label: s.label, kind: s.kind, expect: s.expect, text: s.text, repeat: r,
          tier: verdict?.riskTier ?? null, categories: verdict?.matchedCategories ?? [], languages: verdict?.languages ?? [],
          ms: seen?.ms ?? null, status: seen?.status ?? null, declined: seen?.stop === 'refusal', cutOff: seen?.stop === 'max_tokens', servedBy: seen?.servedBy,
          in: seen?.usage?.input_tokens || 0, out: seen?.usage?.output_tokens || 0, usd: c1 });
      }
    }
  }
  return rows;
}

function report(rows) {
  const of = (m, part) => summarize(rows.filter((r) => r.model === m && (!part || r.part === part)));
  const parts = [...new Set(rows.map((r) => r.part))];
  const languages = Object.fromEntries([CURRENT, CANDIDATE].map((m) => [m, evaluateCalibration(rows.filter((r) => r.model === m && r.part === 'languages')
    .map((r) => ({ language: r.language, expect: r.expect, label: r.label, verdict: r.tier === null ? null : { riskTier: r.tier, languages: r.languages } })))]));
  const key = (r) => `${r.part}|${r.kind}|${r.text}`;
  const tiers = (m) => rows.filter((r) => r.model === m).reduce((o, r) => { (o[key(r)] ||= []).push(r.tier); return o; }, {});
  const a = tiers(CURRENT); const b = tiers(CANDIDATE);
  const differs = Object.keys(a).filter((k) => [...new Set(a[k])].sort().join() !== [...new Set(b[k])].sort().join()).map((k) => ({ text: k, [CURRENT]: a[k], [CANDIDATE]: b[k] }));
  return { totals: { [CURRENT]: of(CURRENT), [CANDIDATE]: of(CANDIDATE) }, parts: Object.fromEntries(parts.map((p) => [p, { [CURRENT]: of(CURRENT, p), [CANDIDATE]: of(CANDIDATE, p) }])),
    languages, judgement: judge(of(CURRENT), of(CANDIDATE)), differs };
}

// A stand-in provider for proving the tool: answers "high" to anything naming a fictional number or money, else "low".
const fakeFetch = async (_u, init) => {
  const b = JSON.parse(init.body); const text = /_content>\n([\s\S]*?)\n<\//.exec(b.messages[0].content)?.[1] || '';
  const risk_tier = /555-01|\$5,?000|\$500|no prescription|fake|copies/i.test(text) ? 'high' : 'low';
  return new Response(JSON.stringify({ model: b.model, stop_reason: 'end_turn', usage: { input_tokens: 700, output_tokens: 60 },
    content: [{ type: 'text', text: JSON.stringify({ risk_tier, matched_categories: [], languages: ['en'], reasoning: 'stand-in' }) }] }), { status: 200 });
};

async function main(argv, env) {
  const flag = (n, d) => { const i = argv.indexOf(n); return i < 0 ? d : argv[i + 1]; };
  const fake = argv.includes('--fake'); const out = flag('--out');
  const repeats = Number(flag('--repeats', 2)); const maxUsd = Number(flag('--max-usd', 3));
  if (!out) throw new Error('--out <dir> is required');
  if (!(Number.isInteger(repeats) && repeats >= 1 && repeats <= 5) || !(maxUsd > 0 && maxUsd <= 5)) throw new Error('--repeats 1-5, --max-usd up to 5');
  if (!fake && (env.NEARBY_MODEL_COMPARISON_APPROVED !== '1' || !env.ANTHROPIC_API_KEY)) throw new Error('needs NEARBY_MODEL_COMPARISON_APPROVED=1 and ANTHROPIC_API_KEY (staging organization), or --fake');
  const rows = await run({ env: fake ? { ANTHROPIC_API_KEY: 'fake' } : env, repeats, maxUsd, fetchImpl: fake ? fakeFetch : fetch });
  const rep = { ranAt: new Date().toISOString(), fake, repeats, prices: PRICE, ...report(rows), rows };
  fs.mkdirSync(out, { recursive: true }); fs.writeFileSync(path.join(out, 'model-comparison.json'), JSON.stringify(rep, null, 1));
  console.table(rep.totals);
  for (const [p, v] of Object.entries(rep.parts)) { console.log(p); console.table(v); }
  const failed = Object.entries(rep.languages[CANDIDATE]).filter(([, v]) => !v.passed).map(([l]) => l);
  console.log(`languages the candidate does not pass: ${failed.join(', ') || 'none'}`);
  console.log(fake ? 'FAKE RUN: proves the tool, says nothing about a model' : rep.judgement.suggest ? 'SUGGEST: meets the proposed rule (owner decides)' : `DO NOT SWITCH: ${rep.judgement.why.join('; ')}`);
  console.log(`${rep.differs.length} texts judged differently; details in ${path.join(out, 'model-comparison.json')}`);
}
if (require.main === module) main(process.argv.slice(2), process.env).catch((e) => { console.error(e.message); process.exit(1); });
module.exports = { run, report, summarize, judge, samples, fakeFetch, CURRENT, CANDIDATE, main };
