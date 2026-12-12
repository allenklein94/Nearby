import { secretKey } from '../_shared/supabaseKeys.ts';
import { serve } from 'https://deno.land/std@0.203.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.43.0';
import { storeConfigFromEnv, writeAhead } from '../_shared/deletionRecord.js';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE_ROLE_KEY = secretKey()!;

const GENERIC_FAILURE = 'Failed to delete account';

// A failure stops the deletion and reaches an admin (counts only). Recording it must never hide the failure itself.
// deno-lint-ignore no-explicit-any
async function failed(admin: any, userId: string, step: string, detail: string): Promise<Error> {
  console.error(`account deletion stopped at ${step}:`, detail);
  try {
    await admin.rpc('account_deletion_record_failure', { user_id_param: userId, step_param: step });
  } catch (e) {
    console.error('recording the failure failed:', String(e));
  }
  return new Error(GENERIC_FAILURE); // the person never sees why: a database message could reveal a legal hold
}

// 20270402: evidence under an active legal hold is copied first; if that fails, nothing is deleted. The triggers on the two deletes
// below do the same in their own transactions, so a hold placed at any point is still honoured. Needs 20270402 live: without it this
// refuses, so deploy the migration first.
// deno-lint-ignore no-explicit-any
async function preserveHeldEvidence(admin: any, userId: string): Promise<void> {
  const { error } = await admin.rpc('account_deletion_preserve_held_evidence', { user_id_param: userId });
  if (error) throw await failed(admin, userId, 'preserve', error.message);
}

// Removes the files the database says are due, and returns how many Storage confirmed. The database queued them with the profile delete
// and re-checks each one for a hold at the moment it hands it over. Anything not confirmed stays queued for the hourly run.
// deno-lint-ignore no-explicit-any
async function removeDueFiles(admin: any, userId: string | null): Promise<number> {
  const { data: files, error } = await admin.rpc('account_file_cleanup_claim', { user_id_param: userId });
  if (error) {
    console.error('file cleanup claim failed (kept for the next run):', error.message);
    return 0;
  }
  const byBucket = new Map<string, string[]>();
  for (const f of (files ?? []) as { bucket_id: string; object_name: string }[]) {
    byBucket.set(f.bucket_id, [...(byBucket.get(f.bucket_id) ?? []), f.object_name]);
  }
  for (const [bucket, names] of byBucket) {
    const { error: storageError } = await admin.storage.from(bucket).remove(names);
    if (storageError) console.error('Storage cleanup failed (kept for the next run):', storageError.message);
  }
  const { data: confirmed, error: confirmError } = await admin.rpc('account_file_cleanup_confirm', { files_param: files ?? [] });
  if (confirmError) console.error('file cleanup confirm failed (kept for the next run):', confirmError.message);
  return confirmed ?? 0;
}

// A deletion, in this order: copy held evidence, delete the profile, delete the auth user, then remove the files. The files come last so
// a hold placed during the deletion can still keep them, and so a failed deletion hasn't already lost them.
// ID verification files aren't here: deleting the profile queues them for the hourly id-document-retention job (20270400).
// Deploy this version only AFTER 20270400 is live (before it, nothing would delete those files).
// deno-lint-ignore no-explicit-any
async function deleteEverything(admin: any, userId: string): Promise<{ filesRemoved: number; providers: ProviderOutcome }> {
  await preserveHeldEvidence(admin, userId);

  // Write-ahead (20270466, owner 2026-12-12 evening): with the outside deletion record configured, the account's entry is
  // written there FIRST. If it can't be written, nothing is deleted and the person is told the deletion failed (never 'done'
  // with the durable record missing). A partly configured store also stops here.
  let ahead: { undo: () => Promise<void> } | null = null;
  try {
    const config = storeConfigFromEnv((k: string) => Deno.env.get(k));
    if (config) ahead = await writeAhead({ config, userId });
  } catch (e) {
    throw await failed(admin, userId, 'outside_record', String((e as Error)?.message ?? e));
  }
  // nothing was deleted after all (the profile delete failed): the account still exists, so its entry is withdrawn
  const undoAhead = async () => {
    try { if (ahead) await ahead.undo(); } catch (e) { console.error('withdrawing the write-ahead entry failed:', String(e)); }
  };

  const { error: profileError } = await admin.from('profiles').delete().eq('id', userId);
  if (profileError) { await undoAhead(); throw await failed(admin, userId, 'profile', profileError.message); }

  const { error: authDeleteError } = await admin.auth.admin.deleteUser(userId);
  // the profile is already gone here: the entry stays, so a restore finishes this person's deletion instead of reviving it
  if (authDeleteError) throw await failed(admin, userId, 'auth', authDeleteError.message);

  const providers = await deleteAtProviders(admin, userId);
  return { filesRemoved: await removeDueFiles(admin, userId), providers };
}

