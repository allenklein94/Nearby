// W5 (owner, 2026-11-28; mandatory pre-launch security fix): signing out of the business website, e.g. on a shared computer.
// 1. Ends THIS browser's session on the server (scope 'local': the owner's phone and other browsers stay signed in).
// 2. Removes what this browser kept for that person: the session itself (supabase-js), their saved form drafts
//    (services/formDrafts.js, which hold offer text), a pending alert-email link (utils/businessWebLink.js) and the
//    remembered dashboard tab (utils/webDashboardTab.js).
// 3. Navigation needs nothing: the session becomes null and BusinessWebNavigator shows Login, unmounting every signed-in
//    screen, so Back can never return to the dashboard.
// supabase-js removes the local session even when the server can't be reached (auth-js _signOut), so the browser is signed
// out either way; `serverConfirmed: false` then means the server-side session was not revoked and ends when its access
// token expires (the refresh token is gone from this browser, so it can't be extended from here). Never throws.
import { supabase } from './supabase';
import { formDrafts } from './formDrafts';
import { BUSINESS_WEB_LINK_KEY } from '../utils/businessWebLink';
import { clearDashboardTab } from '../utils/webDashboardTab';
import { prepareSignOut as defaultPrepare } from './deviceAccountData';

export async function signOutOfWebsite({
  auth = supabase.auth,
  drafts = formDrafts,
  win = typeof window !== 'undefined' ? window : null,
  prepare = (userId) => defaultPrepare({ client: supabase, userId }), // Round 6: seen markers kept, push token off
} = {}) {
  let userId = null;
  try { userId = (await auth.getSession())?.data?.session?.user?.id || null; } catch { /* signed out already */ }
  const removedDrafts = userId ? await drafts.clearUser(userId) : 0;
  if (userId) { try { await prepare(userId); } catch { /* never blocks signing out */ } }
  try { win?.sessionStorage?.removeItem(BUSINESS_WEB_LINK_KEY); } catch { /* private mode */ }
  clearDashboardTab(win); // F2: the next person to sign in on this browser starts on Home
  let serverConfirmed = true;
  try {
    const { error } = await auth.signOut({ scope: 'local' });
    if (error) serverConfirmed = false;
  } catch {
    serverConfirmed = false;
    // A thrown error may leave the local session in place: remove it so this browser is signed out regardless.
    try { await auth.signOut({ scope: 'local' }); } catch { /* nothing more to do */ }
  }
  return { serverConfirmed, removedDrafts };
}
