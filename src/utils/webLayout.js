// W4 (owner, 2026-11-28): the business website read as a stretched phone layout on desktop. ONE source for its desktop
// layout, used by the website's navigator (every screen + its header), the theme (readable secondary text) and the
// dashboard. Phone layout is untouched: every helper returns null / the input unchanged off the web.
import { Platform } from 'react-native';

export const WEB_FRAME_MAX = 1040;  // a whole website screen (dashboard, conversation, create, ...)
export const WEB_SHEET_MAX = 640;   // a business sheet / form on a wide window
export const WEB_CONTROL_MAX = 480; // a single control (business picker, notice, primary button) on a wide window
export const WEB_HEADER_HEIGHT = 56;
export const WEB_WIDE_MIN = 720;   // below this a browser window keeps the phone layout (tabs etc.)
export const WEB_GRID_MIN = 960;   // from this window width, lists of independent cards sit two across
export const WEB_FIELD_MAX = 560;  // a text field placed directly on a page (sheets are already capped at WEB_SHEET_MAX)
export const WEB_TEXTAREA_MAX = 680; // a free-writing box on a page (a paragraph about the business): owner F3, 2026-12-04, 640-720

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

// A text field that sits directly on a website page (not in a sheet): never wider than a readable line. A field in a row
// with its own Save button keeps the button right beside it.
export function webFieldStyle(isWeb = IS_WEB) {
  return isWeb ? { maxWidth: WEB_FIELD_MAX } : null;
}

// A box for writing a paragraph (Tell Nearby about your business) placed directly on a page: a little wider than a
// one-line field, never the whole 1040 px column (staging finding F3: 978 px at 1440). Phone + narrow windows: full width.
export function webTextAreaStyle(isWeb = IS_WEB) {
  return isWeb ? { maxWidth: WEB_TEXTAREA_MAX, width: '100%' } : null;
}

// A whole website FORM screen (Host a Gathering, Edit Gathering, Create / Edit Community): the form column is capped at the
// same readable width as a paragraph box, centred, so no field on it stretches across the 1040 px page (staging run
// 2026-12-05: titles + descriptions were 1004 px at 1440). The page header stays full width. Narrow windows: full width.
export const WEB_FORM_MAX = WEB_TEXTAREA_MAX;
export function webFormFrameStyle(isWeb = IS_WEB) {
  return isWeb ? { width: '100%', maxWidth: WEB_FORM_MAX, alignSelf: 'center' } : null;
}
// Lists of independent, same-kind cards (postings, packages, rewards) on a wide window: two across. Never used for a list
// whose cards expand in place or are scrolled to by id (Opportunities, Bookings), nor for the profile groups (one open at a
// time: a grid would reflow the neighbours). Narrow windows and the phone keep one card per row.
export function webCardGridStyles(windowWidth, isWeb = IS_WEB) {
  if (!isWeb || !(windowWidth >= WEB_GRID_MIN)) return null;
  return {
    grid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between' },
    item: { width: '49%' },
  };
}
