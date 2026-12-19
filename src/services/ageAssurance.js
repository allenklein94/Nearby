// The phone's own age range at sign-up (owner F2, 2026-12-19): Apple's Declared Age Range (iOS 26+) / Google's Age Signals.
// Asked once, on the date-of-birth step, after a valid 18+ birthdate. Only yes / no ever leaves this file, and only "under 18" is
// stored by the server (20270477); no age or range is kept.
//   'adult'    the system shared a range that starts at 18 or more
//   'under_18' the system shared a range below 18: sign-up stops
//   'unknown'  declined, older iOS, no Apple account, no module, any error: the typed birthdate decides, as before
import { Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo-modules-core';
import { supabase } from './supabase';
import { isMissingFunction } from './myProfile';

const ADULT_AGE = 18;
const IOS_WITH_AGE_RANGE = 26;

export function ageRangeVerdict(response, os) {
  if (!response) return 'unknown';
  const { lowerBound, upperBound } = response;
  if (typeof lowerBound === 'number' && lowerBound >= ADULT_AGE) return 'adult';
  // Apple: a shared range without a lower bound = below the lowest gate we asked about (18).
  if (os === 'ios') return 'under_18';
  // Google leaves both empty when it knows nothing; a range that ends at or below 18 is a minor's.
  return typeof upperBound === 'number' && upperBound <= ADULT_AGE ? 'under_18' : 'unknown';
}

export async function askDeviceAgeRange({ os = Platform.OS, version = Platform.Version, load = () => requireOptionalNativeModule('ExpoAgeRange') } = {}) {
  if (os !== 'ios' && os !== 'android') return 'unknown';
  // Below iOS 26 the module answers "18" for everyone, which is not an answer.
  if (os === 'ios' && !(parseInt(version, 10) >= IOS_WITH_AGE_RANGE)) return 'unknown';
  try {
    const native = load();
    if (!native) return 'unknown';
    return ageRangeVerdict(await native.requestAgeRangeAsync({ threshold1: ADULT_AGE }), os);
  } catch {
    return 'unknown'; // declined or not available
  }
}

// Best effort towards the server: the screen already stops a minor, and before 20270477 is live the function doesn't exist.
export async function reportAgeVerdict(verdict) {
  if (verdict === 'unknown') return;
  const { error } = await supabase.rpc('record_my_age_signal', { p_over_18: verdict === 'adult' });
  if (error && !isMissingFunction(error)) console.warn('age signal not recorded');
}

export function isAgeRefusal(error) {
  return error?.hint === 'age_ineligible';
}