// Outside services that hold the account id (Round 6 R6-5, 2026-12-12). RevenueCat (in-app subscriptions) is configured with the
// Nearby account id as its customer id, so the customer record is deleted there too. Never blocks the deletion: Nearby's own
// data is already gone. A failure is never reported as done (20270465): it is recorded (id + status only), retried by the
// hourly job, an admin alert opens after 48 hours, and the app is told 'pending'. Only RevenueCat's 404 confirms (a 200 = queued).
// Not configured (no REVENUECAT_SECRET_API_KEY) = 'not_configured'. Deleting the customer can't cancel an App Store / Google Play
// subscription: only the person can cancel it in the store (RevenueCat's docs don't say either way), so the app tells the person
// to cancel there first. Apple's and Google's own purchase records are theirs.
type ProviderOutcome = 'done' | 'requested' | 'pending' | 'not_configured';
async function deleteAtProviders(admin: any, userId: string): Promise<ProviderOutcome> {
  const key = Deno.env.get('REVENUECAT_SECRET_API_KEY');
  if (!key) { console.log('provider deletion: RevenueCat not configured, skipped'); return 'not_configured'; }
  let status: number | null = null;
  try {
    const res = await fetch(`https://api.revenuecat.com/v1/subscribers/${encodeURIComponent(userId)}`, {
      method: 'DELETE', headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(10000),
    });
    status = res.status;
  } catch (e) {
    console.error('provider deletion: RevenueCat unreachable (will retry):', String(e).slice(0, 120));
  }
  // RevenueCat docs (api-v1 Delete Customer): a 200 means the deletion was QUEUED; "after a 200, treat a 404 as confirmation
  // that the customer no longer exists". So only a 404 counts as done; a 200 stays on record ('requested') and the hourly job
  // asks again until the 404 arrives; anything else is a failure ('pending').
  const confirmed = status === 404;
  const accepted = status !== null && status >= 200 && status < 300;
  if (!confirmed && !accepted && status !== null) console.error('provider deletion: RevenueCat answered', status, '(will retry)');
  const { error } = await admin.rpc('note_provider_deletion', { p_user: userId, p_provider: 'revenuecat', p_ok: confirmed, p_status: status });
  if (error && error.code !== 'PGRST202') console.error('provider deletion record failed:', error.message);
  // before 20270465 is live there is no record: a failure is still reported as pending, never as done
  return confirmed ? 'done' : accepted ? 'requested' : 'pending';
}

// The hourly job: every recorded failure older than 50 minutes is tried again (at most 50 a run).
async function retryProviderDeletions(admin: any): Promise<number> {
  const { data, error } = await admin.rpc('provider_deletions_due');
  if (error) { if (error.code !== 'PGRST202') console.error('provider retries read failed:', error.message); return 0; }
  let done = 0;
  for (const row of (data ?? []) as { user_id: string; provider: string }[]) {
    if (row.provider === 'revenuecat' && (await deleteAtProviders(admin, row.user_id)) === 'done') done += 1;
  }
  return done;
}

