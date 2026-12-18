// W4 (owner, 2026-11-28): desktop layout of the business website. The phone layout must stay untouched, secondary text on
// the website must meet WCAG AA, and every website screen uses the header aligned to the content column.
jest.mock('react-native', () => ({ Platform: { OS: 'ios' } }));
const fs = require('fs');
const path = require('path');
import {
  webFrameStyle, webSheetStyle, webControlStyle, webReadableColors, webSectionTabStyles, webCardGridStyles, webFieldStyle,
  WEB_GRID_MIN, WEB_FIELD_MAX, WEB_TEXTAREA_MAX, webTextAreaStyle, WEB_FORM_MAX, webFormFrameStyle,
  WEB_FRAME_MAX, WEB_SHEET_MAX, WEB_CONTROL_MAX, WEB_TEXT_TERTIARY,
} from './webLayout';
import { lightColors, darkColors } from '../theme';

const lum = (hex) => {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)]; return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

describe('W4 web layout helpers', () => {
  test('off the web every helper leaves the phone layout alone', () => {
    expect(webFrameStyle(false)).toBeNull();
    expect(webSheetStyle(false)).toBeNull();
    expect(webControlStyle(false)).toBeNull();
    expect(webSectionTabStyles(1440, false)).toBeNull();
    expect(webReadableColors(lightColors, false, false)).toBe(lightColors);
  });
  test('on the web: centred, capped widths in a sensible order', () => {
    expect(webFrameStyle(true)).toMatchObject({ maxWidth: WEB_FRAME_MAX, alignSelf: 'center' });
    expect(webSheetStyle(true)).toMatchObject({ maxWidth: WEB_SHEET_MAX, alignSelf: 'center' });
    expect(webControlStyle(true)).toMatchObject({ maxWidth: WEB_CONTROL_MAX, alignSelf: 'flex-start' });
    expect(WEB_CONTROL_MAX).toBeLessThan(WEB_SHEET_MAX);
    expect(WEB_SHEET_MAX).toBeLessThan(WEB_FRAME_MAX);
  });
  test('website secondary text meets 4.5:1 on the page and on cards, light and dark (the app palette is unchanged)', () => {
    expect(contrast(WEB_TEXT_TERTIARY.light, lightColors.background)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(WEB_TEXT_TERTIARY.light, lightColors.surface)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(WEB_TEXT_TERTIARY.dark, darkColors.background)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(WEB_TEXT_TERTIARY.dark, darkColors.surface)).toBeGreaterThanOrEqual(4.5);
    expect(webReadableColors(lightColors, false, true).textTertiary).toBe(WEB_TEXT_TERTIARY.light);
    expect(webReadableColors(darkColors, true, true).textTertiary).toBe(WEB_TEXT_TERTIARY.dark);
    expect(webReadableColors(lightColors, false, true).textPrimary).toBe(lightColors.textPrimary);
  });
});

