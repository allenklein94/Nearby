// Owner 2026-11-29: "every old-version database fallback preserves the new security restrictions". Each client fallback
// (an older read / write when a migration isn't live yet) may fire ONLY when the server says a column or function does not
// exist. A refusal from a live restriction (permission denied, a raised P0001 with a hint, RLS, a version gate, a rate
// limit, a screening hold) must never trigger the older path. Server enforcement stays the real boundary either way; this
// keeps the client from quietly retrying a refused request a different way.
const { isMissingFunction: profileMissing } = require('../services/myProfile');
const { isMissingAge, isMissingHideSwitch } = require('../services/peopleRead');
const { isMissingFunction: browseMissing } = require('../services/datingBrowse');
const { isMissingFunction: crossedMissing } = require('../services/crossedPathsSharing');
const { isMissingIdVerified } = require('../services/idVerifiedColumn');
const { isMissingColumnError } = require('../utils/optionalProfileColumns');
const { isMissingCreationRequestColumn } = require('../utils/creationRequest');
const { shouldRetryWithoutContent } = require('../utils/reportContent');
const { stepUpUnavailable } = require('../utils/accountStepUp');

jest.mock('../services/supabase', () => ({ supabase: {} }));

const REFUSALS = [
  { code: '42501', message: 'permission denied for table profiles' },
  { code: '42501', message: 'permission denied for column age' },
  { code: 'P0001', message: 'account_suspended', hint: 'account_suspended' },
  { code: 'P0001', message: 'Please update Nearby', hint: 'app_update_required' },
  { code: 'P0001', message: 'limit', hint: 'rate_limited' },
  { code: 'P0001', message: 'held for review', hint: 'screening_required' },
  { code: 'P0001', message: 'refused', hint: 'business_selection_changed' },
  { code: 'PGRST301', message: 'JWT expired' },
  { code: '23505', message: 'duplicate key value violates unique constraint' },
  { code: '57014', message: 'canceling statement due to statement timeout' },
  { code: '', message: 'Network request failed' },
];

const PREDICATES = {
  profileMissing, isMissingAge, isMissingHideSwitch, browseMissing, crossedMissing, isMissingIdVerified,
  isMissingColumnError: (e) => isMissingColumnError(e),
  isMissingCreationRequestColumn,
  shouldRetryWithoutContent: (e) => shouldRetryWithoutContent(e, { content_type: 'message', content_id: 'x' }),
  stepUpUnavailable,
};

describe('a live refusal never triggers an older-database fallback', () => {
  for (const [name, fn] of Object.entries(PREDICATES)) {
    it.each(REFUSALS.map((r) => [r.hint || r.code || r.message, r]))(`${name}: %s`, (_l, err) => {
      expect(fn(err)).toBe(false);
    });
  }
  it('the predicates still fire on their own missing-schema error (so the test is not vacuous)', () => {
    expect(profileMissing({ code: 'PGRST202' })).toBe(true);
    expect(isMissingAge({ code: '42703', message: 'column v.age does not exist' })).toBe(true);
    expect(isMissingIdVerified({ code: '42703', message: 'column profiles.id_verified does not exist' })).toBe(true);
    expect(isMissingCreationRequestColumn({ code: 'PGRST204', message: "Could not find the 'creation_request_id' column" })).toBe(true);
    expect(stepUpUnavailable({ code: 'PGRST202' })).toBe(true);
  });
});
