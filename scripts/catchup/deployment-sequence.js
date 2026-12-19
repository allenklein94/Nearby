#!/usr/bin/env node
// Generates PRODUCT_AUDIT/DEPLOYMENT_SEQUENCE_0350-0477_2026-12-19.md from the committed files: every pending production migration in
// order, its real fingerprint, gates, edge functions, checks and way back. Read-only; a fingerprint listed is NOT an approval.
//   node scripts/catchup/deployment-sequence.js [--check]     --check = fail if the committed document no longer matches the files
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const gates = require('../migrations/releaseGates');
const { STEPS } = require('../live-verify/post-deploy');

const ROOT = path.join(__dirname, '..', '..');
const DOC = path.join(ROOT, 'PRODUCT_AUDIT/DEPLOYMENT_SEQUENCE_0350-0477_2026-12-19.md');
// [stage, first, last, opens when, edge functions / switches in this stage, recovery if it goes wrong]
const STAGES = [
  ['A', 350, 371, 'B1 (key rotation) verified; PUSH-1 decision taken (below); fresh backup; Privacy sentences for 0351, 0355, 0356, 0357, 0363 live', 'after 0363: `report-presence`. Sign-up hook (0367) and photo detection (0368) stay OFF', 'every file has a tested way back; Build 89 works on every version, so stopping anywhere is safe'],
  ['B', 372, 381, 'production Anthropic funded and one real screened text answered; Build 90 on every phone, older TestFlight builds expired; business website re-exported and published', 'with 0372: `screen-business-content`, `rewrite-offer-plain-language`, `create-sponsored-checkout`, `resweep-business-content`. With 0373: `screen-user-content` (first deploy; link checks wait for the Web Risk key). Before 0380: `moderate-photo` sweep', 'stopping after 0372 but before 0373 is safe. If screening fails after 0373, nobody can post public text (nothing unscreened appears): restore credit, or roll 0373 back'],
  ['C', 382, 406, 'stage B verified; Google Web Risk key before 0396', 'with 0384: `report-presence` if its code differs. Between 0402 and 0405 deploy without stopping; right after 0405: `delete-account`', 'an account deletion between 0402 and the new `delete-account` still works with the old function (verified 2026-10-28), but do not pause there'],
  ['D', 407, 435, 'stage C verified; 0414 needs its recorded two-business image test first', 'with 0419: `submit-business-application`. With 0421 and again 0428: `send-push`. With 0426: `business-ai-assistant`. With 0427: `business-stripe-connect-onboarding`. `review-login` after its REVIEWER_EMAIL secret', '0416, 0422, 0423, 0430 hold new records: their way back refuses or loses them, so fix forward. 0434 installs with enforcement OFF'],
  ['E', 436, 441, 'stage D verified', 'right after 0441, same commit: `screen-business-content`, `publish-business-logo` (first deploy)', 'tested ways back'],
  ['F', 442, 450, 'minimum app version switched on: iOS floor 89 (or 90), then strict mode, each its own approval; public logo folder has 0 unapproved files; guest pages published from the same commit before 0449', 'with 0443: `moderate-photo`, `moderate-text`, `resweep-business-content`, `screen-user-content`. With 0444: `moderate-photo`. After 0446: `publish-business-logo`. After 0448 and after 0449: `screen-user-content`', 'switching the version floor off is one command and never blocks anyone'],
  ['G', 451, 467, 'stage F verified; deletion-record keys created (R2 bucket exists, checked 2026-12-13); Build 90 for 0463', 'after 0457 and after 0461: `export-data`. After 0465: `delete-account`. After 0466 and 0467: `mirror-deletions`, then its six secrets, then its switch', 'the deletion record stays switched off until its own approval; rows only queue'],
  ['H', 468, 478, 'stage G verified; Resend production key and sender set; alert address chosen', 'with 0468 and 0473: `send-push` (send-push FIRST, then 0473). After 0470: `ops-heartbeat`, `resend-webhook` (both `--no-verify-jwt`). After 0474: the Cloudflare Worker', '0477 can be rolled back alone; profile-less accounts then read again'],
];
const num = (f) => Number(f.slice(4, 8));
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

function rows() {
  const dir = path.join(ROOT, 'supabase/migrations'); const back = fs.readdirSync(path.join(ROOT, 'scripts/rollback'));
  return fs.readdirSync(dir).filter((f) => /^2027\d{4}_.*\.sql$/.test(f) && num(f) >= 350).sort().map((f) => {
    const sql = fs.readFileSync(path.join(dir, f)); const v = f.slice(0, 8); const step = STEPS[v] || {};
    return { v, n: num(f), name: f.slice(9, -4), sha: sha(sql), build: (sql.toString().match(/release-gate:\s*needs-build\s+(\d+)/) || [])[1],
      privacy: gates.PRIVACY_REQUIRED[v], back: back.find((b) => b.startsWith(v)), journeys: step.journeys || [], manual: (step.manual || []).length, live: (step.live || []).length };
  });
}

