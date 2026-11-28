// W4 (owner, 2026-11-28): the business website read as a stretched phone layout on desktop. ONE source for its desktop
// widths, used by the website's navigator (every screen) and the business sheets. Phone layout is untouched: every value
// here is null off the web.
import { Platform } from 'react-native';

export const WEB_FRAME_MAX = 1040; // a whole website screen (dashboard, conversation, create, ...)
export const WEB_SHEET_MAX = 640;  // a business sheet / form on a wide window

const IS_WEB = Platform.OS === 'web';

// The page's content column: full width on a narrow window, centred and capped on a wide one.
export function webFrameStyle(isWeb = IS_WEB) {
  return isWeb ? { width: '100%', maxWidth: WEB_FRAME_MAX, alignSelf: 'center' } : null;
}

// A bottom sheet on the website: same sheet, never wider than a readable form.
export function webSheetStyle(isWeb = IS_WEB) {
  return isWeb ? { width: '100%', maxWidth: WEB_SHEET_MAX, alignSelf: 'center' } : null;
}
