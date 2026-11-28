import React, { useState } from 'react';
import { NavigationContainer } from '@react-navigation/native';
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
import { webFrameStyle } from '../utils/webLayout';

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
// redirect trick.
//
// managed_partner_id is set only by the phone-matched claim
// (_claim_web_business_requests): on approval when a profile already
// exists, else when the profile is created. A signed-in visitor with no
// profile yet gets the app's own CompleteProfileScreen here (owner,
// 2026-11-14: no app install needed); BusinessWebHomeScreen's
// managed_partner_id check stays the entire gate to the dashboard.
export default function BusinessWebNavigator() {
  const { session, loading, profileLoading, profileComplete } = useAuth();
  const { colors } = useTheme();
  // An alert email's request link is kept before sign-in and opened after it (utils/businessWebLink.js).
  useState(() => captureBusinessWebLink());

  if (loading || (session && profileLoading)) return null;

  return (
    <NavigationContainer>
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
            <Stack.Screen name="BusinessDashboard" component={BusinessDashboardScreen} options={{ headerShown: true, title: 'Business Dashboard', headerStyle: { backgroundColor: colors.background }, headerTintColor: colors.textPrimary, headerShadowVisible: false, headerRight: () => <BusinessSignOutButton style={{ marginRight: 12 }} /> }} />
            <Stack.Screen name="BusinessProfile" component={BusinessProfileScreen} options={{ headerShown: true, title: '', headerStyle: { backgroundColor: colors.background }, headerTintColor: colors.textPrimary, headerShadowVisible: false }} />
            <Stack.Screen name="BusinessConversation" component={BusinessConversationScreen} options={{ headerShown: true, title: 'Message', headerStyle: { backgroundColor: colors.background }, headerTintColor: colors.textPrimary, headerShadowVisible: false }} />
            <Stack.Screen name="BusinessAIAssistant" component={BusinessAIAssistantScreen} options={{ headerShown: true, title: 'AI Assistant', headerStyle: { backgroundColor: colors.background }, headerTintColor: colors.textPrimary, headerShadowVisible: false }} />

            {/* Hosting: the same gathering/community screens the app uses (no duplicated logic). */}
            <Stack.Screen name="CreateGathering" component={CreateGatheringScreen} options={{ headerShown: true, headerStyle: { backgroundColor: colors.background }, headerTintColor: colors.textPrimary, headerShadowVisible: false, title: 'Host a Gathering' }} />
            <Stack.Screen name="EditGathering" component={EditGatheringScreen} options={{ headerShown: true, headerStyle: { backgroundColor: colors.background }, headerTintColor: colors.textPrimary, headerShadowVisible: false, title: 'Edit Gathering' }} />
            <Stack.Screen name="SelectGatheringLocation" component={SelectGatheringLocationScreen} options={{ headerShown: true, headerStyle: { backgroundColor: colors.background }, headerTintColor: colors.textPrimary, headerShadowVisible: false, title: 'Set Location' }} />
            <Stack.Screen name="GatheringDetail" component={GatheringDetailScreen} options={{ headerShown: true, title: '', headerStyle: { backgroundColor: colors.background }, headerTintColor: colors.textPrimary, headerShadowVisible: false }} />
            <Stack.Screen name="GatheringChat" component={GatheringChatScreen} options={({ route }) => ({ headerShown: true, headerStyle: { backgroundColor: colors.background }, headerTintColor: colors.textPrimary, headerShadowVisible: false, title: route.params?.gatheringTitle ? `${route.params.gatheringTitle} Chat` : 'Gathering Chat' })} />
            <Stack.Screen name="CreateCommunity" component={CreateCommunityScreen} options={{ headerShown: true, headerStyle: { backgroundColor: colors.background }, headerTintColor: colors.textPrimary, headerShadowVisible: false, title: 'Create Community' }} />
            <Stack.Screen name="EditCommunity" component={EditCommunityScreen} options={{ headerShown: true, headerStyle: { backgroundColor: colors.background }, headerTintColor: colors.textPrimary, headerShadowVisible: false, title: 'Edit Community' }} />
            <Stack.Screen name="CommunityDetail" component={CommunityDetailScreen} options={{ headerShown: true, title: '', headerStyle: { backgroundColor: colors.background }, headerTintColor: colors.textPrimary, headerShadowVisible: false }} />
            <Stack.Screen name="CommunityChat" component={CommunityChatScreen} options={({ route }) => ({ headerShown: true, headerStyle: { backgroundColor: colors.background }, headerTintColor: colors.textPrimary, headerShadowVisible: false, title: route.params?.communityName ? `${route.params.communityName} Chat` : 'Community Chat' })} />
            {/* Admin review (20270368 + 20270369): website only; every read/action is an admin-only server function. */}
            <Stack.Screen name="AdminReview" component={AdminReviewScreen} options={{ headerShown: true, headerStyle: { backgroundColor: colors.background }, headerTintColor: colors.textPrimary, headerShadowVisible: false, title: 'Admin review', headerRight: () => <BusinessSignOutButton style={{ marginRight: 12 }} /> }} />
            <Stack.Screen name="ViewProfile" component={ViewProfileScreen} options={{ headerShown: true, headerStyle: { backgroundColor: colors.background }, headerTintColor: colors.textPrimary, headerShadowVisible: false, title: 'Profile' }} />
          </>
        )}
      </Stack.Navigator>
    </NavigationContainer>
  );
}
