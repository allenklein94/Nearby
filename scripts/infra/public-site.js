#!/usr/bin/env node
// The public website as its own tree (owner F8, 2026-12-19): a separate PUBLIC repository holds only what GitHub Pages serves,
// the app repository becomes private. This builds that tree from docs/ at a commit and checks it. It never pushes, publishes or
// changes a repository.
//   node scripts/infra/public-site.js build <git ref> <empty output folder>     the public tree + its checks
//   node scripts/infra/public-site.js compare-live <folder> [base url]          every file against what is served right now (GET only)
// Only files matching ALLOWED reach the public tree; anything else in docs/ stops the build, so a new kind of file is a
// reviewed decision, never an accident.
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..', '..');
const LIVE = 'https://allenklein94.github.io/Nearby/';
const ALLOWED = [/^\.nojekyll$/, /^CNAME$/, /^[a-z-]+\.html$/, /^\.well-known\/[a-z.-]+$/, /^lib\/leaflet\/[\w./-]+\.(js|css|png)$/, /^lib\/leaflet\/LICENSE$/,
  /^business\/(index\.html|metadata\.json|favicon\.ico)$/, /^business\/_expo\/static\/js\/web\/[\w-]+\.js$/, /^business\/assets\/.+\.(png|jpg|jpeg|gif|ttf|wav|json)$/];
// Credentials that must never be public. The publishable Supabase key, RevenueCat public key and Turnstile site key are public by design.
const SECRETS = [/sb_secret_[\w-]{10,}/, /sbp_(v0_)?[a-f0-9]{30,}/, /sk-ant-[\w-]{20,}/, /\bAKIA[0-9A-Z]{16}\b/, /\b(ghp|gho|ghs)_\w{30,}|github_pat_\w{30,}/, /\b[sr]k_(live|test)_\w{16,}/, /whsec_[\w+/]{20,}/,
  /\bre_[A-Za-z0-9]{8,}_[A-Za-z0-9]{16,}/, /-----BEGIN [A-Z ]*PRIVATE KEY-----\s*[\w+/]{30}/, /postgres(ql)?:\/\/[^:\s/]+:[^@\s]{8,}@/, /AIza[\w-]{35}/];
// Internal things a public page has no reason to name.
const INTERNAL = [/hxsioiiulubavhogzipo/, /PRODUCT_AUDIT/, /\/workspaces\//, /CLAUDE(_HISTORY)?\.md/];

// Developer comments stay in the private repository. Only whole comments are removed (never text after code on a line), the
// Privacy Policy's nearby-processing markers stay (the deploy gate reads them), and every script must still parse.
function publicPage(html) {
  const out = html.replace(/<!--(?!\s*nearby-processing)[\s\S]*?-->/g, '').replace(/(<(style|script)\b[^>]*>)([\s\S]*?)(<\/\2>)/g, (_, open, tag, body, close) => {
    const text = body.replace(/^[ \t]*\/\*[\s\S]*?\*\/[ \t]*\n/gm, '');
    if (tag === 'style') return open + text + close;
    const js = text.replace(/^[ \t]*\/\/.*\n/gm, '').replace(/;[ \t]+\/\/ [^'"`\n]*$/gm, ';');
    if (js.trim() && !/type="(application|text)\/(ld\+)?json"/.test(open)) new vm.Script(js);
    return open + js + close;
  });
  return out.replace(/\n{3,}/g, '\n\n');
}
const publicFile = (f) => (/^[a-z-]+\.html$/.test(f.name) ? { ...f, bytes: Buffer.from(publicPage(f.bytes.toString('utf8'))) } : f);

function checkTree(files) { // [{ name, bytes }] -> problems
  const problems = []; const names = new Set(files.map((f) => f.name));
  for (const { name, bytes } of files) {
    if (!ALLOWED.some((r) => r.test(name))) problems.push(`${name}: not a kind of file the public site may hold`);
    if (!/\.(html|js|css|json|txt)$|^CNAME$/.test(name)) continue;
    const text = bytes.toString('utf8');
    for (const r of SECRETS) if (r.test(text)) problems.push(`${name}: looks like a credential (${r.source.slice(0, 14)})`);
    for (const r of INTERNAL) if (r.test(text)) problems.push(`${name}: names something internal (${r.source.slice(0, 24)})`);
    if (!name.endsWith('.html')) continue;
    for (const [, ref] of text.matchAll(/(?:src|href)="([^"#?]+)/g)) {
      if (/^(https?:|mailto:|tel:|data:|\/\/)/.test(ref) || /[${}]/.test(ref)) continue;
      // an absolute address is under the site's base: /Nearby/ today, / on the domain
      const local = ref.startsWith('/') ? ref.replace(/^\/(Nearby\/)?/, '') : path.posix.join(path.posix.dirname(name), ref);
      const target = decodeURIComponent(local).replace(/\/$/, '/index.html');
      if (target && target !== '.' && !names.has(target)) problems.push(`${name}: links to ${ref}, which isn't in the tree`);
    }
  }
  for (const must of ['index.html', 'privacy.html', 'terms.html', 'business.html', 'business/index.html', 'invite.html', 'occasion-invite.html', 'shared-night.html', 'track.html']) {
    if (!names.has(must)) problems.push(`${must} is missing`);
  }
  return problems;
}

function filesAt(ref) {
  const git = (...a) => execFileSync('git', a, { cwd: ROOT, maxBuffer: 128 << 20 });
  return git('ls-tree', '-r', '-z', '--name-only', ref, 'docs/').toString().split('\0').filter(Boolean)
    .map((p) => publicFile({ name: p.slice(5), bytes: git('cat-file', 'blob', `${ref}:${p}`) }));
}
function* walk(dir, base = dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === '.git') continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) yield* walk(p, base); else yield path.relative(base, p).split(path.sep).join('/');
  }
}

async function main([cmd, a, b]) {
  if (cmd === 'build' && a && b) {
    if (fs.existsSync(b) && fs.readdirSync(b).some((x) => x !== '.git')) throw new Error(`${b} is not empty`);
    const files = filesAt(a); const problems = checkTree(files);
    if (problems.length) { console.error(`REFUSED:\n- ${problems.join('\n- ')}`); return 1; }
    for (const f of files) { const p = path.join(b, f.name); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, f.bytes); }
    console.log(`built ${files.length} files, ${(files.reduce((n, f) => n + f.bytes.length, 0) / 1e6).toFixed(1)} MB from ${a}; no credential, no internal name, every local link resolves`);
    return 0;
  }
  if (cmd === 'compare-live' && a) {
    const base = (b || LIVE).replace(/\/?$/, '/'); let same = 0; const diff = [];
    for (const name of walk(a)) {
      if (name === '.nojekyll' || name === 'CNAME') continue;
      const r = await fetch(base + name.split('/').map(encodeURIComponent).join('/'));
      const live = publicFile({ name, bytes: Buffer.from(await r.arrayBuffer()) }).bytes; // comments aside
      if (r.status === 200 && live.equals(fs.readFileSync(path.join(a, name)))) same += 1; else diff.push(`${name} (HTTP ${r.status})`);
    }
    console.log(`${same} files identical to ${base} (developer comments aside); ${diff.length} differ${diff.length ? `:\n- ${diff.join('\n- ')}` : ''}`);
    return diff.length ? 1 : 0;
  }
  console.error('usage: public-site.js build <ref> <folder> | compare-live <folder> [base url]'); return 2;
}
module.exports = { checkTree, publicPage, publicFile };
if (require.main === module) main(process.argv.slice(2)).then((c) => process.exit(c), (e) => { console.error(`FAILED: ${e.message}`); process.exit(1); });
