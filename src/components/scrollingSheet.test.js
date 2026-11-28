// W4a (owner, 2026-11-28): no business sheet can push its top off a short window.
import fs from 'fs';
import path from 'path';
import { sheetMaxHeight, SHEET_MAX_HEIGHT_RATIO } from '../utils/sheetSize';

const dash = fs.readFileSync(path.join(__dirname, '..', 'screens', 'BusinessDashboardScreen.js'), 'utf8');

test('a sheet is never taller than the window allows (short desktop windows included)', () => {
  expect(sheetMaxHeight(568)).toBe(Math.round(568 * SHEET_MAX_HEIGHT_RATIO));
  expect(sheetMaxHeight(400)).toBeLessThan(400);
  expect(sheetMaxHeight(0)).toBe(240);
});

test('every dashboard bottom sheet scrolls: no plain View sheet is left', () => {
  expect(dash.replace('<View style={[styles.sheet, styles.offerSheet]}>', '')).not.toMatch(/<View style=\{\[?styles\.sheet[,}\]]/);
  // The 10 sheets that had no scroll container (Post Availability, create offer, address, Edit Profile, signature
  // experience, QR, business update, accept, alternative, decline) now use the shared one.
  expect((dash.match(/<ScrollingSheet style=\{styles\.sheet\}/g) || []).length).toBe(10);
  // The ones that already scrolled keep their own scroll (Make an Offer's dock, package, auto-reply policy).
  expect(dash).toMatch(/<View style=\{\[styles\.sheet, styles\.offerSheet\]\}>\s*\n\s*<ScrollView/);
  expect((dash.match(/<ScrollView style=\{styles\.sheet\} keyboardShouldPersistTaps="handled">/g) || []).length).toBe(2);
});

test('Post Availability: its required Title sits inside the scrolling sheet', () => {
  const at = dash.indexOf('handlePostAvailability');
  expect(at).toBeGreaterThan(-1);
  // Find the sheet whose submit calls handlePostAvailability and check it is a ScrollingSheet.
  const submit = dash.indexOf('onPress={handlePostAvailability}');
  const open = dash.lastIndexOf('<ScrollingSheet', submit);
  const close = dash.indexOf('</ScrollingSheet>', open);
  expect(open).toBeGreaterThan(-1);
  expect(submit).toBeLessThan(close);
});

test('taps inside a sheet work while the keyboard is up', () => {
  const src = fs.readFileSync(path.join(__dirname, 'ScrollingSheet.js'), 'utf8');
  expect(src).toMatch(/keyboardShouldPersistTaps="handled"/);
});
