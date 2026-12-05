// Global rule 7 (owner, 2026-12-05): a failed read is never shown as "nothing". ONE rule for every screen that loads
// several independent parts at once (Activity, Friends, Plans, a community, the invite sheet, the host's join requests):
//   loading  -> nothing decided yet (the screen's own loader)
//   ready    -> the part loaded; an empty list here is genuinely empty and may show its empty state
//   failed   -> the read failed; the part keeps what it showed before (never replaced by an empty list), its empty state
//               is NOT shown, and one quiet notice names it with Try again (components/LoadNotice.js)
//   error    -> every part failed and nothing was ever loaded: the whole-screen LoadErrorState (nothing true to show)
// Reads used here must THROW on failure (the services' `{ strict: true }` option); a read that swallows its error and
// returns [] is exactly the defect this rule exists to stop.

// Runs every reader at once; one failing never stops the others. Returns { values, failed } with values only for the
// parts that loaded.
export async function loadParts(readers) {
  const keys = Object.keys(readers);
  const settled = await Promise.allSettled(keys.map((k) => Promise.resolve().then(() => readers[k]())));
  const values = {};
  const failed = [];
  settled.forEach((r, i) => {
    if (r.status === 'fulfilled') values[keys[i]] = r.value;
    else failed.push(keys[i]);
  });
  return { values, failed };
}

// The state to keep after a load: a loaded part takes its new value; a failed part keeps its previous value (or the
// fallback when it never loaded). Never turns a failed part into an empty list over data the person already saw.
export function mergeParts(previous, { values, failed }, fallback = {}) {
  const next = { ...(previous ?? {}) };
  for (const [k, v] of Object.entries(values ?? {})) next[k] = v;
  for (const k of failed ?? []) if (!(k in next)) next[k] = k in fallback ? fallback[k] : undefined;
  return next;
}

// 'error' only when every part failed and the screen has never shown anything; otherwise 'ready' (with a notice when
// some parts failed). `everLoaded` = at least one earlier load succeeded for any part.
export function loadOutcome({ failed, keys, everLoaded }) {
  const allFailed = (keys ?? []).length > 0 && (keys ?? []).every((k) => (failed ?? []).includes(k));
  if (allFailed && !everLoaded) return 'error';
  return 'ready';
}

// An empty state may show only for a part that loaded and really holds nothing.
export function showEmptyState(key, failed, list) {
  if ((failed ?? []).includes(key)) return false;
  return Array.isArray(list) && list.length === 0;
}

// The reads' shared failure: a Supabase `{ error }` becomes a thrown error for strict callers and is logged + turned
// into the old fallback for everyone else, so existing callers keep their behaviour while a screen opts in.
export function readFailure(error, label, { strict } = {}, fallback = []) {
  if (strict) {
    const e = new Error(error?.message || `${label} failed`);
    e.cause = error;
    e.read = label;
    throw e;
  }
  console.error(`${label} error`, error);
  return fallback;
}
