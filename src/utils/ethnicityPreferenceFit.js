// Dating's ethnicity preference, one rule for Crossed Paths and Browse (owner D1, 2026-12-06; 20270459).
// Once 20270459 is live a person's ethnicity is private unless they show it, so the phone can't compare it: the server
// sends fits_ethnicity_preference (the viewer's own preferences against the real value) and that answer decides.
// Before 20270459 (no such field) the old comparison on the shown value runs unchanged.
export const FITS_ETHNICITY_COLUMN = 'fits_ethnicity_preference';

export function fitsEthnicityPreference(ethnicityPreferences, profile) {
  if (typeof profile?.[FITS_ETHNICITY_COLUMN] === 'boolean') return profile[FITS_ETHNICITY_COLUMN];
  const prefs = ethnicityPreferences ?? [];
  return prefs.length === 0 || prefs.includes(profile?.ethnicity);
}
