// D7 Option B (owner approved 2026-12-06): quick-pick tiles washed in their category colour, with a large icon in that
// colour in both light and dark mode. ONE rule for the tile's colours, sizes and icon, read by components/QuickPickTile.js.
// Colours are computed as opaque blends over the screen background, so contrast can be checked exactly:
//   label (textPrimary) on the tile >= 4.5:1 (WCAG AA text); icon on the tile >= 3:1 (WCAG non-text).
// The icon keeps its category hue: darkened (light mode) or lightened (dark mode) only as far as needed to reach 3:1.
// No new colour per activity (owner: not chaotic); activities that share a category colour get their own icon instead.
import { iconNameForCategory } from '../constants/quickPickIcons';

export const QUICK_PICK_TILE = { width: 104, minHeight: 104, iconSize: 30, labelSize: 14, radius: 16 };
export const QUICK_PICK_TINT = { light: 0.18, dark: 0.26 };
export const MIN_LABEL_CONTRAST = 4.5;
export const MIN_ICON_CONTRAST = 3;

// Activities that share a category (and so a colour) get their own icon: Dinner / Lunch / Breakfast are all Foodie,
// Walk and Beach Cleanup are both Outdoors, Morning Run is Fitness. Keyed by the quick pick's own label (its stored word).
export const QUICK_PICK_ICON_BY_ACTIVITY = {
  Dinner: 'restaurant-outline',
  Lunch: 'fast-food-outline',
  Breakfast: 'egg-outline',
  Walk: 'footsteps-outline',
  'Morning Run': 'stopwatch-outline',
};

export function quickPickIcon(item) {
  return QUICK_PICK_ICON_BY_ACTIVITY[item?.label] || iconNameForCategory(item?.category);
}

const hex = (h) => { const s = h.replace('#', ''); return [0, 2, 4].map((i) => parseInt(s.slice(i, i + 2), 16)); };
const toHex = (rgb) => `#${rgb.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')}`.toUpperCase();
export const mix = (a, b, t) => { const x = hex(a); const y = hex(b); return toHex(x.map((v, i) => v * t + y[i] * (1 - t))); };
const lin = (c) => { const v = c / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
export const luminance = (h) => { const [r, g, b] = hex(h).map(lin); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
export const contrast = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

// Moves `color` toward black (light mode) or white (dark mode) in small steps until it reaches `min` against `bg`.
function readableOn(color, bg, isDark, min) {
  const toward = isDark ? '#FFFFFF' : '#000000';
  for (let step = 0; step <= 20; step += 1) {
    const c = mix(toward, color, step * 0.05);
    if (contrast(c, bg) >= min) return c;
  }
  return toward;
}

// `categoryColor`: categoryStyleFor(category).color; `screen`: the colour behind the tile (theme background); `text`: theme textPrimary.
export function quickPickTileColors(categoryColor, { isDark, screen, text }) {
  const background = mix(categoryColor, screen, isDark ? QUICK_PICK_TINT.dark : QUICK_PICK_TINT.light);
  return {
    background,
    icon: readableOn(categoryColor, background, isDark, MIN_ICON_CONTRAST),
    label: contrast(text, background) >= MIN_LABEL_CONTRAST ? text : readableOn(text, background, isDark, MIN_LABEL_CONTRAST),
  };
}
