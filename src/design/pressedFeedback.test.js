// One pressed look for every tap target, phone app + website (owner, 2026-12-05). React Native's and react-native-web's
// TouchableOpacity fade a held control to 0.2 by default (1,248 of 1,363 tap targets set no value: a held coral button's
// label dropped to ~1.3:1). Both defaults are patched to PRESSED_OPACITY; a Pressable uses pressedStyle(); nothing in the
// app may fade a control further than PRESSED_OPACITY.
import fs from 'fs';
import path from 'path';
import { PRESSED_OPACITY, pressedStyle } from '../constants/buttonStates';

const ROOT = path.join(__dirname, '../..');
const read = (p) => fs.readFileSync(p, 'utf8');

describe('pressed feedback (PRESSED_OPACITY)', () => {
  test('is visible feedback and keeps labels readable (0.8-0.9)', () => {
    expect(PRESSED_OPACITY).toBeGreaterThanOrEqual(0.8);
    expect(PRESSED_OPACITY).toBeLessThan(1);
    expect(pressedStyle(true)).toEqual({ opacity: PRESSED_OPACITY });
    expect(pressedStyle(false)).toBeNull();
    expect(pressedStyle(true, true)).toBeNull();
  });

  test('the phone app: React Native TouchableOpacity default is patched to PRESSED_OPACITY', () => {
    const src = read(require.resolve('react-native/Libraries/Components/Touchable/TouchableOpacity.js'));
    expect(src).toContain(`this.props.activeOpacity ?? ${PRESSED_OPACITY}, duration`);
    expect(src).not.toContain('this.props.activeOpacity ?? 0.2, duration');
    const patch = fs.readdirSync(path.join(ROOT, 'patches')).find((f) => /^react-native\+\d/.test(f));
    expect(patch).toBeTruthy();
    expect(read(path.join(ROOT, 'patches', patch))).toContain(`+    this._setOpacityTo(this.props.activeOpacity ?? ${PRESSED_OPACITY}, duration);`);
  });

  test('the website: react-native-web TouchableOpacity default (both module builds) is PRESSED_OPACITY', () => {
    for (const f of ['dist/exports/TouchableOpacity/index.js', 'dist/cjs/exports/TouchableOpacity/index.js']) {
      expect(read(require.resolve(`react-native-web/${f}`))).toContain(`activeOpacity : ${PRESSED_OPACITY}, duration`);
    }
  });

  test('no source fades a control further than PRESSED_OPACITY (activeOpacity or a Pressable opacity literal)', () => {
    const bad = [];
    const walk = (dir) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) walk(p);
        else if (p.endsWith('.js') && !p.includes('.test.')) {
          const s = read(p);
          for (const m of s.matchAll(/activeOpacity=\{\s*([\d.]+)\s*\}/g)) if (parseFloat(m[1]) < PRESSED_OPACITY) bad.push(`${p}: activeOpacity ${m[1]}`);
          for (const m of s.matchAll(/pressed\s*(?:&&[^?:]*)?\?\s*\{?\s*opacity:\s*([\d.]+)/g)) bad.push(`${p}: pressed opacity ${m[1]} (use pressedStyle)`);
          for (const m of s.matchAll(/opacity:\s*pressed\s*\?\s*([\d.]+)/g)) bad.push(`${p}: pressed opacity ${m[1]} (use pressedStyle)`);
        }
      }
    };
    walk(path.join(ROOT, 'src'));
    expect(bad).toEqual([]);
  });

  test('every tappable Pressable shows the pressed look (pressedStyle) or its own press animation (onPressIn)', () => {
    const bad = [];
    const walk = (dir) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) walk(p);
        else if (p.endsWith('.js') && !p.includes('.test.')) {
          const s = read(p);
          for (const m of s.matchAll(/<Pressable\b([\s\S]*?)<\/Pressable>/g)) {
            if (/onPress=/.test(m[1]) && !/pressedStyle\(|onPressIn=/.test(m[1])) bad.push(`${path.relative(ROOT, p)}:${s.slice(0, m.index).split('\n').length}`);
          }
        }
      }
    };
    walk(path.join(ROOT, 'src'));
    expect(bad).toEqual([]); // 2026-12-05: AppUpdateGate's Check again / notice actions had no pressed feedback at all
  });
});
