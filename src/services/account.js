import { supabase, functionUrl } from './supabase';
import { functionFetch } from './functionFetch';
import { clearDeviceDataAfterDeletion, markAccountDeleted } from './deviceAccountData';

// Calls the delete-account Edge Function, which permanently removes the
// user's profile, uploaded photo, and all associated app data (cascaded
// via foreign keys), then deletes their actual login/auth record. This
// cannot be undone — the confirmation UI lives in SettingsScreen.js (with the 20270375 step-up before it).
// What deleting would do to the person's group plans and paid bookings (20270405), for the warning. Null when it can't be read (not live yet, offline): no extra line.
export async function getDeletionPlanImpact() {
  const { data, error } = await supabase.rpc('account_deletion_plan_impact');
  return error ? null : data;
}

export async function deleteAccount() {
  const { data: sessionData } = await supabase.auth.getSession();
  const token = sessionData?.session?.access_token;

  if (!token) {
    throw new Error('No active session.');
  }

  const response = await functionFetch(functionUrl('delete-account'), {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  });

  const result = await response.json();
  if (!response.ok || result.error) {
    throw Object.assign(new Error(result.error || 'Account deletion failed.'), { hint: result.hint });
  }

  // 20270375 D2: a deletion from a recently signed-in device may be scheduled (its sessions are already ended server-side);
  // the caller tells the person the date. Signing out locally either way.
  markAccountDeleted(sessionData?.session?.user?.id); // the sign-out clearing parks nothing of a deleted account
  await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
  // R6-5a: nothing of the deleted account stays on the phone (device settings like language and theme kept).
  await clearDeviceDataAfterDeletion();
  // providerDeletion (20270465): 'done' | 'pending' (purchase record at the subscription provider not yet removed; retried)
  return { scheduled: result.scheduled === true, purgeAt: result.purge_at || null, providerDeletion: result.providerDeletion ?? null };
}