function problems(list) {
  const out = [];
  for (const r of list) {
    if (STAGES.filter(([, a, b]) => r.n >= a && r.n <= b).length !== 1) out.push(`${r.v} is not in exactly one stage`);
    if (!r.back) out.push(`${r.v} has no rollback file`);
    if (!STEPS[r.v]) out.push(`${r.v} has no post-deploy checks`);
  }
  return out;
}

function render(list) {
  const L = [];
  L.push('# Production deployment sequence, 0350 to 0478 (2026-12-19)', '',
    `GENERATED by \`node scripts/catchup/deployment-sequence.js\` from the committed files; a test fails if it drifts. ${list.length} migrations. NOT APPROVED, NOT DEPLOYED.`, '',
    'Replaces the order in `DEPLOYMENT_SEQUENCE_0349-0440_2026-11-29.md` and `STAGE_A_0350-0372_DEPLOYMENT_PLAN_2026-12-06.md` (both kept for their detail).', '',
    '## Where production really is', '',
    'Read from the production ledger on 2026-12-19 14:22 UTC: 0344 recorded as already applied, 0345 to 0349 deployed through `deploy.js`, 0350 and later not recorded. `deploy.js` refuses any file out of number order, any file that differs from its approved fingerprint, and any file already recorded.', '',
    '## Every deployment day', '',
    '1. `npm run migration:status -- --target=prod` agrees with this document.', '2. Fresh encrypted backup, restored and compared (under 24 h old; you type the passphrase). Save the live copy of every edge function the day replaces.',
    '3. For each migration: production check in a rolled-back transaction, result to you, your approval code for that one file, deploy, its checks (`node scripts/live-verify/post-deploy.js <version>`), then the next.',
    '4. First failure = stop and report. No automatic rollback: you choose roll back or fix forward.', '5. End of the day: journeys on production (rolled back), function logs, alert queue, then remove the temporary production token.', '',
    '## PUSH-1 comes early, out of its number: not possible', '',
    '0473 (a failed push hand-off no longer counts as sent) sits near the end because `deploy.js` keeps number order. Until stage H, lost hand-offs are found by the read-only check `secret-key-rotation-check.js` (query 2), as today. The `send-push` half is safe to deploy before 0473, but changes nothing by itself.', '',
    '## Stages', '', '| Stage | Migrations | Opens when | Edge functions and switches | If it goes wrong |', '|---|---|---|---|---|');
  for (const [s, a, b, when, fns, rec] of STAGES) L.push(`| ${s} | 0${a}-0${b} (${list.filter((r) => r.n >= a && r.n <= b).length}) | ${when} | ${fns} | ${rec} |`);
  L.push('', '## Your approval points', '',
    'One approval per migration, plus a separate one for each of: Privacy Policy publication, website publication, every edge function group, sign-up hook, photo and behaviour detectors, version floor, strict mode, deletion-record switch, alert recipients, heartbeat Worker, reopening sign-up.', '',
    '## Every migration', '', '`P` = its Privacy Policy sentence must be live first. `90` = needs that app build or newer. Checks = automated journeys + real-API tests + manual steps in `post-deploy.js`.', '');
  for (const [s, a, b] of STAGES) {
    L.push(`### Stage ${s}`, '', '| Migration | Fingerprint (sha256, first 12) | Gates | Checks | Way back |', '|---|---|---|---|---|');
    for (const r of list.filter((x) => x.n >= a && x.n <= b)) L.push(`| ${r.v} ${r.name} | \`${r.sha.slice(0, 12)}\` | ${[r.privacy && 'P', r.build].filter(Boolean).join(', ') || '-'} | ${r.journeys.length} + ${r.live} + ${r.manual} | \`${r.back}\` |`);
    L.push('');
  }
  return `${L.join('\n').trimEnd()}\n`;
}
module.exports = { rows, problems, render, DOC };
if (require.main === module) {
  const list = rows(); const bad = problems(list);
  if (bad.length) { console.error(bad.join('\n')); process.exit(1); }
  const text = render(list);
  if (process.argv.includes('--check')) process.exit(fs.existsSync(DOC) && fs.readFileSync(DOC, 'utf8') === text ? 0 : 1);
  fs.writeFileSync(DOC, text); console.log(`${list.length} migrations written`);
}
