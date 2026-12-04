import React, { useRef } from 'react';
import { useLanguage } from '../context/LanguageContext';
import { View, Text, Image, StyleSheet, TouchableOpacity } from 'react-native';
import MapView, { Marker, Callout } from 'react-native-maps';
import { categoryStyleFor } from '../constants/gatheringCategoryStyles';
import { useTheme } from '../context/ThemeContext';
import { typography, spacing, radius } from '../theme';
import { BUSINESS_PIN_COLOR } from '../motion/PinToSheetFrame';
import { PIN_HEAD_LIFT } from '../motion/pinToSheet';
import { isMapLiveNow } from '../utils/rightNowWindow';
import { stackGatheringPins } from '../utils/mapPinStacks';
import MapGlyphPin from './MapGlyphPin';
import EmptyCopy from './EmptyCopy';

// Pin colours (unchanged by idea "346"; each pin now also carries its type's glyph, components/MapGlyphPin.js).
const LIVE_PIN_COLOR = '#e63946';
const PERK_PIN_COLOR = '#f59e0b';
// A glyph pin's point is the coordinate (bottom-centre), like the standard pin it replaced.
const PIN_ANCHOR = { x: 0.5, y: 1 };
const CALLOUT_ANCHOR = { x: 0.5, y: 0 };

// Shows gatherings, brand deals, businesses, and public stories together
// on one map. Gatherings use fuzzed_lat/fuzzed_lng (server-computed from
// a secret, keyed by host + a ~780 m cell, item 146 Option A) — the app
// never has access to a gathering's exact coordinates on the client, by
// design; a host's gatherings in one cell share a pin and are drawn as
// one stack (utils/mapPinStacks.js). Public
// stories use the same fuzzing treatment, since they're a personal
// post, not a business location. Deals and businesses use real
// coordinates — they're legitimate public business locations, not a
// private individual's whereabouts. People are deliberately never
// plotted here or anywhere else in this app: no client ever receives
// another person's coordinates, not even fuzzed (see proximity.js —
// "crossed paths" is computed entirely server-side from coarse area
// buckets). Communities aren't plotted either — communities have no
// location of their own anywhere in the schema, so there's no real
// coordinate to honestly show.

