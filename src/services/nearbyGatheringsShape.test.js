// Found 2026-12-18 by the offline cover check: getNearbyGatheringsResult() put an un-awaited promise in `data`, so Discover
// crashed ("map is not a function") as soon as ONE gathering existed nearby (Build 89; production had none, so nobody saw it).
const fs = require('fs');
const path = require('path');
const parser = require('@babel/parser');
const traverse = require('@babel/traverse').default;

describe('getNearbyGatheringsResult with a real nearby gathering', () => {
  const ROW = { id: 'g1', host_id: 'h', title: 'Walk', interest_tag: 'Hiking', visibility: 'everyone', is_public: true, show_on_map: true,
    scheduled_at: new Date(Date.now() + 3600e3).toISOString(), attendees: [] };
  function query(table, rows) {
    const q = {};
    for (const m of ['select', 'order', 'in', 'eq', 'neq', 'or', 'gte', 'gt', 'limit', 'single', 'maybeSingle']) q[m] = () => q;
    q.then = (res) => Promise.resolve({ data: rows ?? (table === 'gatherings' ? [ROW] : []), error: null }).then(res);
    return q;
  }
  beforeEach(() => {
    jest.resetModules();
    jest.doMock('expo-location', () => ({}));
    jest.doMock('expo-crypto', () => ({ randomUUID: jest.fn() }));
    jest.doMock('expo-image-picker', () => ({}));
    jest.doMock('expo-file-system/legacy', () => ({}));
    jest.doMock('expo-constants', () => ({ expoConfig: { extra: {} } }));
    jest.doMock('react-native', () => ({ Linking: { openURL: jest.fn() }, Platform: { OS: 'ios' } }));
    jest.doMock('./userLocation', () => ({ getUserLocation: jest.fn(async () => ({ coords: { latitude: 1, longitude: 1 } })), requireUserLocation: jest.fn() }));
    jest.doMock('./supabase', () => ({ supabase: {
      auth: { getSession: async () => ({ data: { session: { user: { id: 'me' } } } }) },
      from: query,
      rpc: (fn) => query(null, fn === 'get_bounded_nearby_gathering_ids' ? [{ id: 'g1' }]
        : fn === 'get_gathering_distances' ? [{ id: 'g1', distance_miles: 0.5, fuzzed_lat: 1, fuzzed_lng: 1 }] : []),
    } }));
  });
  test.each(['getNearbyGatheringsResult', 'getNearbyGatherings'])('%s gives a list, never a promise', async (fn) => {
    const r = await require('./gatherings')[fn]('wide');
    const list = fn === 'getNearbyGatherings' ? r : r.data;
    if (r.error) throw r.error; // a failed read would look like an empty list
    expect(Array.isArray(list)).toBe(true);
    expect(list.map((g) => g.id)).toEqual(['g1']);
    expect(list[0].distanceMiles).toBe(0.5);
  });
});

// The same mistake anywhere: an async function's un-awaited result used as a value (object field, member of it, spread, JSX,
// arithmetic/logic). `const p = f()` then awaiting p, and `.then/.catch/.finally`, are fine.
test('no un-awaited async result is used as a value anywhere in the app', () => {
  const root = path.join(__dirname, '..');
  const files = [];
  (function walk(d) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p); else if (e.name.endsWith('.js') && !/\.(test|journey|live|compat)\.js$/.test(e.name)) files.push(p);
    }
  }(root));
  const isAsync = (n) => !!n && /Function/.test(n.type) && n.async === true;
  const asts = new Map(); const exported = new Map();
  for (const f of files) {
    const ast = parser.parse(fs.readFileSync(f, 'utf8'), { sourceType: 'module', plugins: ['jsx'] });
    asts.set(f, ast);
    exported.set(f, new Set(ast.program.body.map((n) => n.declaration ?? n).flatMap((n) => (n.type === 'FunctionDeclaration'
      ? (isAsync(n) ? [n.id?.name] : []) : n.type === 'VariableDeclaration' ? n.declarations.filter((d) => isAsync(d.init)).map((d) => d.id.name) : []))));
  }
  const bad = []; let seen = 0;
  for (const f of files) {
    traverse(asts.get(f), { CallExpression(p) {
      if (p.node.callee.type !== 'Identifier') return;
      const b = p.scope.getBinding(p.node.callee.name);
      if (!b) return;
      let a = false;
      if (b.path.isFunctionDeclaration()) a = isAsync(b.path.node);
      else if (b.path.isVariableDeclarator()) a = isAsync(b.path.node.init);
      else if (b.path.isImportSpecifier() && b.path.parent.source.value.startsWith('.')) {
        const t = path.resolve(path.dirname(f), b.path.parent.source.value);
        a = !!exported.get([t, `${t}.js`].find((x) => exported.has(x)))?.has(b.path.node.imported.name);
      }
      if (!a) return;
      seen += 1;
      const q = p.parent;
      if ((q.type === 'ObjectProperty' && q.value === p.node) || ['SpreadElement', 'JSXExpressionContainer', 'TemplateLiteral', 'BinaryExpression', 'UnaryExpression'].includes(q.type)
        || (q.type === 'MemberExpression' && !['then', 'catch', 'finally'].includes(q.property.name))) bad.push(`${path.relative(root, f)}:${p.node.loc.start.line} ${p.node.callee.name}`);
    } });
  }
  expect(seen).toBeGreaterThan(1000);
  expect(bad).toEqual([]);
});
