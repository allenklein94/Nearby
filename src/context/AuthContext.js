import React, { createContext, useContext, useEffect, useState, useCallback, useRef } from 'react';
import { supabase } from '../services/supabase';
import { readMyProfile } from '../services/myProfile';
import { hydrateCategoryTags } from '../services/categoryTags';
import { discoverSession } from '../services/discoverSession';
import { clearDeviceDataAfterSignOut, restoreSeenMarkers, reconcileDeviceOwner, clearAccountRuntime } from '../services/deviceAccountData';
import * as Notifications from 'expo-notifications';
import { stopBackgroundPresenceReporting } from '../services/proximity';
import { resetAccountMemory } from '../services/accountMemory';
import { usePostHog } from 'posthog-react-native';
import { resetAnalyticsIdentity } from '../services/analytics';

// Round 6: what sign-out clears outside storage (scheduled/shown notifications, badge, background location, memory caches,
// and since 2026-12-19 the usage-statistics identifiers: account deletion signs out too, so both paths come through here)
const clearRuntimeFor = (analytics) => clearAccountRuntime({
  notifications: Notifications, stopBackgroundLocation: stopBackgroundPresenceReporting, resetMemory: resetAccountMemory,
  resetAnalytics: () => resetAnalyticsIdentity(analytics),
});

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const analyticsRef = useRef(null);
  analyticsRef.current = usePostHog();
  const clearRuntime = useCallback(() => clearRuntimeFor(analyticsRef.current), []);
  const [session, setSession] = useState(null);
  const [loading, setLoading] = useState(true);
  const [profileComplete, setProfileComplete] = useState(false);
  const [profileLoading, setProfileLoading] = useState(true);
  const [isAdmin, setIsAdmin] = useState(false);
  const userIdRef = useRef(null); // the account signed in on this phone, for the sign-out clearing + sign-in restore

  const checkProfile = useCallback(async (currentSession) => {
    if (!currentSession) {
      setProfileComplete(false);
      setIsAdmin(false);
      setProfileLoading(false);
      return;
    }
    setProfileLoading(true);
    hydrateCategoryTags().catch(() => {});
    const { data } = await readMyProfile('display_name, birthdate, photo_url, is_admin');

    setProfileComplete(!!(data && data.display_name && data.birthdate && data.photo_url));
    setIsAdmin(!!data?.is_admin);
    setProfileLoading(false);
  }, []);

  useEffect(() => {
    supabase.auth.getSession().then(async ({ data }) => {
      if (data.session?.user?.id && !userIdRef.current) userIdRef.current = data.session.user.id;
      // Round 6: a sign-out interrupted by a crash or a closed app is finished here, before any screen reads storage
      const cleared = await reconcileDeviceOwner(data.session?.user?.id ?? null);
      if (cleared && !data.session) await clearRuntime();
      setSession(data.session);
      setLoading(false);
      checkProfile(data.session);
    });

    const { data: listener } = supabase.auth.onAuthStateChange((event, newSession) => {
      const previousUserId = userIdRef.current;
      const nextUserId = newSession?.user?.id ?? null;
      userIdRef.current = nextUserId;
      // Round 6 (owner, 2026-12-12): signing out removes everything account-specific from this phone (saved searches,
      // location, calendar choices, drafts, onboarding answers, hidden chats, pending links); device settings stay.
      if (event === 'SIGNED_OUT') {
        discoverSession.clearAll();
        clearDeviceDataAfterSignOut(previousUserId);
        clearRuntime();
      }
      if (event === 'SIGNED_IN' && nextUserId && nextUserId !== previousUserId) {
        // A new sign-in on this phone: the account's "already shown" markers come back before its screens read them, so
        // nothing celebrates twice. Outside the auth callback (supabase-js: no awaited client calls inside it).
        setTimeout(async () => {
          // anything left from another account (an interrupted sign-out) goes first; memory caches never carry over
          resetAccountMemory();
          await reconcileDeviceOwner(nextUserId);
          await restoreSeenMarkers({ client: supabase, userId: nextUserId });
          setSession(newSession);
          checkProfile(newSession);
        }, 0);
        return;
      }
      setSession(newSession);
      checkProfile(newSession);
    });

    return () => listener.subscription.unsubscribe();
  }, [checkProfile, clearRuntime]);

  return (
    <AuthContext.Provider
      value={{ session, loading, profileComplete, profileLoading, isAdmin, refreshProfile: () => checkProfile(session) }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}