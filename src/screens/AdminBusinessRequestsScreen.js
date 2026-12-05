import React, { useState, useCallback } from 'react';
import { presentRecoverableError } from '../utils/recoverableError';
import EmptyCopy from '../components/EmptyCopy';
import { View, Text, FlatList, TouchableOpacity, TextInput, StyleSheet, SafeAreaView, Alert } from 'react-native';
import { PullToRefresh } from '../motion';
import FadeInState from '../components/FadeInState';
import { useFocusEffect } from '@react-navigation/native';
import { supabase } from '../services/supabase';
import { useTheme } from '../context/ThemeContext';
import { spacing, radius, typography } from '../theme';
import { BUSINESS_CATEGORIES } from './BusinessPartnerApplyScreen';
import { businessAttributeLabel, cuisineLabel, occasionLabel } from '../constants/businessAttributes';
import { suggestBusinessCategory } from '../services/businessCategorySuggestion';
import { subcategoryOptionsFor } from '../constants/gatheringCategories';
import { adminAddCategoryTag } from '../services/categoryTags';
import { applyRemoteCategoryTags } from '../constants/categoryRegistry';
import { existingCategoryMatches, emergingResolveCopy } from '../utils/emergingCategoryHint';
import AdminBusinessVerificationSection from '../components/AdminBusinessVerificationSection';
import AdminDuplicateWarnings from '../components/AdminDuplicateWarnings';
import AdminOfferHistory from '../components/AdminOfferHistory';
import { warningsFor, approvalNeedsConfirm, mediaMatchPairs, dismissArgs } from '../utils/businessDuplicateWarnings';
import { disabledButtonStyle, PRIMARY_BUTTON } from '../constants/buttonStates';

