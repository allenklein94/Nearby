import fs from 'fs';
import path from 'path';
import { sectionTabFit } from './sectionTabFit';

describe('sectionTabFit (Business Mode tabs on phone widths, 2026-12-18)', () => {
  test('equal minimum share of the row; 11 px labels under 400 px', () => {
    expect(sectionTabFit(320, 5)).toEqual({ minTabWidth: 53, fontSize: 11 });
    expect(sectionTabFit(430, 5)).toEqual({ minTabWidth: 75, fontSize: 12 });
  });
  test('broken input never throws', () => {
    expect(sectionTabFit(undefined, 5)).toEqual({ minTabWidth: 0, fontSize: 12 });
    expect(sectionTabFit(100, 5).minTabWidth).toBeGreaterThanOrEqual(0);
  });
  test('the dashboard puts the tabs in a sideways-scrolling row on phone widths, one line per label', () => {
    const src = fs.readFileSync(path.join(__dirname, '../screens/BusinessDashboardScreen.js'), 'utf8');
    expect(src).toMatch(/sectionTabFit\(windowWidth, SECTIONS\.length\)/);
    expect(src).toMatch(/<ScrollView horizontal showsHorizontalScrollIndicator=\{false\} style=\{styles\.sectionTabsScroll\}/);
  });
});
