import React, { useEffect, useRef, useState } from 'react';
import { NavigationContainer, DefaultTheme, DarkTheme, StackActions, useNavigationContainerRef } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import LoginScreen from '../screens/LoginScreen';
import CompleteProfileScreen from '../screens/CompleteProfileScreen';
import { captureBusinessWebLink } from '../utils/businessWebLink';
import BusinessWebHomeScreen from '../screens/BusinessWebHomeScreen';
import BusinessDashboardScreen from '../screens/BusinessDashboardScreen';
import BusinessProfileScreen from '../screens/BusinessProfileScreen';
import BusinessConversationScreen from '../screens/BusinessConversationScreen';
import BusinessAIAssistantScreen from '../screens/BusinessAIAssistantScreen';
import CreateGatheringScreen from '../screens/CreateGatheringScreen';
import EditGatheringScreen from '../screens/EditGatheringScreen';
import GatheringDetailScreen from '../screens/GatheringDetailScreen';
import GatheringChatScreen from '../screens/GatheringChatScreen';
import SelectGatheringLocationScreen from '../screens/SelectGatheringLocationScreen';
import CreateCommunityScreen from '../screens/CreateCommunityScreen';
import EditCommunityScreen from '../screens/EditCommunityScreen';
import CommunityDetailScreen from '../screens/CommunityDetailScreen';
import CommunityChatScreen from '../screens/CommunityChatScreen';
import ViewProfileScreen from '../screens/ViewProfileScreen';
import AdminReviewScreen from '../screens/AdminReviewScreen';
import BusinessSignOutButton from '../components/BusinessSignOutButton';
import { webFormFrameStyle, webFrameStyle } from '../utils/webLayout';
import { webPageOptions } from '../components/WebPageHeader';
import { createWebHistorySync, createWebOverlayHistory, OVERLAY_GLOBAL, rootStackIndex } from '../utils/webHistorySync';

const Stack = createNativeStackNavigator();