export default function AdminBusinessRequestsScreen() {
  const { colors, shadow } = useTheme();
  const styles = getStyles(colors, shadow);
  const [requests, setRequests] = useState([]);
  const [refreshing, setRefreshing] = useState(false);
  const [processingIds, setProcessingIds] = useState({});
  // "Request More Information" reviewer state -- deliberately deferred
  // when this screen first shipped, closed later. expandedNotesId tracks
  // which single card currently has its notes field open.
  const [expandedNotesId, setExpandedNotesId] = useState(null);
  // Category mapping for an application whose applicant could not find a category (or any pending/approved one).
  const [mapOpenId, setMapOpenId] = useState(null);
  const [mapCategory, setMapCategory] = useState(null);
  const [mapSub, setMapSub] = useState(null);
  const [newTagText, setNewTagText] = useState('');
  const [, bumpTags] = useState(0);
  const [mapRemember, setMapRemember] = useState(true);
  const [suggestions, setSuggestions] = useState({});
  const [notesDrafts, setNotesDrafts] = useState({});
  // Living taxonomy: the same unmatched words from several different applicants (admin_get_emerging_categories).
  const [emerging, setEmerging] = useState([]);
  const [emGroup, setEmGroup] = useState({});
  const [emName, setEmName] = useState({});
  // 20270414: shared contact details / identical images, admin evidence only (never blocks approval).
  const [duplicates, setDuplicates] = useState([]);

  const load = useCallback(async () => {
    const { data } = await supabase
      .from('business_partner_requests')
      .select('*, profiles!business_partner_requests_requester_id_fkey(display_name)')
      // Fetch everything, not just pending — approved/denied
      // requests were vanishing with no history visible at all,
      // even though the data itself was preserved.
      .order('created_at', { ascending: false });
    setRequests(data ?? []);
    const { data: flagged } = await supabase.rpc('admin_get_emerging_categories');
    setEmerging(Array.isArray(flagged) ? flagged : []);
    // Before 20270414 is live the function doesn't exist (PGRST202): no warnings, nothing shown.
    const { data: dup } = await supabase.rpc('admin_business_duplicate_warnings');
    setDuplicates(Array.isArray(dup) ? dup : []);
  }, []);

  async function handleDismissDuplicate(row, reason) {
    const { error } = await supabase.rpc('admin_dismiss_business_duplicate', dismissArgs(row, reason));
    if (error) {
      presentRecoverableError(Alert, { what: 'save that', error, onRetry: () => handleDismissDuplicate(row, reason) });
      return false;
    }
    load();
    return true;
  }

  function handleResolveEmerging(flag) {
    const group = emGroup[flag.phrase_key];
    const name = (emName[flag.phrase_key] ?? flag.sample_phrase ?? '').trim();
    if (!group || name.length < 2) return Alert.alert('Pick a group and a name', 'Choose the category group and the name for the new category.');
    const groupLabel = BUSINESS_CATEGORIES.find((c) => c.key === group)?.label ?? group;
    const copy = emergingResolveCopy({ name, group, groupLabel, applicants: flag.applicants });
    if (copy.blocked) return Alert.alert(copy.title, copy.body);
    Alert.alert(
      copy.title,
      copy.body,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: copy.action,
          onPress: async () => {
            const { data, error } = await supabase.rpc('admin_resolve_emerging_category', {
              phrase_key_param: flag.phrase_key, tag_param: copy.tag, group_key_param: group,
            });
            if (error) return presentRecoverableError(Alert, { what: 'complete that', error, onRetry: () => handleResolveEmerging(flag) });
            if (!copy.existing) applyRemoteCategoryTags([{ tag: name, group_key: group }]);
            Alert.alert(copy.existing ? 'Filed' : 'Added', copy.done(data ?? 0));
            load();
          },
        },
      ],
    );
  }

  async function handleDismissEmerging(flag) {
    const { error } = await supabase.rpc('admin_dismiss_emerging_category', { phrase_key_param: flag.phrase_key });
    if (error) return presentRecoverableError(Alert, { what: 'complete that', error, onRetry: () => handleDismissEmerging(flag) });
    load();
  }

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  async function onRefresh() {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }

  async function openMapper(request) {
    if (mapOpenId === request.id) { setMapOpenId(null); return; }
    setMapOpenId(request.id);
    const guess = suggestions[request.id] ?? await suggestBusinessCategory(request.unlisted_category_text || request.business_description);
    setSuggestions((prev) => ({ ...prev, [request.id]: guess }));
    setMapCategory(request.category ?? guess?.category ?? null);
    setMapSub(request.subcategory ?? guess?.subcategory ?? null);
    setMapRemember(!!request.unlisted_category_text);
  }

  function handleAddCategory(request) {
    const name = newTagText.trim();
    if (!mapCategory || !name) return;
    const groupLabel = BUSINESS_CATEGORIES.find((c) => c.key === mapCategory)?.label ?? mapCategory;
    Alert.alert(
      `Add "${name}" as a new category?`,
      `It becomes a permanent category under ${groupLabel} that businesses, people and search can all use. It cannot be renamed or removed here.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Add category',
          onPress: async () => {
            try {
              const added = await adminAddCategoryTag(name, mapCategory);
              setMapSub(added);
              setNewTagText('');
              bumpTags((n) => n + 1);
            } catch (e) {
              presentRecoverableError(Alert, { what: 'complete that', error: e, onRetry: () => handleAddCategory(request) });
            }
          },
        },
      ],
    );
  }

  async function handleMapCategory(request) {
    if (!mapCategory) return Alert.alert('Pick a category', 'Choose the category this business belongs to.');
    setProcessingIds((prev) => ({ ...prev, [request.id]: true }));
    const { error } = await supabase.rpc('admin_map_business_category', {
      request_id_param: request.id,
      category_param: mapCategory,
      subcategory_param: mapSub,
      alias_phrase_param: mapRemember && request.unlisted_category_text ? request.unlisted_category_text : null,
    });
    setProcessingIds((prev) => ({ ...prev, [request.id]: false }));
    if (error) return presentRecoverableError(Alert, { what: 'complete that', error: error, onRetry: () => handleMapCategory(request) });
    setMapOpenId(null);
    load();
  }

  function confirmApprove(request) {
    if (!approvalNeedsConfirm(duplicates, request.id)) return handleApprove(request);
    Alert.alert(
      'Check the matches first',
      `${request.business_name} shares details with another application or business (shown on the card). A match isn't proof of anything; approve once you've checked.`,
      [{ text: 'Cancel', style: 'cancel' }, { text: 'Approve anyway', onPress: () => handleApprove(request) }]
    );
  }

  async function handleApprove(request) {
    setProcessingIds((prev) => ({ ...prev, [request.id]: true }));
    try {
      await supabase.rpc('approve_business_partner_request', { request_id_param: request.id });
      Alert.alert('Approved', `${request.business_name} is now a business partner.`);
      load();
    } catch (e) {
      presentRecoverableError(Alert, { what: 'complete that', error: e, onRetry: () => handleApprove(request) });
    }
    setProcessingIds((prev) => ({ ...prev, [request.id]: false }));
  }

  async function handleDeny(request) {
    setProcessingIds((prev) => ({ ...prev, [request.id]: true }));
    try {
      await supabase.rpc('deny_business_partner_request', { request_id_param: request.id });
      load();
    } catch (e) {
      presentRecoverableError(Alert, { what: 'complete that', error: e, onRetry: () => handleDeny(request) });
    }
    setProcessingIds((prev) => ({ ...prev, [request.id]: false }));
  }

  async function handleRequestMoreInfo(request) {
    const notes = (notesDrafts[request.id] || '').trim();
    if (!notes) {
      Alert.alert('A note is required', 'Let the applicant know what to add before sending.');
      return;
    }
    setProcessingIds((prev) => ({ ...prev, [request.id]: true }));
    try {
      await supabase.rpc('request_more_business_partner_info', { request_id_param: request.id, notes_param: notes });
      setExpandedNotesId(null);
      setNotesDrafts((prev) => ({ ...prev, [request.id]: '' }));
      load();
    } catch (e) {
      presentRecoverableError(Alert, { what: 'complete that', error: e, onRetry: () => handleRequestMoreInfo(request) });
    }
    setProcessingIds((prev) => ({ ...prev, [request.id]: false }));
  }

  return (
    <SafeAreaView style={styles.container}>
      <FlatList
        data={requests}
        keyExtractor={(item) => item.id}
        contentContainerStyle={{ padding: spacing.lg }}
        refreshControl={<PullToRefresh refreshing={refreshing} onRefresh={onRefresh} />}
        ListHeaderComponent={<>
        <AdminBusinessVerificationSection refreshKey={refreshing} />
        {mediaMatchPairs(duplicates).length ? (
          <View style={styles.card}>
            <Text style={styles.businessName}>Identical images on different businesses</Text>
            <AdminDuplicateWarnings rows={mediaMatchPairs(duplicates)} onDismiss={handleDismissDuplicate} title="Same logo or offer photo" />
          </View>
        ) : null}
        {emerging.length ? (
          <View style={styles.card}>
            <Text style={styles.businessName}>Business wording no category covers</Text>
            <Text style={styles.contact}>Three or more different businesses described themselves, in their own words, in a way no category covers. That alone never justifies a new category: file it under an existing category whenever one fits (its qualities stay attributes on each business). Add a new category only when this is something customers would actually ask for by name.</Text>
            {emerging.map((flag) => (
              <View key={flag.phrase_key} style={{ marginTop: spacing.sm }}>
                <Text style={styles.category}>{flag.sample_phrase} · {flag.applicants} distinct businesses</Text>
                {Array.isArray(flag.wordings) && flag.wordings.length ? (
                  <Text style={styles.contact}>They wrote: {flag.wordings.map((w) => `"${w}"`).join(', ')}</Text>
                ) : null}
                {existingCategoryMatches(flag.sample_phrase).length ? (
                  <View>
                    <Text style={styles.contact}>Already covered? These existing categories match their words:</Text>
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
                      {existingCategoryMatches(flag.sample_phrase).map((m) => (
                        <TouchableOpacity
                          key={`${m.category}|${m.subcategory}`}
                          onPress={() => {
                            setEmGroup((p) => ({ ...p, [flag.phrase_key]: m.category }));
                            setEmName((p) => ({ ...p, [flag.phrase_key]: m.subcategory }));
                          }}
                          accessibilityRole="button"
                          accessibilityLabel={`Use existing category ${m.pathLabel}`}
                        >
                          <Text style={[styles.contact, { fontWeight: '700', color: colors.primaryText }]}>{m.pathLabel}</Text>
                        </TouchableOpacity>
                      ))}
                    </View>
                  </View>
                ) : null}
                <Text style={styles.contact}>Pick a group and a name. An existing category's name files these applications under it (the default); a new name creates the category, only for a real customer intent. Either way the applications are mapped (an already-approved business is updated too) and the wording is remembered. Nothing happens until you confirm.</Text>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs }}>
                  {BUSINESS_CATEGORIES.map((c) => (
                    <TouchableOpacity key={c.key} onPress={() => setEmGroup((p) => ({ ...p, [flag.phrase_key]: c.key }))} accessibilityRole="button" accessibilityState={{ selected: emGroup[flag.phrase_key] === c.key }} accessibilityLabel={c.label}>
                      <Text style={[styles.contact, emGroup[flag.phrase_key] === c.key && { fontWeight: '800', color: colors.primaryText }]}>{c.label}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
                <TextInput
                  style={styles.notesInput}
                  value={emName[flag.phrase_key] ?? flag.sample_phrase}
                  onChangeText={(t) => setEmName((p) => ({ ...p, [flag.phrase_key]: t }))}
                  maxLength={40}
                  placeholderTextColor={colors.textTertiary}
                  accessibilityLabel="Category name"
                />
                <View style={{ flexDirection: 'row', gap: spacing.md }}>
                  <TouchableOpacity onPress={() => handleResolveEmerging(flag)} accessibilityRole="button" accessibilityLabel={`Add category ${flag.sample_phrase}`}>
                    <Text style={[styles.contact, { fontWeight: '700', color: colors.primaryText }]}>＋ Add category</Text>
                  </TouchableOpacity>
                  <TouchableOpacity onPress={() => handleDismissEmerging(flag)} accessibilityRole="button" accessibilityLabel={`Dismiss ${flag.sample_phrase}`}>
                    <Text style={styles.contact}>Not a category</Text>
                  </TouchableOpacity>
                </View>
              </View>
            ))}
          </View>
        ) : null}
        </>}
        ListEmptyComponent={
          <FadeInState style={styles.emptyState}>
            <EmptyCopy id="admin_business_requests" />
          </FadeInState>
        }
        renderItem={({ item }) => (
          <View style={styles.card}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
              <Text style={styles.businessName}>{item.business_name}</Text>
              <Text style={[styles.statusBadge, item.status === 'approved' && styles.statusApproved, item.status === 'denied' && styles.statusDenied, item.status === 'needs_info' && styles.statusNeedsInfo]}>
                {item.status === 'needs_info' ? 'needs info' : item.status}
              </Text>
            </View>
            {item.source === 'web' ? (
              <Text style={styles.requester}>
                🌐 Web application — {item.applicant_name} ({item.applicant_email}
                {item.applicant_phone ? `, ${item.applicant_phone}` : ''})
              </Text>
            ) : (
              <Text style={styles.requester}>Requested by {item.profiles?.display_name}</Text>
            )}
            {item.category ? (
              <Text style={styles.category}>
                {BUSINESS_CATEGORIES.find((c) => c.key === item.category)?.label ?? item.category}
              </Text>
            ) : null}
            {item.unlisted_category_text ? (
              <Text style={styles.contact}>🏷️ Couldn't find a category — they said: "{item.unlisted_category_text}"</Text>
            ) : null}
            {item.status === 'pending' || item.status === 'approved' ? (
              <>
                <TouchableOpacity
                  onPress={() => openMapper(item)}
                  accessibilityRole="button"
                  accessibilityLabel={`Set category for ${item.business_name}`}
                >
                  <Text style={styles.category}>{item.category ? 'Change category' : 'Set category'}</Text>
                </TouchableOpacity>
                {mapOpenId === item.id ? (
                  <View style={{ marginBottom: spacing.sm }}>
                    {suggestions[item.id] ? (
                      <Text style={styles.contact}>
                        Suggested: {BUSINESS_CATEGORIES.find((c) => c.key === suggestions[item.id].category)?.label ?? suggestions[item.id].category}
                        {suggestions[item.id].source === 'remembered' ? ' (from a phrase you mapped before)' : ''}
                      </Text>
                    ) : null}
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs }}>
                      {BUSINESS_CATEGORIES.map((c) => (
                        <TouchableOpacity key={c.key} onPress={() => { setMapCategory(c.key); setMapSub(null); }} accessibilityRole="button" accessibilityState={{ selected: mapCategory === c.key }} accessibilityLabel={c.label}>
                          <Text style={[styles.contact, mapCategory === c.key && { fontWeight: '800', color: colors.primaryText }]}>{c.label}</Text>
                        </TouchableOpacity>
                      ))}
                    </View>
                    {mapCategory && subcategoryOptionsFor(mapCategory).length > 0 ? (
                      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs, marginTop: spacing.xs }}>
                        {subcategoryOptionsFor(mapCategory).map((sub) => (
                          <TouchableOpacity key={sub} onPress={() => setMapSub(mapSub === sub ? null : sub)} accessibilityRole="button" accessibilityState={{ selected: mapSub === sub }} accessibilityLabel={sub}>
                            <Text style={[styles.contact, mapSub === sub && { fontWeight: '800', color: colors.primaryText }]}>{sub}</Text>
                          </TouchableOpacity>
                        ))}
                      </View>
                    ) : null}
                    {mapCategory ? (
                      <View style={{ marginTop: spacing.xs }}>
                        <Text style={styles.contact}>Not in the list? Add it under {BUSINESS_CATEGORIES.find((c) => c.key === mapCategory)?.label ?? mapCategory}:</Text>
                        <TextInput
                          style={styles.notesInput}
                          value={newTagText}
                          onChangeText={setNewTagText}
                          placeholder={item.unlisted_category_text ? `e.g. ${item.unlisted_category_text}` : 'New category name'}
                          placeholderTextColor={colors.textTertiary}
                          maxLength={40}
                          accessibilityLabel="New category name"
                        />
                        {newTagText.trim().length >= 2 ? (
                          <TouchableOpacity onPress={() => handleAddCategory(item)} accessibilityRole="button" accessibilityLabel={`Add category ${newTagText.trim()}`}>
                            <Text style={[styles.contact, { fontWeight: '700', color: colors.primaryText }]}>＋ Add "{newTagText.trim()}"</Text>
                          </TouchableOpacity>
                        ) : null}
                      </View>
                    ) : null}
                    {item.unlisted_category_text ? (
                      <TouchableOpacity onPress={() => setMapRemember(!mapRemember)} accessibilityRole="checkbox" accessibilityState={{ checked: mapRemember }}>
                        <Text style={styles.contact}>{mapRemember ? '☑' : '☐'} Remember "{item.unlisted_category_text.toLowerCase().trim()}" for next time</Text>
                      </TouchableOpacity>
                    ) : null}
                    <TouchableOpacity style={styles.approveButton} onPress={() => handleMapCategory(item)} disabled={processingIds[item.id]} accessibilityRole="button" accessibilityLabel="Save category">
                      <Text style={styles.approveButtonText}>Save category</Text>
                    </TouchableOpacity>
                  </View>
                ) : null}
              </>
            ) : null}
            {item.business_description ? <Text style={styles.description}>{item.business_description}</Text> : null}
            {item.contact_info ? <Text style={styles.contact}>📞 {item.contact_info}</Text> : null}
            {item.website ? <Text style={styles.contact}>🔗 {item.website}</Text> : null}
            {item.phone ? <Text style={styles.contact}>📱 {item.phone}</Text> : null}
            {item.address ? <Text style={styles.contact}>📍 {item.address}</Text> : null}
            <AdminDuplicateWarnings
              rows={[...warningsFor(duplicates, 'application', item.id),
                ...(item.resulting_partner_id ? warningsFor(duplicates, 'business', item.resulting_partner_id) : [])]}
              onDismiss={handleDismissDuplicate}
              title={item.status === 'pending' ? 'Check before approving' : 'Shared details'}
            />
            {/* 20270416: the approved business's offers, collapsed; read only when opened (admins only) */}
            {item.resulting_partner_id ? <AdminOfferHistory partnerId={item.resulting_partner_id} /> : null}
            {item.attributes?.length ? (
              <Text style={styles.contact}>✨ {item.attributes.map((a) => businessAttributeLabel(a)).join(', ')}</Text>
            ) : null}
            {item.cuisine ? <Text style={styles.contact}>🍽️ {cuisineLabel(item.cuisine)}</Text> : null}
            {item.priority_occasions?.length ? (
              <Text style={styles.contact}>🎉 Wants more: {item.priority_occasions.map((o) => occasionLabel(o)).join(', ')}</Text>
            ) : null}
            {item.reviewed_by ? (
              <Text style={styles.contact}>Reviewed {item.reviewed_at ? new Date(item.reviewed_at).toLocaleDateString() : ''}</Text>
            ) : null}
            {item.status === 'needs_info' && item.admin_notes ? (
              <Text style={styles.needsInfoNote}>Waiting on: {item.admin_notes}</Text>
            ) : null}
            {item.status === 'pending' && (
              <>
                <View style={styles.actionsRow}>
                  <TouchableOpacity
                    style={styles.approveButton}
                    onPress={() => confirmApprove(item)}
                    disabled={processingIds[item.id]}
                    accessibilityLabel={`Approve ${item.business_name}`}
                    accessibilityRole="button"
                  >
                    <Text style={styles.approveButtonText}>Approve</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.requestInfoButton}
                    onPress={() => setExpandedNotesId(expandedNotesId === item.id ? null : item.id)}
                    disabled={processingIds[item.id]}
                    accessibilityLabel={`Request more information for ${item.business_name}`}
                    accessibilityRole="button"
                  >
                    <Text style={styles.requestInfoButtonText}>Request Info</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.denyButton}
                    onPress={() => handleDeny(item)}
                    disabled={processingIds[item.id]}
                    accessibilityLabel={`Deny ${item.business_name}`}
                    accessibilityRole="button"
                  >
                    <Text style={styles.denyButtonText}>Deny</Text>
                  </TouchableOpacity>
                </View>
                {expandedNotesId === item.id && (
                  <View style={styles.notesInputRow}>
                    <TextInput
                      style={styles.notesInput}
                      placeholder="What does the applicant still need to add?"
                      placeholderTextColor={colors.textTertiary}
                      value={notesDrafts[item.id] || ''}
                      onChangeText={(text) => setNotesDrafts((prev) => ({ ...prev, [item.id]: text }))}
                      multiline
                    />
                    <TouchableOpacity
                      style={[styles.sendNotesButton, (processingIds[item.id]) && disabledButtonStyle(colors)]}
                      onPress={() => handleRequestMoreInfo(item)}
                      disabled={processingIds[item.id]}
                      accessibilityLabel={`Send info request for ${item.business_name}`}
                      accessibilityRole="button"
                    >
                      <Text style={styles.sendNotesButtonText}>Send</Text>
                    </TouchableOpacity>
                  </View>
                )}
              </>
            )}
          </View>
        )}
      />
    </SafeAreaView>
  );
}

const getStyles = (colors, shadow) => StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  emptyState: { alignItems: 'center', paddingTop: spacing.xxl },
  emptyText: { color: colors.textTertiary, textAlign: 'center' },
  card: {
    backgroundColor: colors.surface, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border,
    padding: spacing.md, marginBottom: spacing.md, ...shadow.card,
  },
  businessName: { ...typography.bodyBold, color: colors.textPrimary, fontSize: 16 },
  requester: { color: colors.textTertiary, fontSize: 12, marginTop: 2, marginBottom: spacing.xs },
  category: { color: colors.textSecondary, fontSize: 12, fontWeight: '600', marginBottom: spacing.sm },
  statusBadge: { color: colors.textTertiary, fontSize: 12, fontWeight: '700', textTransform: 'uppercase' },
  statusApproved: { color: colors.success },
  statusDenied: { color: colors.textTertiary },
  statusNeedsInfo: { color: colors.warning },
  description: { color: colors.textSecondary, fontSize: 13, marginBottom: spacing.xs, lineHeight: 18 },
  contact: { color: colors.textTertiary, fontSize: 12, marginBottom: spacing.sm },
  needsInfoNote: { color: colors.warning, fontSize: 12, fontWeight: '600', marginBottom: spacing.sm },
  actionsRow: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.sm },
  approveButton: { flex: 1, backgroundColor: colors.success, borderRadius: radius.full, paddingVertical: 12, alignItems: 'center' },
  approveButtonText: { color: '#fff', fontWeight: '700', fontSize: 13 },
  requestInfoButton: { ...PRIMARY_BUTTON, flex: 1, backgroundColor: colors.surfaceElevated, alignItems: 'center', borderWidth: 1, borderColor: colors.primaryBorder },
  requestInfoButtonText: { color: colors.primaryText, fontWeight: '700', fontSize: 13 },
  denyButton: { flex: 1, backgroundColor: colors.surfaceElevated, borderRadius: radius.full, paddingVertical: 12, alignItems: 'center' },
  denyButtonText: { color: colors.textSecondary, fontWeight: '700', fontSize: 13 },
  notesInputRow: { marginTop: spacing.sm },
  notesInput: {
    backgroundColor: colors.surfaceElevated, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border,
    padding: spacing.sm, color: colors.textPrimary, fontSize: 13, minHeight: 60, textAlignVertical: 'top',
  },
  sendNotesButton: { ...PRIMARY_BUTTON, backgroundColor: colors.primary, alignItems: 'center', marginTop: spacing.sm },
  sendNotesButtonText: { color: colors.onPrimary, fontWeight: '700', fontSize: 13 },
});