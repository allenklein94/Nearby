// One rule for a multi-line text box that grows with what is typed (owner 2026-12-18: the Post Availability description box was a
// fixed 68 px, so most of a longer description sat hidden inside it). Height = the content's height plus the box's vertical
// padding, never below `min`, never above `max` (past `max` the box scrolls). Unknown content height = `min`.
export function growHeight(contentHeight, { min = 70, max = 260, padding = 0 } = {}) {
  const h = Number(contentHeight);
  if (!Number.isFinite(h) || h <= 0) return min;
  return Math.max(min, Math.min(max, Math.ceil(h + padding)));
}