// The claims of a token getUser() has already verified (session_id + aal; 20270375 decides with them).
function verifiedClaims(token: string): { session_id?: string; aal?: string } {
  try {
    const part = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(atob(part + '='.repeat((4 - (part.length % 4)) % 4)));
  } catch {
    return {};
  }
}

const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json' } });

serve(async (req) => {
  try {
    const authHeader = req.headers.get('Authorization');
    if (!authHeader) {
      return new Response(JSON.stringify({ error: 'Missing auth' }), { status: 401 });
    }
    const token = authHeader.replace('Bearer ', '');
    const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);

    // 20270375 D2: the hourly job asks for the scheduled deletions that are due (service key only). Before each one the
    // account gets a last push ("deleted"), the confirmation Apple asks for when deletion isn't immediate.
    const payload = await req.json().catch(() => ({}));
    if (payload?.purge_due === true) {
      if (token !== SERVICE_ROLE_KEY) return json({ error: 'Not allowed' }, 403);
      const { data: due, error: dueError } = await admin.rpc('account_deletions_due');
      if (dueError) {
        console.error('due deletions read failed:', dueError.message);
        return json({ error: GENERIC_FAILURE }, 500);
      }
      let done = 0;
      for (const userId of (due ?? []) as string[]) {
        try {
          // the copy first: a deletion that can't go ahead sends no notice
          await preserveHeldEvidence(admin, userId);
          await fetch(`${SUPABASE_URL}/functions/v1/send-push`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${SERVICE_ROLE_KEY}` },
            body: JSON.stringify({ recipient_id: userId, title: 'Your Nearby account is being deleted',
              body: 'Your account and personal data are being deleted. We may keep limited records where the law or user safety requires it.',
              data: { type: 'account_security_notice' } }),
          }).catch(() => null);
          await deleteEverything(admin, userId);
          await admin.rpc('account_deletion_finished', { user_id_param: userId });
          done += 1;
        } catch (e) {
          console.error('scheduled deletion failed (kept for the next run):', String(e));
        }
      }
      // files still waiting: a removal that failed earlier, or a held file whose retention has passed
      const filesRemoved = await removeDueFiles(admin, null);
      const providerRetriesDone = await retryProviderDeletions(admin);
      return json({ ok: true, deleted: done, filesRemoved, providerRetriesDone });
    }

    const supabaseAuth = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);
    const { data: userData, error: userError } = await supabaseAuth.auth.getUser(token);
    if (userError || !userData?.user) {
      return new Response(JSON.stringify({ error: 'Invalid session' }), { status: 401 });
    }
    const userId = userData.user.id;

    // 20270375 D2: the server decides (switch off = 'legacy' = immediate, exactly as before). Refusals carry their hint.
    const claims = verifiedClaims(token);
    const { data: decision, error: decisionError } = await admin.rpc('account_deletion_authorize', {
      user_id_param: userId, session_id_param: claims.session_id ?? null, aal_param: claims.aal ?? null,
    });
    if (decisionError) {
      const known = ['account_on_hold', 'step_up_required', 'mfa_required', 'session_unknown'];
      if (known.includes(decisionError.hint ?? '')) return json({ error: decisionError.message, hint: decisionError.hint }, 403);
      // the function is missing (20270375 not live yet): exactly as before
      if (decisionError.code !== 'PGRST202') {
        console.error('deletion check failed:', decisionError.message);
        return json({ error: GENERIC_FAILURE }, 500);
      }
    }
    if (decision?.mode === 'scheduled') {
      return json({ ok: true, scheduled: true, purge_at: decision.purge_at });
    }

    const { filesRemoved, providers } = await deleteEverything(admin, userId);
    // providerDeletion: 'done' (confirmed) | 'requested' (accepted by RevenueCat, confirmation checked hourly) |
    // 'pending' (failed: recorded, retried, the app says so) | 'not_configured'
    return new Response(JSON.stringify({ ok: true, filesRemoved, providerDeletion: providers }), {
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (err) {
    console.error('delete-account error:', err);
    return new Response(JSON.stringify({ error: GENERIC_FAILURE }), { status: 500 });
  }
});
