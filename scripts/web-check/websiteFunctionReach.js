// Which edge functions can the business WEBSITE (App.web.js and everything it imports) or a static docs/ page call?
// Static scan: relative imports/requires from App.web.js, then function names in those files. Used by the CORS guard test.
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const EXTS = ['.web.js', '.js', '.jsx', '.ts', '.tsx', '/index.web.js', '/index.js'];

function resolve(from, spec) {
  const base = path.resolve(path.dirname(from), spec);
  for (const e of ['', ...EXTS]) {
    const p = base + e;
    if (fs.existsSync(p) && fs.statSync(p).isFile()) return p;
  }
  return null;
}

function reachableFiles(entry) {
  const seen = new Set();
  const stack = [entry];
  while (stack.length) {
    const f = stack.pop();
    if (seen.has(f)) continue;
    seen.add(f);
    const src = fs.readFileSync(f, 'utf8');
    const re = /(?:import\s[^'"]*?from\s*|import\s*\(\s*|require\(\s*|export\s[^'"]*?from\s*|import\s+)['"](\.{1,2}\/[^'"]+)['"]/g;
    let m;
    while ((m = re.exec(src))) {
      const r = resolve(f, m[1]);
      if (r && !/\.(test|journey|live)\.js$/.test(r)) stack.push(r);
    }
  }
  return [...seen];
}

function functionNames() {
  const dir = path.join(ROOT, 'supabase/functions');
  return fs.readdirSync(dir).filter((n) => !n.startsWith('_') && fs.existsSync(path.join(dir, n, 'index.ts')));
}

// A call by name (functionUrl('x'), invoke('x'), /functions/v1/x) or, in a file that builds function URLs from a variable
// (e.g. stripeConnect.js's callFunction(name)), any quoted function name: a dynamic call must never hide a website function.
function callsIn(text, names) {
  const dynamic = /functionUrl\(\s*[A-Za-z_$]|invoke\(\s*[A-Za-z_$]/.test(text);
  return names.filter((n) => new RegExp(`functionUrl\\(\\s*['"\`]${n}['"\`]|functions/v1/${n}\\b|invoke\\(\\s*['"\`]${n}['"\`]`).test(text)
    || (dynamic && new RegExp(`['"\`]${n}['"\`]`).test(text)));
}

function websiteFunctions() {
  const names = functionNames();
  const files = reachableFiles(path.join(ROOT, 'App.web.js'));
  const app = [...new Set(files.flatMap((f) => callsIn(fs.readFileSync(f, 'utf8'), names)))];
  const docsDir = path.join(ROOT, 'docs');
  const pages = fs.readdirSync(docsDir).filter((f) => f.endsWith('.html')).map((f) => fs.readFileSync(path.join(docsDir, f), 'utf8')).join('\n');
  const page = callsIn(pages, names);
  return { files: files.length, app: app.sort(), pages: page.sort(), all: [...new Set([...app, ...page])].sort(), names };
}

module.exports = { websiteFunctions, reachableFiles };
if (require.main === module) console.log(JSON.stringify(websiteFunctions(), (k, v) => (k === 'names' ? undefined : v), 1));
