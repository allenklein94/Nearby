import { readFailure } from '../utils/loadParts';
import { supabase } from './supabase';

export async function getMyBlockedUsers(opts = {}) {
  const { data: sessionData } = await supabase.auth.getSession();
  const userId = sessionData?.session?.user?.id;

  const { data, error } = await supabase
    .from('blocks')
    .select('id, blocked_id, created_at, profiles!blocks_blocked_id_fkey(display_name, photo_url)')
    .eq('blocker_id', userId)
    .order('created_at', { ascending: false });

  if (error) return readFailure(error, 'getMyBlockedUsers', opts);
  return data ?? [];
}

// Owner 2026-12-06 (failed reads fail safe): the people blocked either way, for client-side filters. THROWS when either
// read fails, so a caller can never mistake "couldn't check" for "nobody is blocked" and show or act on a blocked person.
export async function getBlockedEitherWayIds(userId) {
  const [mine, theirs] = await Promise.all([
    supabase.from('blocks').select('blocked_id').eq('blocker_id', userId),
    supabase.from('blocks').select('blocker_id').eq('blocked_id', userId),
  ]);
  const error = mine.error || theirs.error;
  if (error) readFailure(error, 'getBlockedEitherWayIds', { strict: true });
  return new Set([...(mine.data ?? []).map((b) => b.blocked_id), ...(theirs.data ?? []).map((b) => b.blocker_id)]);
}

export async function unblockUser(blockId) {
  const { error } = await supabase.from('blocks').delete().eq('id', blockId);
  if (error) throw error;
}
// The one block action (same RPC as ReportBlockModal): records the block and ends any match/friendship between the two.
export async function blockAndUnmatch(userId) {
  const { error } = await supabase.rpc('block_and_unmatch', { blocked_user_id: userId });
  if (error) throw error;
}