// Phase 7 (Business Web, CLAUDE.md) -- a deliberately small, separate
// NavigationContainer/stack from RootNavigator.js's ~90-screen consumer
// tree: only the 6 screens an approved business owner's own management
// surface actually needs, every one imported unmodified from src/screens/
// (zero duplicated business logic). No `linking` prop on purpose -- this
// is a different NavigationContainer than the native app's, doesn't need
// to extend its nearby:// deep-link config, and keeping screens purely
// in-memory (browser URL never changes per screen) sidesteps the classic
// GitHub-Pages-SPA-refresh-404 problem for a v1 without a 404.html
// redirect trick. Browser Back / Forward still work: every screen opened on
// top adds a same-address history entry (utils/webHistorySync.js).
//
// managed_partner_id is set only by the phone-matched claim
// (_claim_web_business_requests): on approval when a profile already
// exists, else when the profile is created. A signed-in visitor with no
// profile yet gets the app's own CompleteProfileScreen here (owner,
// 2026-11-14: no app install needed); BusinessWebHomeScreen's
// managed_partner_id check stays the entire gate to the dashboard.
export default function BusinessWebNavigator() {
  const { session, loading, profileLoading, profileComplete } = useAuth();
  const { colors, isDark } = useTheme();
  // W4: the whole browser window takes the page colour (no grey bands beside the centred column).
  const base = isDark ? DarkTheme : DefaultTheme;
  const navTheme = { ...base, colors: { ...base.colors, background: colors.background, card: colors.background, text: colors.textPrimary, border: colors.border } };
  // An alert email's request link is kept before sign-in and opened after it (utils/businessWebLink.js).
  useState(() => captureBusinessWebLink());
  // Browser Back closes the top screen instead of leaving the website (utils/webHistorySync.js).
  const navRef = useNavigationContainerRef();
  const historySync = useRef(null);
  useEffect(() => {
    historySync.current = createWebHistorySync({
      pop: (n) => { if (navRef.isReady()) navRef.dispatch(StackActions.pop(n)); },
    });
    // Sheets and the inbox view: browser Back closes the top one (react-native-web Modal patch + useWebOverlay).
    const overlays = createWebOverlayHistory();
    if (typeof window !== 'undefined') window[OVERLAY_GLOBAL] = overlays;
    return () => {
      historySync.current?.dispose();
      overlays.dispose();
      if (typeof window !== 'undefined' && window[OVERLAY_GLOBAL] === overlays) delete window[OVERLAY_GLOBAL];
    };
  }, [navRef]);
  const onNavState = (state) => historySync.current?.onIndex(rootStackIndex(state));
  // A form screen: the same header, the form column capped at a readable width (utils/webLayout.js webFormFrameStyle).
  const formPage = (title) => ({ ...webPageOptions(title, undefined, { form: true }), contentStyle: { ...webFormFrameStyle(true), backgroundColor: colors.background } });

  if (loading || (session && profileLoading)) return null;

  return (
    <NavigationContainer ref={navRef} theme={navTheme} onStateChange={onNavState} onReady={() => onNavState(navRef.getRootState())}>
      {/* W4: every website screen sits in one centred desktop column (utils/webLayout.js); narrow windows unchanged. */}
      <Stack.Navigator screenOptions={{ headerShown: false, contentStyle: { ...webFrameStyle(true), backgroundColor: colors.background } }}>
        {!session ? (
          <Stack.Screen name="Login" component={LoginScreen} />
        ) : !profileComplete ? (
          // Website-only owners (owner, 2026-11-14): the app's own profile step, so creating the profile links an approved
          // application to this account (the profile-created claim trigger) without ever installing the app.
          <Stack.Screen name="CompleteProfile" component={CompleteProfileScreen} />
        ) : (
          <>
            <Stack.Screen name="BusinessWebHome" component={BusinessWebHomeScreen} />
            <Stack.Screen name="BusinessDashboard" component={BusinessDashboardScreen} options={webPageOptions('Business Dashboard', () => <BusinessSignOutButton />)} />
            <Stack.Screen name="BusinessProfile" component={BusinessProfileScreen} options={webPageOptions('')} />
            <Stack.Screen name="BusinessConversation" component={BusinessConversationScreen} options={webPageOptions('Message')} />
            <Stack.Screen name="BusinessAIAssistant" component={BusinessAIAssistantScreen} options={webPageOptions('AI Assistant')} />

            {/* Hosting: the same gathering/community screens the app uses (no duplicated logic). */}
            <Stack.Screen name="CreateGathering" component={CreateGatheringScreen} options={formPage('Host a Gathering')} />
            <Stack.Screen name="EditGathering" component={EditGatheringScreen} options={formPage('Edit Gathering')} />
            <Stack.Screen name="SelectGatheringLocation" component={SelectGatheringLocationScreen} options={webPageOptions('Set Location')} />
            <Stack.Screen name="GatheringDetail" component={GatheringDetailScreen} options={webPageOptions('')} />
            <Stack.Screen name="GatheringChat" component={GatheringChatScreen} options={({ route }) => webPageOptions(route.params?.gatheringTitle ? `${route.params.gatheringTitle} Chat` : 'Gathering Chat')} />
            <Stack.Screen name="CreateCommunity" component={CreateCommunityScreen} options={formPage('Create Community')} />
            <Stack.Screen name="EditCommunity" component={EditCommunityScreen} options={formPage('Edit Community')} />
            <Stack.Screen name="CommunityDetail" component={CommunityDetailScreen} options={webPageOptions('')} />
            <Stack.Screen name="CommunityChat" component={CommunityChatScreen} options={({ route }) => webPageOptions(route.params?.communityName ? `${route.params.communityName} Chat` : 'Community Chat')} />
            {/* Admin review (20270368 + 20270369): website only; every read/action is an admin-only server function. */}
            <Stack.Screen name="AdminReview" component={AdminReviewScreen} options={webPageOptions('Admin review', () => <BusinessSignOutButton />)} />
            <Stack.Screen name="ViewProfile" component={ViewProfileScreen} options={webPageOptions('Profile')} />
          </>
        )}
      </Stack.Navigator>
    </NavigationContainer>
  );
}
