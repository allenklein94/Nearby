// B3 (owner, 2026-11-28): one Publish = at most one gathering, also across double taps, slow connections, timeouts and
// a retry after a dropped connection. Two parts, both here so every creation flow can use them:
//   1. createSubmitLock(): a SYNCHRONOUS lock taken on the first line of the submit handler, before any await (screening,
//      location). A second tap while it's held does nothing. React state (`submitting`) is too late: it only disables the
//      button after a re-render, and the old code set it only after the screening calls returned.
//   2. createWithCreationRequest(): sends a creation-request id generated once per draft (kept with the draft, so a retry
//      after a restart sends the same one). Migration 20270436 refuses a second row for the same host + id with 23505 and
//      hint `creation_request_exists:<id>`; we then load and return THAT gathering (`alreadyCreated: true`), never an error.
//      Before 20270436 is live the column is unknown (PGRST204 / 42703): the insert is retried once without it (the lock
//      still prevents double taps), so the new app never needs its migration.

export function createSubmitLock() {
  let held = false;
  return {
    // true = this call holds the lock and must call release(); false = another submit is running, do nothing.
    tryAcquire() { if (held) return false; held = true; return true; },
    release() { held = false; },
    get held() { return held; },
  };
}

const EXISTS = /^creation_request_exists:([0-9a-f-]{36})$/i;

export function existingIdFromError(error) {
  const m = typeof error?.hint === 'string' ? error.hint.match(EXISTS) : null;
  return m ? m[1] : null;
}

// The index backstop (two inserts with the same id at the same instant): 23505 on our constraint, no hint.
export function isCreationRequestRace(error) {
  return error?.code === '23505' && !existingIdFromError(error)
    && /gatherings_host_creation_request_key/.test(`${error?.message ?? ''} ${error?.details ?? ''}`);
}

export function isMissingCreationRequestColumn(error) {
  const text = `${error?.message ?? ''} ${error?.details ?? ''}`;
  return (error?.code === 'PGRST204' || error?.code === '42703') && /creation_request_id/.test(text);
}

// insert(row) -> { data, error } (the PostgREST insert + select). load(id) -> the gathering (throws on failure).
export async function createWithCreationRequest({ row, creationRequestId, insert, load }) {
  const withId = creationRequestId ? { ...row, creation_request_id: creationRequestId } : row;
  let res = await insert(withId);
  if (res.error && isCreationRequestRace(res.error)) res = await insert(withId); // the retry now meets the trigger's hint
  if (res.error && isMissingCreationRequestColumn(res.error)) res = await insert(row);
  if (res.error) {
    const existing = existingIdFromError(res.error);
    if (existing) return { ...(await load(existing)), alreadyCreated: true };
    throw res.error;
  }
  return { ...res.data, alreadyCreated: false };
}