describe('W4 website screens', () => {
  const nav = read('navigation/BusinessWebNavigator.js');
  test('every screen with a header uses the aligned website header, never the full-width native one', () => {
    expect(nav).not.toMatch(/headerShown: true,/);
    expect(nav).not.toMatch(/headerStyle:/);
    const screens = nav.match(/<Stack\.Screen name="[A-Za-z]+"/g).length;
    // formPage(...) = webPageOptions + a capped form column (one definition, counted once per screen that uses it).
    const withHeader = (nav.match(/options=\{(?:\(\{ route \}\) => )?(?:webPageOptions|formPage)\(/g) || []).length;
    expect(nav).toMatch(/const formPage = \(title\) => \(\{ \.\.\.webPageOptions\(title, undefined, \{ form: true \}\)/);
    // 2026-12-05: a form page's header sits on the same 680 px column as its form (WebPageHeader `form`).
    expect(read('components/WebPageHeader.js')).toMatch(/form \? webFormFrameStyle\(true\) : webFrameStyle\(true\)/);
    expect(withHeader).toBe(screens - 3); // Login, CompleteProfile, BusinessWebHome draw their own top
  });
  test('the page colour fills the whole window (no grey bands beside the column)', () => {
    expect(nav).toMatch(/<NavigationContainer ref=\{navRef\} theme=\{navTheme\}/);
    expect(nav).toMatch(/background: colors\.background/);
  });
  test('Sign Out stays in the dashboard + admin headers (W5)', () => {
    expect(nav).toMatch(/webPageOptions\('Business Dashboard', \(\) => <BusinessSignOutButton \/>\)/);
    expect(nav).toMatch(/webPageOptions\('Admin review', \(\) => <BusinessSignOutButton \/>\)/);
  });
  test('the header keeps a screen\'s own headerRight + title (Conversation, CommunityChat, ViewProfile)', () => {
    const h = read('components/WebPageHeader.js');
    expect(h).toMatch(/options\.headerRight \? options\.headerRight\(/);
    expect(h).toMatch(/options\.title \?\? title/);
  });
  test('dashboard: desktop tabs, sized picker + notice', () => {
    const d = read('screens/BusinessDashboardScreen.js');
    expect(d).toMatch(/WEB_TABS \? WEB_TABS\.tab : \[styles\.sectionTabScroll, \{ minWidth: fit\.minTabWidth \}\]/); // phone widths: scrolling row (2026-12-18)
    expect(webSectionTabStyles(1440, true).tab.flex).toBeUndefined(); // never a flex override (zero-width tabs on web)
    expect(webSectionTabStyles(390, true)).toBeNull(); // a narrow browser keeps the phone tabs (no sideways scroll)
    expect(webSectionTabStyles(720, true)).not.toBeNull();
    expect(d).toMatch(/webSectionTabStyles\(windowWidth\)/);
    expect(d).toMatch(/styles\.partnerSelector, webControlStyle\(\)/);
    expect(d).toMatch(/styles\.addressBanner, WEB_BANNER/);
  });
});

describe('W4 card grid + page fields (owner, 2026-11-29)', () => {
  test('phone and narrow windows: one card per row, fields unchanged', () => {
    expect(webCardGridStyles(1440, false)).toBeNull();
    expect(webCardGridStyles(WEB_GRID_MIN - 1, true)).toBeNull();
    expect(webCardGridStyles(390, true)).toBeNull();
    expect(webFieldStyle(false)).toBeNull();
  });
  test('wide window: two across, wrapping; page fields capped below the sheet width', () => {
    const g = webCardGridStyles(WEB_GRID_MIN, true);
    expect(g.grid).toMatchObject({ flexDirection: 'row', flexWrap: 'wrap' });
    expect(g.item.width).toBe('49%');
    expect(webFieldStyle(true)).toEqual({ maxWidth: WEB_FIELD_MAX });
    expect(WEB_FIELD_MAX).toBeLessThan(WEB_SHEET_MAX);
    // F3 (owner 2026-12-04): a paragraph box on a page is capped between 640 and 720, never the 1040 column; phone = none.
    expect(WEB_TEXTAREA_MAX).toBeGreaterThanOrEqual(640);
    expect(WEB_TEXTAREA_MAX).toBeLessThanOrEqual(720);
    expect(webTextAreaStyle(true)).toEqual({ maxWidth: WEB_TEXTAREA_MAX, width: '100%' });
    expect(webTextAreaStyle(false)).toBeNull();
    expect(require('fs').readFileSync(require('path').join(__dirname, '../components/TellNearbyBusinessCard.js'), 'utf8')).toMatch(/style=\{\[styles\.input, webTextAreaStyle\(\)\]\}/);
    // Staging run 2026-12-05: the website's four form screens cap their whole column at the same width (one rule, in the navigator).
    expect(WEB_FORM_MAX).toBe(WEB_TEXTAREA_MAX);
    expect(webFormFrameStyle(true)).toEqual({ width: '100%', maxWidth: WEB_FORM_MAX, alignSelf: 'center' });
    expect(webFormFrameStyle(false)).toBeNull();
    const nav = require('fs').readFileSync(require('path').join(__dirname, '../navigation/BusinessWebNavigator.js'), 'utf8');
    for (const name of ['CreateGathering', 'EditGathering', 'CreateCommunity', 'EditCommunity']) {
      expect(nav).toMatch(new RegExp(`name="${name}"[^\\n]*options=\\{formPage\\(`));
    }
  });
  test('dashboard: grid only on postings, packages and rewards; never Opportunities or Bookings', () => {
    const src = read('screens/BusinessDashboardScreen.js');
    expect((src.match(/<View style=\{WEB_GRID\?\.grid\}>\{(\w+)\.map/g) || []).map((m) => m.match(/\{(\w+)\.map/)[1]))
      .toEqual(['myAvailability', 'myOccasionPackages', 'offers']);
  });
  test('dashboard: every text field outside a sheet carries the page field cap', () => {
    const lines = read('screens/BusinessDashboardScreen.js').split('\n');
    let depth = 0; const missing = [];
    lines.forEach((l, i) => {
      if (/<Modal|<ScrollingSheet/.test(l)) depth += 1;
      if (/<\/Modal>|<\/ScrollingSheet>/.test(l)) depth -= 1;
      if (l.includes('<TextInput') && depth <= 0 && !lines[i + 1].includes('WEB_FIELD')) missing.push(i + 1);
    });
    expect(missing).toEqual([]);
  });
});

