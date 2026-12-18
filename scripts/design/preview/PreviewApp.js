// Visual preview harness (owner, 2026-11-28: before/after screenshots of the design-system work). NOT part of the app:
// scripts/design/preview/build.sh copies this file over App.web.js in a throwaway worktree, exports the web bundle, and
// capture.py screenshots each screen with every network call answered by fixtures (no backend is reached). It renders the
// REAL screens from src/screens, unmodified, one per URL hash (#Home, #Profile, ...). react-native-web, not iOS: fonts,
// shadows and safe areas differ from the phone; layout, sizes, colours, spacing and hierarchy are the same code.
import React from 'react';
import { Animated, Alert } from 'react-native';
import { NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { PostHogProvider } from 'posthog-react-native';
import { installReducedMotionPolicy } from './src/motion/motionPolicy';
import { installWebAlert } from './src/utils/webAlert';
import { AuthProvider } from './src/context/AuthContext';
import { ThemeProvider } from './src/context/ThemeContext';
import { LanguageProvider } from './src/context/LanguageContext';

installReducedMotionPolicy(Animated);
installWebAlert(Alert);

const SCREENS = {
  Home: () => require('./src/screens/HomeScreen').default,
  Discover: () => require('./src/screens/DiscoverHubScreen').default,
  Create: () => require('./src/screens/CreateHubScreen').default,
  CreateGathering: () => require('./src/screens/CreateGatheringScreen').default,
  GatheringDetail: () => require('./src/screens/GatheringDetailScreen').default,
  Profile: () => require('./src/screens/ProfileScreen').default,
  FriendDiscovery: () => require('./src/screens/FriendDiscoveryScreen').default,
  Celebrate: () => require('./src/screens/CelebrateSomethingScreen').default,
  Login: () => require('./src/screens/LoginScreen').default,
  Activity: () => require('./src/screens/ActivityScreen').default,
  BusinessDashboard: () => require('./src/screens/BusinessDashboardScreen').default,
};
// Owner 2026-12-06 (D7 Home): three alternatives for the quick-pick tiles beside the current one, preview-only (nothing
// here ships). Real tokens (useTheme, theme.js), real category colours (categoryStyleFor), real icons (iconNameForCategory),
// real labels (quickOptionLabel).
function QuickPickVariants() {
  const { View, Text, ScrollView } = require('react-native');
  const { Ionicons } = require('@expo/vector-icons');
  const { useTheme } = require('./src/context/ThemeContext');
  const { spacing, radius } = require('./src/theme');
  const { categoryStyleFor } = require('./src/constants/gatheringCategoryStyles');
  const { iconNameForCategory } = require('./src/constants/quickPickIcons');
  const { quickOptionLabel } = require('./src/i18n/optionLabels');
  const { colors, isDark } = useTheme();
  const items = [
    { label: 'Coffee', category: 'Coffee' }, { label: 'Dinner', category: 'Foodie' }, { label: 'Hiking', category: 'Hiking' },
    { label: 'Concert', category: 'Concerts' }, { label: 'Travel', category: 'Travel' }, { label: 'Brunch', category: 'Brunch' },
  ];
  const ink = '#1E1412';
  const tile = (item, kind) => {
    const c = categoryStyleFor(item.category).color;
    const icon = iconNameForCategory(item.category);
    const label = quickOptionLabel(item, 'en');
    if (kind === 'now') return (
      <View key={item.label} style={{ alignItems: 'center', backgroundColor: colors.surface, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, paddingVertical: spacing.md, paddingHorizontal: spacing.md, marginRight: spacing.sm, minWidth: 84 }}>
        <View style={{ width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', marginBottom: spacing.xs, backgroundColor: `${c}1F` }}><Ionicons name={icon} size={20} color={c} /></View>
        <Text style={{ color: colors.textPrimary, fontSize: 12, fontWeight: '600' }}>{label}</Text>
      </View>);
    if (kind === 'A') return (
      <View key={item.label} style={{ width: 116, height: 96, backgroundColor: colors.surface, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, marginRight: spacing.sm, overflow: 'hidden', padding: spacing.md, paddingLeft: spacing.md + 4, justifyContent: 'space-between' }}>
        <View style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: 4, backgroundColor: c }} />
        <Ionicons name={icon} size={22} color={c} />
        <Text style={{ color: colors.textPrimary, fontSize: 15, fontWeight: '700' }}>{label}</Text>
      </View>);
    if (kind === 'B') return (
      <View key={item.label} style={{ width: 108, height: 108, backgroundColor: `${c}${isDark ? '3D' : '2E'}`, borderRadius: radius.lg, marginRight: spacing.sm, padding: spacing.md, justifyContent: 'space-between' }}>
        <View style={{ alignItems: 'flex-end' }}><Ionicons name={icon} size={28} color={isDark ? c : colors.textPrimary} /></View>
        <Text style={{ color: colors.textPrimary, fontSize: 15, fontWeight: '700' }}>{label}</Text>
      </View>);
    return (
      <View key={item.label} style={{ width: 128, height: 144, backgroundColor: c, borderRadius: radius.lg, marginRight: spacing.sm, padding: spacing.md, overflow: 'hidden' }}>
        <Text style={{ color: ink, fontSize: 18, fontWeight: '800', letterSpacing: -0.2 }}>{label}</Text>
        <View style={{ position: 'absolute', right: -10, bottom: -12 }}><Ionicons name={icon} size={78} color="rgba(30,20,18,0.22)" /></View>
      </View>);
  };
  const row = (kind, title, note) => (
    <View key={kind} style={{ marginBottom: spacing.xl }}>
      <Text style={{ color: colors.textPrimary, fontSize: 16, fontWeight: '700', marginBottom: 2 }}>{title}</Text>
      <Text style={{ color: colors.textSecondary, fontSize: 13, marginBottom: spacing.sm }}>{note}</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>{items.map((i) => tile(i, kind))}</ScrollView>
    </View>);
  return (
    <ScrollView style={{ flex: 1, backgroundColor: colors.background }} contentContainerStyle={{ padding: spacing.lg, paddingTop: spacing.xl }}>
      <Text style={{ color: colors.textSecondary, fontSize: 13, fontWeight: '600', letterSpacing: 0.5, marginBottom: spacing.lg }}>THIS EVENING (QUICK PICKS) · {isDark ? 'DARK' : 'LIGHT'}</Text>
      {row('now', 'Now (Build 89)', 'Icon in a tinted circle, label under it')}
      {row('A', 'A · Accent edge', 'White card, category colour as a left edge, larger label')}
      {row('B', 'B · Tinted card', 'Whole tile washed in its category colour, big icon')}
      {row('C', 'C · Poster', 'Solid category colour, bold label, large watermark icon')}
    </ScrollView>);
}

// Every bundled cover + the avatar placeholder through the app's own imageSource() (owner 2026-12-18, Unsplash removal):
// covers_offline.py checks each really decodes with all outside networking refused.
function Covers() {
  const { View, Text, Image, ScrollView } = require('react-native');
  const { CATEGORY_COVER_PHOTOS } = require('./src/constants/gatheringCoverPhotos');
  const { imageSource } = require('./src/utils/imageSource');
  return (
    <ScrollView contentContainerStyle={{ flexDirection: 'row', flexWrap: 'wrap' }}>
      {Object.entries(CATEGORY_COVER_PHOTOS).map(([k, v]) => (
        <View key={k} style={{ width: '33.3%', padding: 4 }}>
          <Image testID={`cover-${k}`} accessibilityLabel={`cover-${k}`} source={imageSource(v)} style={{ width: '100%', height: 92 }} resizeMode="cover" />
          <Text style={{ fontSize: 11 }}>{k}</Text>
        </View>))}
    </ScrollView>);
}

const PARAMS = { GatheringDetail: { gatheringId: '55555555-5555-4555-8555-555555555551' } };

class Boundary extends React.Component {
  constructor(p) { super(p); this.state = { err: null }; }
  static getDerivedStateFromError(err) { return { err }; }
  render() { return this.state.err ? React.createElement('div', { id: 'preview-error' }, 'PREVIEW ERROR: ' + String(this.state.err)) : this.props.children; }
}

const Stack = createNativeStackNavigator();
export default function PreviewApp() {
  // #Name or #Name|{json params} (gallery variants: Dating / Friends mode, a women-only gathering, ...).
  const raw = (typeof window !== 'undefined' && decodeURIComponent(window.location.hash.slice(1))) || 'Home';
  const [name, json] = raw.split('|');
  let extra = {};
  try { extra = json ? JSON.parse(json) : {}; } catch (_) { extra = {}; }
  const Screen = name === 'QuickPickVariants' ? QuickPickVariants : name === 'Covers' ? Covers : (SCREENS[name] || SCREENS.Home)();
  return (
    <PostHogProvider apiKey="disabled" options={{ disabled: true }} autocapture={false}>
      <ThemeProvider>
        <LanguageProvider>
          <AuthProvider>
            <Boundary>
              <NavigationContainer>
                <Stack.Navigator>
                  <Stack.Screen name={name} component={Screen} initialParams={{ ...(PARAMS[name] || {}), ...extra }} options={{ headerShown: false }} />
                </Stack.Navigator>
              </NavigationContainer>
            </Boundary>
          </AuthProvider>
        </LanguageProvider>
      </ThemeProvider>
    </PostHogProvider>
  );
}
