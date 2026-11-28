// W4a: how tall a bottom sheet may be (components/ScrollingSheet.js). Pure, so it is unit-tested without React Native.
export const SHEET_MAX_HEIGHT_RATIO = 0.92;

export function sheetMaxHeight(windowHeight, ratio = SHEET_MAX_HEIGHT_RATIO) {
  return Math.max(240, Math.round((windowHeight || 0) * ratio));
}
