// Test helper (not imported by the app). Finds text or icons coloured white that sit ON a coral fill
// (backgroundColor colors.primary), by JSX nesting and StyleSheet.create keys. Option B (owner, 2026-12-05): text on the
// coral fill is colors.onPrimary (dark). Static analysis: catches the common shapes (style keys, inline objects, the color=
// prop, conditionals); a colour passed through a variable is not followed (the website contrast sweep covers rendering).
/* eslint-disable global-require */
const fs = require('fs');
const path = require('path');

const WHITE = /^(#fff|#ffffff|white)$/i;
const isPrimary = (n) => n && n.type === 'MemberExpression' && n.property.name === 'primary' && n.object.name === 'colors';
const isWhite = (n) => n && n.type === 'StringLiteral' && WHITE.test(n.value);
function anyIn(n, pred) {
  if (!n) return false; if (pred(n)) return true;
  if (n.type === 'ConditionalExpression') return anyIn(n.consequent, pred) || anyIn(n.alternate, pred);
  if (n.type === 'LogicalExpression') return anyIn(n.right, pred) || anyIn(n.left, pred);
  return false;
}
function whiteLits(v, out) {
  if (!v) return out;
  if (isWhite(v)) out.push(v);
  else if (v.type === 'ConditionalExpression') { whiteLits(v.consequent, out); whiteLits(v.alternate, out); }
  else if (v.type === 'LogicalExpression') whiteLits(v.right, out);
  else if (v.type === 'JSXExpressionContainer') whiteLits(v.expression, out);
  return out;
}

function scanFile(file, { parser, traverse }) {
  const code = fs.readFileSync(file, 'utf8');
  if (!/colors\.primary\b/.test(code)) return [];
  const ast = parser.parse(code, { sourceType: 'module', plugins: ['jsx'] });
  const styles = {};
  traverse(ast, { CallExpression(p) {
    const c = p.node.callee;
    if (!(c.type === 'MemberExpression' && c.object.name === 'StyleSheet' && c.property.name === 'create')) return;
    const obj = p.node.arguments[0]; if (!obj || obj.type !== 'ObjectExpression') return;
    for (const prop of obj.properties) {
      if (prop.type !== 'ObjectProperty' || prop.value.type !== 'ObjectExpression') continue;
      const e = styles[prop.key.name || prop.key.value] = { bg: false, white: false };
      for (const q of prop.value.properties) {
        if (q.type !== 'ObjectProperty') continue;
        if (q.key.name === 'backgroundColor' && anyIn(q.value, isPrimary)) e.bg = true;
        if (q.key.name === 'color' && isWhite(q.value)) e.white = true;
      }
    }
  } });
  function info(expr, acc = { bg: false, white: [], overrides: false }) {
    if (!expr) return acc;
    switch (expr.type) {
      case 'JSXExpressionContainer': return info(expr.expression, acc);
      case 'ArrayExpression': expr.elements.forEach((x) => info(x, acc)); return acc;
      case 'ConditionalExpression': info(expr.consequent, acc); info(expr.alternate, acc); return acc;
      case 'LogicalExpression': info(expr.left, acc); info(expr.right, acc); return acc;
      case 'MemberExpression': {
        const s = styles[expr.property.name];
        if (s && expr.object.name && /tyles$|^s$/.test(expr.object.name)) { if (s.bg) acc.bg = true; if (s.white) acc.white.push(expr); }
        return acc;
      }
      case 'ObjectExpression':
        for (const q of expr.properties) {
          if (q.type !== 'ObjectProperty') continue;
          if (q.key.name === 'backgroundColor' && anyIn(q.value, isPrimary)) acc.bg = true;
          if (q.key.name === 'color') { const w = whiteLits(q.value, []); if (w.length) acc.white.push(...w); else acc.overrides = true; }
        }
        return acc;
      default: return acc;
    }
  }
  const hits = [];
  const line = (n) => code.slice(0, n.start).split('\n').length;
  function visit(el, on) {
    let here = on;
    if (el.type === 'JSXElement') {
      const attrs = el.openingElement.attributes.filter((a) => a.type === 'JSXAttribute');
      const sa = attrs.find((a) => a.name.name === 'style');
      const i = info(sa && sa.value);
      if (i.bg) here = true;
      else if (sa && /backgroundColor/.test(code.slice(sa.start, sa.end))) here = false;
      if (here && !i.overrides) i.white.forEach((w) => hits.push(`${path.basename(file)}:${line(w)}`));
      const ca = attrs.find((a) => a.name.name === 'color');
      if (here && ca) whiteLits(ca.value && ca.value.type === 'StringLiteral' ? ca.value : ca.value, []).forEach((w) => hits.push(`${path.basename(file)}:${line(w)}`));
    }
    for (const k of el.children || []) {
      if (k.type === 'JSXElement' || k.type === 'JSXFragment') visit(k, here);
      else if (k.type === 'JSXExpressionContainer' && k.expression && k.expression.type !== 'JSXEmptyExpression') {
        traverse(k.expression, { noScope: true, enter(p) { if (p.node.type === 'JSXElement' || p.node.type === 'JSXFragment') { visit(p.node, here); p.skip(); } } }, null, {});
      }
    }
  }
  // A root = JSX with no enclosing JSX, or JSX inside a prop (renderItem={...}, ListHeaderComponent=...): those templates
  // are never children of the element, so visit() would not reach them (2026-12-05: chat bubbles were missed this way).
  traverse(ast, { JSXElement(p) {
    const up = p.findParent((q) => q.isJSXElement() || q.isJSXFragment() || q.isJSXAttribute());
    if (up && !up.isJSXAttribute()) return;
    visit(p.node, false); // no p.skip(): props holding JSX must still be reached
  } });
  return hits;
}

function scan(dir, deps) {
  const files = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(d, e.name);
    if (e.isDirectory()) return files(p);
    return /\.js$/.test(e.name) && !/\.test\.js$/.test(e.name) && e.name !== 'onPrimaryScan.js' ? [p] : [];
  });
  return files(dir).flatMap((f) => scanFile(f, deps));
}
module.exports = { scan };
