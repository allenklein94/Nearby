// Website accessibility (2026-12-04): React Native's accessibilityState reaches the DOM as ARIA through
// patches/react-native-web+0.21.2.patch (react-native-web 0.21 dropped it, so ~300 states were silent on the website).
import fs from 'fs';
import path from 'path';

const createDOMPropsModule = require('react-native-web/dist/cjs/modules/createDOMProps');
const createDOMProps = createDOMPropsModule.default || createDOMPropsModule;
const forwarded = require('react-native-web/dist/cjs/modules/forwardedProps');

test('the patch is installed (postinstall) and lets accessibilityState through View/Text/TextInput', () => {
  expect(fs.existsSync(path.join(__dirname, '../../patches/react-native-web+0.21.2.patch'))).toBe(true);
  expect(forwarded.accessibilityProps.accessibilityState).toBe(true);
});

test('expanded, checked, disabled, busy become aria-*; accessibilityState itself never reaches the DOM', () => {
  const p = createDOMProps('div', { accessibilityRole: 'button', accessibilityState: { expanded: true, checked: false, disabled: true, busy: true } });
  expect(p['aria-expanded']).toBe(true);
  expect(p['aria-checked']).toBe(false);
  expect(p['aria-disabled']).toBe(true);
  expect(p['aria-busy']).toBe(true);
  expect(p.accessibilityState).toBeUndefined();
});

test('selected = aria-selected on a tab or option, aria-pressed on a button', () => {
  expect(createDOMProps('div', { accessibilityRole: 'tab', accessibilityState: { selected: true } })['aria-selected']).toBe(true);
  expect(createDOMProps('div', { role: 'option', accessibilityState: { selected: false } })['aria-selected']).toBe(false);
  const button = createDOMProps('div', { accessibilityRole: 'button', accessibilityState: { selected: true } });
  expect(button['aria-pressed']).toBe(true);
  expect(button['aria-selected']).toBeUndefined();
});

test('an explicit aria-* prop wins; no state = nothing added', () => {
  expect(createDOMProps('div', { 'aria-expanded': false, accessibilityState: { expanded: true } })['aria-expanded']).toBe(false);
  const plain = createDOMProps('div', { accessibilityRole: 'button' });
  expect(Object.keys(plain).filter((k) => k.startsWith('aria-'))).toEqual([]);
});

test('the business dashboard tabs are a real tablist', () => {
  const src = fs.readFileSync(path.join(__dirname, '../screens/BusinessDashboardScreen.js'), 'utf8');
  // 2026-12-18: tabs built once, placed in a tablist View (wide web) or a tablist sideways ScrollView (phone widths)
  expect(src).toMatch(/const tabs = SECTIONS\.map[\s\S]{0,400}accessibilityRole="tab"\n\s+accessibilityState=\{\{ selected: section === s\.key \}\}/);
  expect(src).toMatch(/WEB_TABS\.row\]\} accessibilityRole="tablist">\{tabs\}<\/View>/);
  expect(src).toMatch(/<ScrollView horizontal[\s\S]{0,200}accessibilityRole="tablist">\n\s+\{tabs\}/);
});
