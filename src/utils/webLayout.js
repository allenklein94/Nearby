// W4 (owner, 2026-11-28): the business website read as a stretched phone layout on desktop. ONE source for its desktop
// layout, used by the website's navigator (every screen + its header), the theme (readable secondary text) and the
// dashboard. Phone layout is untouched: every helper returns null / the input unchanged off the web.
import { Platform } from 'react-native';

export const WEB_FRAME_MAX = 1040;  // a whole website screen (dashboard, conversation, create, ...)
export const WEB_SHEET_MAX = 640;   // a business sheet / form on a wide window
export const WEB_CONTROL_MAX = 480; // a single control (business picker, notice, primary button) on a wide window
export const WEB_HEADER_HEIGHT = 56;
export const WEB_WIDE_MIN = 720;   // below this a browser window keeps the phone layout (tabs etc.)

// Secondary text on the website meets WCAG AA (4.5:1) on the page and card backgrounds. The app keeps its palette.
export const WEB_TEXT_TERTIARY = Object.freeze({ light: '#776B62', dark: '#8A8AA6' });

const IS_WEB = Platform.OS === 'web';

// The page's content column: full width on a narrow window, centred and capped on a wide one.
export function webFrameStyle(isWeb = IS_WEB) {
  return isWeb ? { width: '100%', maxWidth: WEB_FRAME_MAX, alignSelf: 'center' } : null;
}

// A bottom sheet on the website: same sheet, never wider than a readable form.
export function webSheetStyle(isWeb = IS_WEB) {
  return isWeb ? { width: '100%', maxWidth: WEB_SHEET_MAX, alignSelf: 'center' } : null;
}

// One control that would otherwise stretch across the whole column (a picker, a notice, a lone button): its natural
// width up to WEB_CONTROL_MAX, aligned to the content's left edge.
export function webControlStyle(isWeb = IS_WEB) {
  return isWeb ? { alignSelf: 'flex-start', maxWidth: WEB_CONTROL_MAX, width: '100%' } : null;
}

// The website's colours: the app palette with readable secondary text.
export function webReadableColors(colors, isDark, isWeb = IS_WEB) {
  if (!isWeb || !colors) return colors;
  return { ...colors, textTertiary: isDark ? WEB_TEXT_TERTIARY.dark : WEB_TEXT_TERTIARY.light };
}

// Section tabs on a wide window: icon beside a readable label, each tab its own width, left-aligned. A phone, and a
// browser window narrower than WEB_WIDE_MIN, keep the equal-width stacked tabs (five side-by-side tabs overflow 390 px).
export function webSectionTabStyles(windowWidth, isWeb = IS_WEB) {
  if (!isWeb || !(windowWidth >= WEB_WIDE_MIN)) return null;
  return {
    row: { justifyContent: 'flex-start', gap: 4 },
    // A whole tab style (replaces the phone's flex: 1 tab): react-native-web expands flex: 1 to a 0% basis, which an
    // override of flex: 0 does not undo (the tabs collapsed to zero width in the headless check).
    tab: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, paddingVertical: 8, borderRadius: 12 },
    label: { fontSize: 14, marginTop: 0, marginLeft: 6 },
  };
}
