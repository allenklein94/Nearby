// F4 (owner, 2026-12-04; staging finding: coral text 2.66:1, white on coral 2.8:1): Nearby's coral meets WCAG AA in light and
// dark mode through three shared tokens (src/theme.js), never per-screen overrides:
//   brand (decoration only), primary (fills/borders: white text on it >= 4.5:1, >= 3:1 against the page),
//   primaryText (coral as text/icon: >= 4.5:1 on every surface incl. the coral tint).
import fs from 'fs';
import path from 'path';
import { lightColors, darkColors } from '../theme';
import { webReadableColors } from '../utils/webLayout';

jest.mock('react-native', () => ({ Platform: { OS: 'ios' } }));

function rgb(hex) { return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255); }
function parse(c) {
  if (c.startsWith('#')) return { rgb: rgb(c), a: 1 };
  const m = c.match(/rgba?\(([^)]+)\)/)[1].split(',').map((x) => parseFloat(x));
  return { rgb: m.slice(0, 3).map((v) => v / 255), a: m[3] ?? 1 };
}
function over(fg, bg) { // an rgba tint painted on an opaque surface
  const f = parse(fg); const b = rgb(bg);
  return '#' + f.rgb.map((v, i) => Math.round((f.a * v + (1 - f.a) * b[i]) * 255).toString(16).padStart(2, '0')).join('');
}
function lum(hex) {
  return rgb(hex).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
    .reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
}
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)]; return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };

const MODES = { light: lightColors, dark: darkColors };
const surfaces = (c) => [c.background, c.surface, c.surfaceElevated];
const tinted = (c) => surfaces(c).map((s) => over(c.primaryMuted, s));

describe.each(Object.entries(MODES))('%s mode coral', (_n, app) => {
  for (const [where, c] of [['app', app], ['website', webReadableColors(app, _n === 'dark', true)]]) {
    test(`${where}: coral text and icons >= 4.5:1 on every surface and on the coral tint`, () => {
      for (const bg of [...surfaces(c), ...tinted(c)]) expect(ratio(c.primaryText, bg)).toBeGreaterThanOrEqual(4.5);
    });
    test(`${where}: white text on a coral button >= 4.5:1; the button >= 3:1 against the page`, () => {
      expect(ratio('#FFFFFF', c.primary)).toBeGreaterThanOrEqual(4.5);
      for (const bg of surfaces(c)) expect(ratio(c.primary, bg)).toBeGreaterThanOrEqual(3);
    });
  }
  test('the brand coral itself is unchanged (identity), used only as decoration', () => {
    expect(app.brand).toBe(_n === 'light' ? '#FF6B5B' : '#ff4d6d');
  });
  test('coral on an inverted banner (textPrimary background) >= 4.5:1', () => {
    expect(ratio(app.primaryOnInverse, app.textPrimary)).toBeGreaterThanOrEqual(4.5);
  });
  test('success (✓ lines) >= 4.5:1 on every surface', () => {
    for (const bg of surfaces(app)) expect(ratio(app.success, bg)).toBeGreaterThanOrEqual(4.5);
  });
});

// Every place coral is a TEXT or ICON colour reads primaryText: a style `color:`, or the color= / tintColor= /
// placeholderTextColor= props (Text, Ionicons, ActivityIndicator, tab labels). Fills, borders and switch tracks use primary.
const SRC = path.join(__dirname, '..');
function files(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return files(p);
    return /\.js$/.test(e.name) && !/\.test\.js$/.test(e.name) ? [p] : [];
  });
}
const PROP = /(?<![A-Za-z])color:\s*([^,}\n]*)/g;
const JSX = /(?<![A-Za-z])(?:color|tintColor|placeholderTextColor)=\{([^}\n]*)/g;
const TINT = /(?<![A-Za-z])[a-zA-Z]*TintColor:\s*([^,}\n]*)/g;
// Decoration drawn with the action coral by locked design (not text): item 25/12's outline glow.
const DECORATION = /<AssemblyGlow\s*$/;
const CORAL = /\bcolors\.(primary|brand)\b(?!Muted|Text)/;

test('no text or icon is coloured with the fill coral (primary) or the brand coral', () => {
  const offenders = [];
  for (const f of files(SRC)) {
    const s = fs.readFileSync(f, 'utf8');
    for (const re of [PROP, JSX, TINT]) {
      for (const m of s.matchAll(re)) if (CORAL.test(m[1]) && !DECORATION.test(s.slice(Math.max(0, m.index - 40), m.index))) offenders.push(`${path.relative(SRC, f)}: ${m[0].trim()}`);
    }
  }
  expect(offenders).toEqual([]);
});

test('the brand coral is never under text (no backgroundColor: colors.brand)', () => {
  const hits = files(SRC).filter((f) => /backgroundColor:\s*colors\.brand\b/.test(fs.readFileSync(f, 'utf8')));
  expect(hits).toEqual([]);
});

test('every mode defines the three coral roles', () => {
  for (const c of Object.values(MODES)) for (const k of ['brand', 'primary', 'primaryText', 'primaryMuted']) expect(c[k]).toBeTruthy();
});

test('the static website pages use the same three coral roles (text never var(--primary))', () => {
  const docs = path.join(__dirname, '../../docs');
  for (const f of ['business.html', 'invite.html', 'occasion-invite.html', 'shared-night.html']) {
    const s = fs.readFileSync(path.join(docs, f), 'utf8');
    expect([f, /(?<![a-z-])color:\s*var\(--primary\)/.test(s)]).toEqual([f, false]);
    expect(s).toMatch(/--primary: #DC2E2E;[\s\S]*--primary-text: #C22424;/);
    expect(s).toMatch(/--primary: #DE2150;[\s\S]*--primary-text: #FC7383;/);
  }
});