export default function GatheringsMapView({ gatherings, deals = [], businesses = [], stories = [], storyPhotoUrls = {}, userLocation, onSelectGathering, onSelectDeal, onSelectBusiness, onSelectStory, areas = [], onSelectArea, restoreRegion = null, onRegionChangeComplete, emptyNotice = null }) {
  const { t } = useLanguage();
  const { colors } = useTheme();
  const styles = getStyles(colors);
  const mapRef = useRef(null);
  const boxRef = useRef(null);

  // Owner item 44: where a tapped pin is on screen (window coordinates, the pin's head), so the business sheet can grow out of
  // it. A promise the sheet waits on only briefly; anything unknown resolves to null and the sheet simply rises.
  function pinSpot(coordinate) {
    const map = mapRef.current;
    const box = boxRef.current;
    if (!map?.pointForCoordinate || !box?.measureInWindow) return null;
    const offset = new Promise((resolve) => box.measureInWindow((x, y) => resolve({ x, y })));
    return Promise.all([map.pointForCoordinate(coordinate), offset])
      .then(([pt, off]) => (pt && off ? { x: off.x + pt.x, y: off.y + pt.y - PIN_HEAD_LIFT } : null))
      .catch(() => null);
  }

  const pinnableGatherings = gatherings.filter((g) => g.latitude != null && g.longitude != null);
  const pinnableDeals = deals.filter((d) => d.latitude != null && d.longitude != null);
  const pinnableBusinesses = businesses.filter((b) => b.latitude != null && b.longitude != null);
  const pinnableStories = stories.filter((s) => s.fuzzed_lat != null && s.fuzzed_lng != null);

  const firstPin = pinnableGatherings[0] || pinnableDeals[0] || pinnableBusinesses[0] || pinnableStories[0];

  // Item 120: coming back from an area's list, the map opens where the person left it.
  const initialRegion = restoreRegion
    ? restoreRegion
    : userLocation
    ? {
        latitude: userLocation.latitude,
        longitude: userLocation.longitude,
        latitudeDelta: 0.05,
        longitudeDelta: 0.05,
      }
    : firstPin
      ? {
          latitude: firstPin.latitude ?? firstPin.fuzzed_lat,
          longitude: firstPin.longitude ?? firstPin.fuzzed_lng,
          latitudeDelta: 0.1,
          longitudeDelta: 0.1,
        }
      : {
          // No position and nothing to pin: a neutral whole-country view, not one city's coordinates.
          latitude: 39.5,
          longitude: -98.35,
          latitudeDelta: 40,
          longitudeDelta: 40,
        };

  return (
    <View ref={boxRef} style={styles.map} collapsable={false}>
    <MapView
      ref={mapRef}
      style={StyleSheet.absoluteFill}
      initialRegion={initialRegion}
      onRegionChangeComplete={onRegionChangeComplete}
      showsUserLocation
      showsMyLocationButton
    >
      {stackGatheringPins(pinnableGatherings).map(({ gathering: g, latitude, longitude }) => {
        const categoryStyle = categoryStyleFor(g.interest_tag);
        const live = isMapLiveNow(g.scheduled_at);
        return (
          <Marker
            key={`gathering-${g.id}`}
            coordinate={{ latitude, longitude }}
            anchor={PIN_ANCHOR}
            calloutAnchor={CALLOUT_ANCHOR}
            accessibilityLabel={t(live ? 'ui.mapView.gatheringLiveA11y' : 'ui.mapView.gatheringA11y', { title: g.title, name: g.host?.display_name ?? '' })}
          >
            <MapGlyphPin kind="gathering" live={live} categoryIcon={categoryStyle.icon} color={live ? LIVE_PIN_COLOR : categoryStyle.color} />
            <Callout onPress={() => onSelectGathering(g)} tooltip={false}>
              <View style={styles.calloutCard}>
                {live && <Text style={styles.liveBadge}>{t('ui.mapView.liveNow')}</Text>}
                <Text style={styles.calloutTitle} numberOfLines={1}>{categoryStyle.icon} {g.title}</Text>
                <Text style={styles.calloutHost} numberOfLines={1}>{g.host?.display_name ? t('ui.activity.hostedBy', { name: g.host.display_name }) : t('ui.activity.hostedByUnknown')}</Text>
                <Text style={styles.calloutDistance}>{g.distanceLabel}</Text>
                {/* The pin is privacy-shifted (item 146 Option A): said in words, not only to a screen reader. */}
                <Text style={styles.calloutDistance}>{t('ui.smallParts.anApproximateAreaNotAn')}</Text>
                <Text style={styles.calloutAction}>{t('ui.mapView.tapToViewDetails')}</Text>
              </View>
            </Callout>
          </Marker>
        );
      })}
      {pinnableDeals.map((d) => (
        <Marker
          key={`deal-${d.id}`}
          coordinate={{ latitude: d.latitude, longitude: d.longitude }}
          anchor={PIN_ANCHOR}
          calloutAnchor={CALLOUT_ANCHOR}
          accessibilityLabel={t('ui.mapView.dealAtA11y', { name: d.brand_partners?.name, title: d.title })}
        >
          <MapGlyphPin kind="perk" color={PERK_PIN_COLOR} />
          <Callout onPress={() => onSelectDeal(d)} tooltip={false}>
            <View style={styles.calloutCard}>
              <Text style={styles.calloutTitle} numberOfLines={1}>🎁 {d.title}</Text>
              <Text style={styles.calloutHost} numberOfLines={1}>{d.brand_partners?.name}</Text>
              {d.valid_from_time && d.valid_to_time && (
                <Text style={styles.calloutDistance}>{d.valid_from_time.slice(0, 5)} - {d.valid_to_time.slice(0, 5)}</Text>
              )}
              <Text style={styles.calloutAction}>{t('ui.mapView.tapToViewDetails')}</Text>
            </View>
          </Callout>
        </Marker>
      ))}
      {pinnableBusinesses.map((b) => (
        <Marker
          key={`business-${b.id}`}
          coordinate={{ latitude: b.latitude, longitude: b.longitude }}
          anchor={PIN_ANCHOR}
          accessibilityLabel={t('ui.mapView.businessA11y', { name: b.name })}
          accessibilityRole="button"
          // Items 17-19: a business pin opens the business sheet in one tap (the sheet is its quick look; no label step first).
          // Item 44: the sheet opens at once and grows out of this pin once its spot is known.
          onPress={() => onSelectBusiness(b, pinSpot({ latitude: b.latitude, longitude: b.longitude }))}
        >
          <MapGlyphPin kind="business" color={BUSINESS_PIN_COLOR} />
        </Marker>
      ))}
      {pinnableStories.map((s) => (
        <Marker
          key={`story-${s.id}`}
          coordinate={{ latitude: s.fuzzed_lat, longitude: s.fuzzed_lng }}
          accessibilityLabel={t('ui.mapView.publicStoryApproximateLocationA11y')}
        >
          <View style={styles.storyPin}>
            {storyPhotoUrls[s.user_id] ? (
              <Image source={{ uri: storyPhotoUrls[s.user_id] }} style={styles.storyPinImage} />
            ) : (
              <View style={[styles.storyPinImage, styles.storyPinPlaceholder]} />
            )}
          </View>
          <Callout onPress={() => onSelectStory(s)} tooltip={false}>
            <View style={styles.calloutCard}>
              <Text style={styles.calloutTitle}>{t('ui.mapView.publicStory')}</Text>
              <Text style={styles.calloutAction}>{t('ui.mapView.tapToView')}</Text>
            </View>
          </Callout>
        </Marker>
      ))}
      {/* Item 120 (owner, approved): "N happening now" over an area with 2+ Happening Now gatherings already pinned here
          (utils/mapAreaActivity.js is the one rule). A static pill: no pulse, glow or entrance. Tap = Happening Now, that area. */}
      {onSelectArea && areas.map((a) => (
        <Marker
          key={`area-${a.key}`}
          coordinate={{ latitude: a.latitude, longitude: a.longitude }}
          anchor={{ x: 0.5, y: 0.5 }}
          zIndex={1}
          onPress={() => onSelectArea(a)}
          accessibilityRole="button"
          accessibilityLabel={t('ui.mapView.areaCountA11y', { count: a.count })}
        >
          <View style={styles.areaPill}>
            <Text style={styles.areaPillText}>{t('ui.mapView.areaCount', { count: a.count })}</Text>
          </View>
        </Marker>
      ))}
    </MapView>
    {/* Gathering pins are privacy-shifted (item 146 Option A, up to ~0.5 mi from the meet-up point): one quiet, static caption
        whenever any is on the map, so a sighted viewer never reads a pin as the exact spot. Business pins are exact. */}
    {pinnableGatherings.length > 0 && (
      <View style={styles.approxCaption} pointerEvents="none">
        <Text style={styles.approxCaptionText}>{t('ui.mapView.gatheringPinsApproximate')}</Text>
      </View>
    )}
    {/* Device test 2026-11-27: no pins = the reason the screen gave (utils/discoverStatus.js: failed read, location off, filters,
        or nothing nearby yet) with its one next step; the map stays usable underneath. Static, no motion. */}
    {emptyNotice && (
      <View style={styles.emptyNotice}>
        <EmptyCopy id={emptyNotice.id} />
        {emptyNotice.action && (
          <TouchableOpacity onPress={emptyNotice.action.onPress} accessibilityRole="button" accessibilityLabel={emptyNotice.action.label} style={styles.emptyNoticeAction}>
            <Text style={styles.emptyNoticeActionText}>{emptyNotice.action.label}</Text>
          </TouchableOpacity>
        )}
      </View>
    )}
    </View>
  );
}

