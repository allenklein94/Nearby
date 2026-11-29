// M7 (20270444): what the POSTER is told about their own memory. Others never see an unshared memory at all (the
// database hides it), so this is only ever a label on the poster's own photo.
//   null        shared (or not mine, or the server sent no state: never a guessed label)
//   'checking'  only you can see it until the photo check passes
//   'retry'     same, and the automatic checks ran out: offer Try again
//   'notShared' the check refused it
export function memoryShareState(memory, myUserId, statuses) {
  if (!memory || !myUserId || memory.user_id !== myUserId) return null;
  const s = statuses?.[memory.id];
  if (!s) return null;
  if (s.status === 'refused') return 'notShared';
  if (s.status === 'pending') return s.waitingForRetry ? 'retry' : 'checking';
  return null;
}
