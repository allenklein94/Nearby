// W4b (owner, 2026-11-28): saving a business setting never reloads the dashboard or replaces it with the spinner.
import fs from 'fs';
import path from 'path';
import { isFirstLoad, partnerSettingsKey, settingsChanged } from '../utils/dashboardRefresh';

const src = fs.readFileSync(path.join(__dirname, 'BusinessDashboardScreen.js'), 'utf8');

describe('refresh rules', () => {
  const p = { id: 'b1', price_level: null, booking_mode: 'walk_in', attributes: ['patio'] };
  test('a saved setting is a settings change of the same business', () => {
    expect(settingsChanged(partnerSettingsKey(p), partnerSettingsKey({ ...p, price_level: '$$' }))).toBe(true);
  });
  test('the first value and a switch to another business are not', () => {
    expect(settingsChanged(null, partnerSettingsKey(p))).toBe(false);
    expect(settingsChanged(partnerSettingsKey(p), partnerSettingsKey({ ...p, id: 'b2' }))).toBe(false);
  });
  test('an unchanged object (same values, new object) is no change', () => {
    expect(settingsChanged(partnerSettingsKey(p), partnerSettingsKey({ ...p }))).toBe(false);
  });
  test('field order never matters', () => {
    expect(partnerSettingsKey({ id: 'b1', a: 1, b: 2 })).toBe(partnerSettingsKey({ b: 2, id: 'b1', a: 1 }));
  });
  test('spinner only before the first load of that business', () => {
    expect(isFirstLoad(null, 'b1')).toBe(true);
    expect(isFirstLoad('b1', 'b1')).toBe(false);
    expect(isFirstLoad('b1', 'b2')).toBe(true);
  });
});

describe('the dashboard follows them', () => {
  test('the full reload is keyed on the business id, never the partner object', () => {
    expect(src).toMatch(/const partnerId = selectedPartner\?\.id \|\| null;/);
    expect(src).not.toMatch(/\}, \[selectedPartner\]\)\s*\n\s*\);/); // no useFocusEffect(useCallback(..., [selectedPartner]))
    const focus = src.slice(src.indexOf('const partnerId = selectedPartner?.id'), src.indexOf('const lastSettings = useRef(null);'));
    expect(focus).toMatch(/\}, \[partnerId\]\)\s*\n\s*\);/);
    expect(focus).not.toMatch(/selectedPartner\.id/);
  });
  test('loadStats sets the spinner and page error only on a first load', () => {
    const body = src.slice(src.indexOf('async function loadStats(partnerId)'), src.indexOf('async function loadOffers('));
    expect(body).toMatch(/if \(first\) setLoading\(true\);/);
    expect(body).toMatch(/if \(first\) setLoadError\(true\);/);
    expect(body).not.toMatch(/^\s*setLoading\(true\);/m);
  });
  test('nothing else switches the page spinner on', () => {
    expect((src.match(/setLoading\(true\)/g) || []).length).toBe(1);
  });
  test('a settings change refreshes only the match fit', () => {
    const eff = src.slice(src.indexOf('const lastSettings = useRef(null);'), src.indexOf('}, [selectedPartner]);', src.indexOf('const lastSettings = useRef(null);')));
    expect(eff).toMatch(/loadMatchFit\(id\)/);
    expect((eff.match(/load[A-Z]\w+\(/g) || [])).toEqual(['loadMatchFit(']);
  });
});

describe('save feedback (W4b)', () => {
  const body = (name) => {
    const i = src.indexOf(`function ${name}(`);
    return src.slice(i, src.indexOf('\n  }\n', i));
  };
  test.each([
    'savePerTapSetting', 'handlePickBookingMode', 'handlePickPriceLevel', 'handleSaveTypicalSpend', 'handleSaveMaxGroupSize',
    'handleSaveSpaceCapacity', 'handleSaveAccommodations', 'handleConfirmCategorySuggestion', 'handleSavePulse',
    'handleSaveProfile', 'handleSavePriorityAttributes', 'handleConfirmRedemption',
  ])('%s confirms a successful save, inside its try (never before the server answers)', (name) => {
    const b = body(name);
    const tryAt = b.indexOf('try {');
    const catchAt = b.indexOf('} catch');
    const toastAt = b.search(/showSuccessToast\(t\('ui\.bizDash1\.(saved|confirmed)'\)/);
    expect(toastAt).toBeGreaterThan(tryAt);
    expect(toastAt).toBeLessThan(catchAt);
  });
  test('hours confirm through the dashboard', () => {
    expect(src).toMatch(/onSaved=\{\(hours\) => \{ setSelectedPartner\([^\n]*showSuccessToast\(t\('ui\.bizDash1\.saved'\)\); \}\}/);
  });
  test('Save-button rows keep the typed value on failure (draft cleared only after success)', () => {
    for (const [name, clear] of [['handleSaveTypicalSpend', 'setSpendDraft(null)'], ['handleSaveMaxGroupSize', 'setMaxGroupDraft(null)']]) {
      const b = body(name);
      expect(b.indexOf(clear)).toBeLessThan(b.indexOf('} catch'));
      expect(b.slice(b.indexOf('} catch'))).not.toContain(clear);
    }
  });
});
