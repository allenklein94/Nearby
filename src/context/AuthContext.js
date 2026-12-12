import React, { createContext, useContext, useEffect, useState, useCallback, useRef } from 'react';
import { supabase } from '../services/supabase';
import { readMyProfile } from '../services/myProfile';
import { hydrateCategoryTags } from '../services/categoryTags';
import { discoverSession } from '../services/discoverSession';
import { clearDeviceDataAfterSignOut, restoreSeenMarkers } from '../services/deviceAccountData';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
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
    supabase.auth.getSession().then(({ data }) => {
      if (data.session?.user?.id && !userIdRef.current) userIdRef.current = data.session.user.id;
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
      }
      if (event === 'SIGNED_IN' && nextUserId && nextUserId !== previousUserId) {
        // A new sign-in on this phone: the account's "already shown" markers come back before its screens read them, so
        // nothing celebrates twice. Outside the auth callback (supabase-js: no awaited client calls inside it).
        setTimeout(async () => {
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
  }, [checkProfile]);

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