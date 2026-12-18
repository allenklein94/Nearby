// Business Mode's five section tabs on phone-width windows (owner 2026-12-18, found reproducing the availability description:
// at 320 px "Opportunities" was drawn over "Bookings"; German, Spanish, Tagalog labels are as long). One rule, no text
// measuring: the row scrolls sideways; each tab is at least an equal share of the row (so when the labels fit, the tabs fill
// the row exactly as before) and grows to its own label when that is wider. A label is never cut, squeezed or overlapped;
// under 400 px the label font is 11 instead of 12, so fewer languages need to scroll at all.
export function sectionTabFit(windowWidth, count, { rowPadding = 36, gap = 4 } = {}) {
  const w = Number(windowWidth);
  const n = Math.max(1, Number(count) || 1);
  if (!Number.isFinite(w) || w <= 0) return { minTabWidth: 0, fontSize: 12 };
  return { minTabWidth: Math.max(0, Math.floor((w - rowPadding - gap * (n - 1)) / n)), fontSize: w < 400 ? 11 : 12 };
}
