// D7 Option B (owner approved 2026-12-06): contrast, sizes, icons and wiring of the one quick-pick tile.
const fs = require('fs');
const path = require('path');
const { lightColors, darkColors } = require('../theme');
const { CATEGORY_STYLES } = require('../constants/gatheringCategoryStyles');
const { QUICK_PICK_ICON_BY_CATEGORY } = require('../constants/quickPickIcons');
const t = require('./quickPickTile');

const glyphs = require('@expo/vector-icons/build/vendor/react-native-vector-icons/glyphmaps/Ionicons.json');
const palette = [...new Set(Object.values(CATEGORY_STYLES).map((s) => s.color))];
const modes = [['light', false, lightColors], ['dark', true, darkColors]];

describe('colours: every category colour, both modes', () => {
  test.each(modes)('%s', (_, isDark, c) => {
    for (const color of palette) {
      const tone = t.quickPickTileColors(color, { isDark, screen: c.background, text: c.textPrimary });
      expect(t.contrast(tone.label, tone.background)).toBeGreaterThanOrEqual(t.MIN_LABEL_CONTRAST);
      expect(t.contrast(tone.icon, tone.background)).toBeGreaterThanOrEqual(t.MIN_ICON_CONTRAST);
      expect(tone.background).not.toBe(c.background.toUpperCase()); // never plain white / plain screen
    }
  });
  test('the icon keeps its hue (not plain black or white)', () => {
    for (const [, isDark, c] of modes) for (const color of palette) {
      const { icon } = t.quickPickTileColors(color, { isDark, screen: c.background, text: c.textPrimary });
      expect(['#000000', '#FFFFFF']).not.toContain(icon);
    }
  });
  test('tint stays subtle (owner: subtle backgrounds)', () => {
    expect(t.QUICK_PICK_TINT.light).toBeLessThanOrEqual(0.2);
    expect(t.QUICK_PICK_TINT.dark).toBeLessThanOrEqual(0.3);
  });
});

describe('icons', () => {
  test('every icon name exists', () => {
    for (const n of [...Object.values(t.QUICK_PICK_ICON_BY_ACTIVITY), ...Object.values(QUICK_PICK_ICON_BY_CATEGORY)]) expect(glyphs).toHaveProperty([n]);
  });
  test('activities that share a category colour get different icons', () => {
    const icon = (label, category) => t.quickPickIcon({ label, category });
    const foodie = ['Dinner', 'Lunch', 'Breakfast'].map((l) => icon(l, 'Foodie'));
    expect(new Set(foodie).size).toBe(3);
    expect(icon('Walk', 'Outdoors')).not.toBe(icon('Beach Cleanup', 'Outdoors'));
    expect(icon('Morning Run', 'Fitness')).not.toBe(icon('Walk', 'Outdoors'));
    expect(icon('Coffee', 'Coffee')).toBe('cafe-outline');
  });
});

describe('one component, behaviour unchanged', () => {
  const home = fs.readFileSync(path.join(__dirname, '../screens/HomeScreen.js'), 'utf8');
  test('Home quick picks render QuickPickTile with the same tap and label', () => {
    expect(home).toMatch(/<QuickPickTile key=\{item\.label\} item=\{item\} label=\{quickPickLabel\(item, language\)\} onPress=\{\(\) => handleQuickAction\(item\)\} \/>/);
    expect(home).not.toMatch(/quickActionIconWrap/);
  });
  test('fixed width, two-line label, larger icon than before (20)', () => {
    expect(t.QUICK_PICK_TILE.iconSize).toBeGreaterThan(20);
    const comp = fs.readFileSync(path.join(__dirname, '../components/QuickPickTile.js'), 'utf8');
    expect(comp).toMatch(/numberOfLines=\{2\}/);
    expect(comp).toMatch(/accessibilityRole="button"/);
    expect(comp).toMatch(/minHeight: QUICK_PICK_TILE\.minHeight/);
  });
});

describe('no generic star where Nearby knows the activity (D7 Option B)', () => {
  const { iconNameForCategory, QUICK_PICK_ICON_BY_GROUP } = require('../constants/quickPickIcons');
  const { CATEGORY_GROUPS } = require('../constants/gatheringCategories');
  test('every styled category and every grouped tag has a real icon', () => {
    for (const tag of Object.keys(CATEGORY_STYLES)) expect([tag, iconNameForCategory(tag)]).not.toEqual([tag, 'star-outline']);
    for (const g of CATEGORY_GROUPS) for (const tag of g.tags) expect([tag, iconNameForCategory(tag)]).not.toEqual([tag, 'star-outline']);
    for (const n of Object.values(QUICK_PICK_ICON_BY_GROUP)) expect(glyphs).toHaveProperty([n]);
    expect(iconNameForCategory('Live Music')).toBe('musical-note-outline');
  });
});

describe('Start Something grid shares the rule (owner 2026-12-06: equivalent quick-pick tiles)', () => {
  const src = fs.readFileSync(path.join(__dirname, '../components/StartSomethingModal.js'), 'utf8');
  test('non-photo tiles take the shared colours, every tile the shared icon', () => {
    expect(src).toMatch(/quickPickTileColors\(categoryColor, \{ isDark, screen: colors\.background, text: colors\.textPrimary \}\)/);
    expect(src).not.toMatch(/\$\{categoryColor\}20/);
    expect(src).not.toMatch(/iconNameForOption/);
    expect((src.match(/quickPickIcon\(item\)/g) || []).length).toBe(2);
  });
  test('options without a category keep their own icons (Something Else, cuisines)', () => {
    expect(t.quickPickIcon({ label: 'Something Else' })).toBe('ellipsis-horizontal-outline');
    expect(t.quickPickIcon({ label: 'Pizza' })).toBe('pizza-outline');
  });
});
