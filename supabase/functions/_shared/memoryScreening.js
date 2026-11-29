// Gathering memory photos (owner, 2026-11-29, M7; migration 20270444). Pure rules, shared by moderate-photo and Jest.
//
// A memory is shared with the host + approved attendees only after these exact bytes pass the profile-photo rules
// (Rekognition): no moderation label at >= NSFW_REJECT_THRESHOLD and no face whose lowest age estimate is under 18.
// Unlike a profile photo, a memory whose checks could not ALL run is never decided: it stays pending (retried), so an
// outage never refuses a photo and never shares one.

export const NSFW_REJECT_THRESHOLD = 80;
export const MINOR_AGE_FLAG_THRESHOLD = 18;

// labels = DetectModerationLabels' ModerationLabels; faces = DetectFaces' FaceDetails (null when that call failed).
// -> { decided: false } (retry) | { decided: true, safe, reason }
export function memoryVerdict(labels, faces) {
  if (!Array.isArray(labels) || !Array.isArray(faces)) return { decided: false };
  const flagged = labels.filter((l) => (l?.Confidence ?? 0) >= NSFW_REJECT_THRESHOLD);
  if (flagged.length) return { decided: true, safe: false, reason: 'content', labels: flagged.map((l) => l.Name).slice(0, 10) };
  if (faces.some((f) => (f?.AgeRange?.Low ?? 99) < MINOR_AGE_FLAG_THRESHOLD)) return { decided: true, safe: false, reason: 'possible_minor' };
  return { decided: true, safe: true, reason: null };
}

// Who may ask for a memory to be screened: its poster (after posting), or the retry worker with the service key.
// -> 'poster' | 'worker' | null
export function memoryRequester({ token, serviceKey, worker, userId, posterId }) {
  if (worker === true && serviceKey && token === serviceKey) return 'worker';
  if (userId && posterId && userId === posterId) return 'poster';
  return null;
}