const getStyles = (colors) => StyleSheet.create({
  map: { flex: 1 },
  storyPin: {
    width: 40, height: 40, borderRadius: 20, borderWidth: 2.5, borderColor: '#e1306c',
    overflow: 'hidden', backgroundColor: colors.surfaceElevated,
  },
  storyPinImage: { width: '100%', height: '100%' },
  storyPinPlaceholder: {},
  calloutCard: { padding: spacing.sm, minWidth: 160, maxWidth: 220 },
  liveBadge: { color: '#e63946', fontSize: 12, fontWeight: '800', marginBottom: 2 },
  calloutTitle: { ...typography.bodyBold, color: '#1a1a1a', fontSize: 14 },
  calloutHost: { color: '#666', fontSize: 12, marginTop: 2 },
  calloutDistance: { color: '#888', fontSize: 12, marginTop: 2 },
  calloutAction: { color: colors.primaryText, fontSize: 12, fontWeight: '700', marginTop: 6 },
  approxCaption: {
    position: 'absolute', top: spacing.sm, left: spacing.sm, right: 64,
    backgroundColor: colors.surfaceElevated, borderRadius: radius.md, paddingHorizontal: spacing.sm, paddingVertical: 4, opacity: 0.92,
  },
  approxCaptionText: { color: colors.textSecondary, fontSize: 12 },
  areaPill: {
    backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1, borderRadius: radius.full,
    paddingHorizontal: spacing.sm, paddingVertical: 4,
  },
  areaPillText: { color: colors.textPrimary, fontSize: 12, fontWeight: '700' },
  emptyNotice: {
    position: 'absolute', left: spacing.md, right: spacing.md, bottom: spacing.lg,
    backgroundColor: colors.surface, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border,
    paddingVertical: spacing.md, alignItems: 'center',
  },
  emptyNoticeAction: { marginTop: spacing.sm, paddingVertical: spacing.xs, paddingHorizontal: spacing.md, minHeight: 44, justifyContent: 'center' },
  emptyNoticeActionText: { color: colors.primaryText, fontWeight: '700', fontSize: 14 },
});