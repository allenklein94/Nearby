import React, { useEffect, useState } from 'react';
import { View, Text, ActivityIndicator, StyleSheet, SafeAreaView, TouchableOpacity } from 'react-native';
import { getMyManagedPartner } from '../services/brandOffers';
import { businessWebDestination, linkPushData, takeBusinessWebLink } from '../utils/businessWebLink';
import { ensureBusinessLocationForPush } from '../services/businessLocations';
import { LOCATION_FALLBACK_DESTINATION } from '../utils/businessLocations';
import { useTheme } from '../context/ThemeContext';
import { useAuth } from '../context/AuthContext';
import { typography, spacing } from '../theme';
import NearbyMark from '../components/brand/NearbyMark';
import BusinessSignOutButton from '../components/BusinessSignOutButton';
import { supabase } from '../services/supabase';
import { adminReviewAvailable, probeAdminReview } from '../utils/adminReviewAvailability';

import { NLoader } from '../motion';
// Phase 7 (Business Web, CLAUDE.md) -- the entire gate for Business Web:
// a signed-in visitor only ever reaches BusinessDashboard here if they
// really do manage a real, approved partner (same getMyManagedPartner()
// BusinessDashboardScreen.js itself already uses to load selectedPartner,
// reused verbatim rather than a second ownership check). A visitor who
// doesn't gets a real, honest message -- never a fabricated dashboard.
// Admins (profiles.is_admin, set only server-side) also get a link to Admin review (20270368 + 20270369); the link is a
// convenience: every admin read and action is refused by the server for anyone else. Shown only once that backend
// answers (utils/adminReviewAvailability.js); until then an admin goes straight to their dashboard like any owner.
export default function BusinessWebHomeScreen({ navigation }) {
  const { colors } = useTheme();
  const { isAdmin } = useAuth();
  const styles = getStyles(colors);
  const [checking, setChecking] = useState(true);
  const [hasBusiness, setHasBusiness] = useState(false);
  const [showAdmin, setShowAdmin] = useState(false);

  useEffect(() => {
    let cancelled = false;
    Promise.all([getMyManagedPartner(), isAdmin ? probeAdminReview(supabase) : null]).then(([partner, probe]) => {
      if (cancelled) return;
      const admin = adminReviewAvailable(isAdmin, probe);
      setShowAdmin(admin);
      if (partner && !admin) {
        // An alert email's link (utils/businessWebLink.js) opens the exact request, like the push; else the dashboard.
        const link = takeBusinessWebLink();
        if (!link) {
          navigation.replace('BusinessDashboard');
          return;
        }
        // Multi-location (20270424): the link's location first (server-checked membership); a location this account can't
        // switch to = plain Opportunities, never that request under the location currently selected.
        ensureBusinessLocationForPush(linkPushData(link))
          .then(({ open }) => (open ? businessWebDestination(link) : LOCATION_FALLBACK_DESTINATION))
          .then((dest) => {
          if (cancelled) return;
          if (dest.name === 'BusinessDashboard') {
            navigation.replace('BusinessDashboard', dest.params);
          } else {
            navigation.replace('BusinessDashboard'); // Back from the linked screen lands on the dashboard
            navigation.navigate(dest.name, dest.params);
          }
        });
      } else if (partner) {
        setHasBusiness(true);
        setChecking(false);
      } else {
        setHasBusiness(false);
        setChecking(false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [navigation, isAdmin]);

  if (checking) {
    return (
      <SafeAreaView style={styles.container}>
        <NLoader />
      </SafeAreaView>
    );
  }

  const adminLinks = showAdmin ? (
    <View style={styles.links}>
      {hasBusiness ? (
        <TouchableOpacity style={styles.button} onPress={() => navigation.navigate('BusinessDashboard')} accessibilityRole="button">
          <Text style={styles.buttonText}>Business dashboard</Text>
        </TouchableOpacity>
      ) : null}
      <TouchableOpacity style={styles.button} onPress={() => navigation.navigate('AdminReview')} accessibilityRole="button">
        <Text style={styles.buttonText}>Admin review</Text>
      </TouchableOpacity>
    </View>
  ) : null;

  if (hasBusiness) {
    return <SafeAreaView style={styles.container}><NearbyMark size={48} style={styles.mark} />{adminLinks}<BusinessSignOutButton style={styles.signOut} /></SafeAreaView>;
  }

  return (
    <SafeAreaView style={styles.container}>
      <NearbyMark size={48} style={styles.mark} />
      {adminLinks}
      <Text style={styles.title} accessibilityRole="header">This view is for approved Nearby business partners</Text>
      <Text style={styles.body}>
        This account isn't linked to an approved business yet. Once your application is approved,
        it links to this account automatically if you signed in here with the phone number you
        applied with. If you haven't applied, visit Nearby's business page to get started.
      </Text>
      {/* W5: a signed-in visitor with no business (or the wrong account on a shared computer) can always sign out. */}
      <BusinessSignOutButton style={styles.signOut} />
    </SafeAreaView>
  );
}

const getStyles = (colors) => StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background, padding: spacing.lg, justifyContent: 'center', alignItems: 'center' },
  mark: { marginBottom: spacing.lg },
  title: { ...typography.title, color: colors.textPrimary, textAlign: 'center', marginBottom: spacing.md },
  body: { ...typography.body, color: colors.textSecondary, textAlign: 'center' },
  links: { flexDirection: 'row', gap: spacing.md, marginBottom: spacing.lg },
  button: { backgroundColor: colors.primary, borderRadius: 999, paddingHorizontal: spacing.lg, paddingVertical: spacing.sm },
  buttonText: { color: colors.onPrimary, fontWeight: '700' },
  signOut: { marginTop: spacing.xl },
});
