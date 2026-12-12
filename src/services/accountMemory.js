// Every in-memory cache that holds the signed-in person's data, reset at sign-out and when another account signs in on the
// same phone (Round 6, owner 2026-12-12). Storage is cleared by deviceAccountData.js; this is the memory half: without it a
// quick switch from A to B could serve B A's learned interests, "How was it?" words, familiar hosts, nearby friend or trips
// for up to the cache's lifetime. A new per-person module cache must be added here (guard: accountMemory.test.js).
import { resetLearnedAffinityCache } from './behaviorSignals';
import { resetExperienceFeedbackCache } from './experienceFeedback';
import { resetFamiliarHostsCache } from './familiarHosts';
import { resetFriendNearbyState } from './friendNearby';
import { resetLearnedProximityCache } from './learnedProximity';
import { resetSponsoredSession } from './sponsored';

export const ACCOUNT_MEMORY_RESETS = Object.freeze({
  'services/behaviorSignals': resetLearnedAffinityCache,
  'services/experienceFeedback': resetExperienceFeedbackCache,
  'services/familiarHosts': resetFamiliarHostsCache,
  'services/friendNearby': resetFriendNearbyState,
  'services/learnedProximity': resetLearnedProximityCache,
  'services/sponsored': resetSponsoredSession,
});

export function resetAccountMemory() {
  for (const reset of Object.values(ACCOUNT_MEMORY_RESETS)) {
    try { reset(); } catch { /* one failing reset never stops the others */ }
  }
}
