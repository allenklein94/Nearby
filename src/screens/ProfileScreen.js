import MyCommunitiesSection from '../components/MyCommunitiesSection';
import YourProgressDetails from '../components/YourProgressDetails';
import LoadErrorState from '../components/LoadErrorState';
import { usePostHog } from 'posthog-react-native';
import { getMomentumStats } from '../services/momentum';
import { getInsightsStats } from '../services/insights';
import React, { useEffect, useRef, useState } from 'react';
import { presentRecoverableError } from '../utils/recoverableError';
import { View, Text, TextInput, TouchableOpacity, StyleSheet, SafeAreaView, Alert, Image, ScrollView, Modal, FlatList, KeyboardAvoidingView, Platform, UIManager } from 'react-native';
import KeyboardSafeView from '../components/KeyboardSafeView';
import FieldError from '../components/FieldError';
import useFormErrors from '../hooks/useFormErrors';
import { supabase } from '../services/supabase';
import { readMyProfile } from '../services/myProfile';
import { useTheme } from '../context/ThemeContext';
import { joinedNearbyDate } from '../utils/joinedDate';
import { useLanguage } from '../context/LanguageContext';
import { pickProfilePhoto, uploadProfilePhoto, getSignedPhotoUrl } from '../services/photos';
import { pickExtraPhoto, uploadExtraPhoto, getExtraPhotos, deleteExtraPhoto, setAsMainPhoto } from '../services/extraPhotos';
import { screenUserContent, blockedByScreening, handledScreeningRefusal } from '../services/userContentScreening';
import { UGC_KINDS, normalizeUgcText } from '../utils/ugcText';
import { getProfileQuickStats, getAchievements, getEarnedProfileStats } from '../services/homeDashboard';
import { startRecording, stopRecording, uploadVoiceIntro, getSignedVoiceIntroUrl, deleteVoiceIntro } from '../services/voiceNotes';
import { BASICS_FIELDS } from '../constants/basicsFields';
import { basicsLabel, basicsPlaceholder, basicsOption } from '../i18n/basicsVocab';
import { categoryName } from '../i18n/categoryNames';
import { PROMPT_QUESTIONS } from '../constants/promptQuestions';
import { GENDER_IDENTITY_OPTIONS } from '../constants/genderOptions';
import { ETHNICITY_OPTIONS } from '../constants/ethnicityOptions';
import { feetInchesToTotalInches, isBlankHeightPair, totalInchesToFeetInches } from '../utils/heightUnits';
import { PERSONAL_INTEREST_OPTIONS as INTEREST_OPTIONS } from '../constants/gatheringCategories';
import { COMFORT_LEVELS, parseComfortLevels, serializeComfortLevels, toggleComfortLevel } from '../constants/socialComfort';
import TagGroupPicker from '../components/TagGroupPicker';
import { CUISINE_OPTIONS, VENUE_PREFERENCE_OPTIONS } from '../constants/businessAttributes';
import VoicePlayButton from '../components/VoicePlayButton';
import { typography, spacing, radius } from '../theme';

import { modalAnimation, showSuccessToast, animateLayout, NLoader } from '../motion';
import { countLabel } from '../utils/plural';
import useCategoryNames from '../hooks/useCategoryNames';
import { profileFormSnapshot, isProfileFormDirty } from '../utils/profileEditDirty';
import useLeaveGuard from '../hooks/useLeaveGuard';
import ToggleRow from '../components/ToggleRow';
import { Ionicons } from '@expo/vector-icons';
import { FUNCTIONAL_ICONS, FUNCTIONAL_ICON_SIZE } from '../constants/functionalIcons';
import { PRIMARY_BUTTON } from '../constants/buttonStates';
import { sharingSwitchValue } from '../utils/sharingSwitches';
import { datingBasicsVisibleFrom, profileBasicsVisibleFrom, datingToggleKeys, toggledDisplayKeys, PROFILE_DISPLAY_KEYS } from '../constants/sensitiveBasics';
const MAX_VOICE_INTRO_SECONDS = 30;

if (Platform.OS === 'android' && UIManager.setLayoutAnimationEnabledExperimental) {
  UIManager.setLayoutAnimationEnabledExperimental(true);
}

const MAX_EXTRA_PHOTOS = 6;
// The connection-goal chips store the English value; the label is ui.profile.goal.<key>.
const GOAL_KEYS = { 'Meet friends': 'meetFriends', Date: 'date', Network: 'network', 'Explore my city': 'exploreCity', 'Find community': 'findCommunity', 'Get out more': 'getOutMore' };
const MAX_PROMPTS = 3;

const PROFILE_COMPLETENESS_ITEMS = [
  // labels: ui.profile.completeness.<key>
  { key: 'photo' }, { key: 'bio' }, { key: 'prompt' }, { key: 'interests' }, { key: 'connectionGoal' }, { key: 'extraPhoto' },
];

function getProfileCompleteness({ photoUrl, bio, prompts, interests, connectionGoal, extraPhotos }) {
  const checks = {
    photo: !!photoUrl,
    bio: !!bio.trim(),
    prompt: prompts.length > 0,
    interests: interests.length > 0,
    connectionGoal: !!connectionGoal,
    extraPhoto: extraPhotos.length > 0,
  };
  const missing = PROFILE_COMPLETENESS_ITEMS.filter((item) => !checks[item.key]);
  const percent = Math.round(
    ((PROFILE_COMPLETENESS_ITEMS.length - missing.length) / PROFILE_COMPLETENESS_ITEMS.length) * 100
  );
  return { percent, missing };
}

function AccordionField({ field, value: storedValue, expanded, onToggle, children }) {
  const { t, language } = useLanguage();
  const label = basicsLabel(field, language);
  const value = field.type === 'select' ? basicsOption(field.key, storedValue, language) : storedValue;
  const { colors } = useTheme();
  const styles = getAccordionStyles(colors);

  return (
    <View style={styles.wrap}>
      <TouchableOpacity
        style={styles.header}
        onPress={onToggle}
        activeOpacity={0.85}
        accessibilityLabel={`${label}${value ? t('ui.profile.currentlyA11y', { value: value }) : t('ui.profile.notSetA11y')}`}
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        accessibilityHint={expanded ? t('ui.profile.doubleTapToCollapseA11y') : t('ui.profile.doubleTapToExpandAndA11y')}
      >
        <Text style={styles.headerLabel}>{field.icon} {label}</Text>
        <View style={styles.headerRight}>
          {value ? <Text style={styles.headerValue} numberOfLines={1}>{value}</Text> : null}
          <Text style={styles.chevron}>{expanded ? '⌃' : '⌄'}</Text>
        </View>
      </TouchableOpacity>
      {expanded && <View style={styles.body}>{children}</View>}
    </View>
  );
}

const getAccordionStyles = (colors) => StyleSheet.create({
  wrap: { borderBottomWidth: 1, borderBottomColor: colors.border },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: spacing.md },
  headerLabel: { color: colors.textPrimary, fontSize: 14, fontWeight: '600' },
  headerRight: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, flexShrink: 1, marginLeft: spacing.sm },
  headerValue: { color: colors.textTertiary, fontSize: 13, flexShrink: 1 },
  chevron: { color: colors.textTertiary, fontSize: 14 },
  body: { paddingBottom: spacing.md },
});

// Item 35 (owner, 2026-10-08): one component, two jobs. mode 'summary' = the Profile tab (a destination: who you are, interests,
// friends, gatherings, business, settings); mode 'edit' = the Edit Profile screen (EditProfileScreen.js), the editing task.
export default function ProfileScreen({ navigation, route, mode = 'summary' }) {
  const editing = mode === 'edit';
  const names = useCategoryNames(); // category / occasion names shown in the person's language (display only)
  const { colors, shadow } = useTheme();
  const { t, language } = useLanguage();
  const styles = getStyles(colors, shadow);
  const [displayName, setDisplayName] = useState('');
  const [joinedAt, setJoinedAt] = useState(null);
  const joinedLabel = joinedNearbyDate(joinedAt, language);
  const [bio, setBio] = useState('');
  const [userId, setUserId] = useState(null);
  const [photoUrl, setPhotoUrl] = useState(null);
  const [photoVerified, setPhotoVerified] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [extraPhotos, setExtraPhotos] = useState([]);
  const [uploadingExtra, setUploadingExtra] = useState(false);
  const [interests, setInterests] = useState([]);
  // The onboarding social-plans answer (owner, 2026-11-22: editable later). Several choices; 'open' exclusive; ranking only.
  const [socialComfortLevels, setSocialComfortLevels] = useState([]);
  // Item 100 (CLAUDE.md, "Let the recipient contribute preferences without
  // spoiling the surprise"), half A: a real, optional, self-declared
  // standing preference -- same posture as `interests` above, drawn from
  // the exact same CUISINE_OPTIONS/BUSINESS_ATTRIBUTE_OPTIONS vocabulary
  // business_requests.cuisine/attributes already use. A connected friend
  // reading this for scoring purposes (getWhoForPreferenceSignals) isn't a
  // new access grant -- it's the same profile row ViewProfileScreen
  // already reads for a friend.
  const [cuisinePreferences, setCuisinePreferences] = useState([]);
  const [venuePreferences, setVenuePreferences] = useState([]);
  const [pronouns, setPronouns] = useState('');
  const [gender, setGender] = useState('');
  const [sexualOrientation, setSexualOrientation] = useState('');
  const [genderIdentity, setGenderIdentity] = useState([]);
  const [interestedInGenders, setInterestedInGenders] = useState([]);
  // Profile/Dating/Settings reorganization (CLAUDE.md, Aug 29 2026):
  // extends the exact reasoning already locked for gender_identity/
  // interested_in_genders (a fact about yourself, even when it's also
  // consumed by dating matching, belongs where you describe yourself --
  // not a screen away in a "preferences" surface). Both moved here from
  // Settings' "Dating Preferences" card, which now correctly holds only
  // real preferences about *other people* (age range, ethnicity_preferences)
  // and app-level Looking For intent -- never a fact about the caller
  // themselves. myEthnicity is a self-description, saved through the same
  // bottom Save button as gender_identity; the two "hidden" toggles keep
  // their original instant-write behavior, just relocated next to the
  // fields they actually control.
  const [myEthnicity, setMyEthnicity] = useState(null);
  const [genderHidden, setGenderHidden] = useState(false);
  const [ethnicityHidden, setEthnicityHidden] = useState(false);
  // 20270439 / 20270440 (owner, 2026-11-28): null = the server doesn't have the switch yet (switch not shown).
  const [orientationVisible, setOrientationVisible] = useState(null);
  // 20270459 (owner D1 + D2): null = the server doesn't have the column yet (switch left out)
  const [ethnicityVisible, setEthnicityVisible] = useState(null);
  const [datingBasicsVisible, setDatingBasicsVisible] = useState(null);
  const [profileBasicsVisible, setProfileBasicsVisible] = useState(null); // 20270463: diet on the general profile
  const [birthdaySharing, setBirthdaySharing] = useState(null);
  // Phase F (CLAUDE.md, Sep 3 2026 master plan) -- height promoted out
  // of the free-text basics.height field into a real first-class column,
  // matching the exact gender/ethnicity precedent above: a real feet+
  // inches picker, saved through this same bottom Save button. The
  // legacy basics.height text field is deliberately left completely
  // untouched by this -- someone who already typed a height only gets
  // the real, filterable version once they re-enter it here.
  const [heightFeet, setHeightFeet] = useState('');
  const [heightInchesVal, setHeightInchesVal] = useState('');
  const [basics, setBasics] = useState({});
  const [prompts, setPrompts] = useState([]);
  const [questionPickerVisible, setQuestionPickerVisible] = useState(false);
  const [editingPromptIndex, setEditingPromptIndex] = useState(null);
  const [answerModalVisible, setAnswerModalVisible] = useState(false);
  const [draftQuestion, setDraftQuestion] = useState('');
  const [draftAnswer, setDraftAnswer] = useState('');
  const [expandedField, setExpandedField] = useState(null);
  // Your communities open in place under Your connections (screen-reduction audit B8).
  const [showCommunities, setShowCommunities] = useState(false);
  // Your Progress (owner 2026-10-24) expands in place here; it replaced the separate Momentum / "Your Activity" screen. One inline
  // expansion at a time (item 31): opening it closes Your communities and vice versa. Its data loads only when it is open.
  const [progressOpen, setProgressOpen] = useState(false);
  const [progress, setProgress] = useState({ loading: false, error: false, momentum: null, insights: null });
  const progressOpenRef = useRef(false);
  const progressYRef = useRef(0);
  const scrollYRef = useRef(0);
  const posthog = usePostHog();
  const [quickStats, setQuickStats] = useState({ communities: 0, friends: 0, upcomingPlans: 0, pastGatherings: 0 });
  const [achievements, setAchievements] = useState([]);
  const [managesBusiness, setManagesBusiness] = useState(false);
  const [earnedStats, setEarnedStats] = useState({ favoriteVibe: null, usuallyActive: null });
  const [connectionGoal, setConnectionGoal] = useState('');
  const [voiceIntroPath, setVoiceIntroPath] = useState(null);
  const [isRecordingIntro, setIsRecordingIntro] = useState(false);
  const [recordingIntroSeconds, setRecordingIntroSeconds] = useState(0);
  const [uploadingIntro, setUploadingIntro] = useState(false);
  const recordingIntroRef = useRef(null);
  const recordingIntroTimerRef = useRef(null);
  const scrollRef = useRef(null);
  const form = useFormErrors({ scrollRef });
  const editSectionYRef = useRef(0);
  const interestsSectionYRef = useRef(0);
  // Edit mode: what the form held when it loaded (or was last saved), so Back can tell whether anything would be lost.
  const baselineRef = useRef(null);
  const allowLeaveRef = useRef(false);
  const dirtyRef = useRef(false);

  useEffect(() => {
    if (editing) load();
    // The summary loads on every focus (first focus included), so changes saved on Edit Profile show the moment the person
    // comes back so changes saved on Edit Profile show the moment the person comes back. An open Your Progress refreshes too.
    const unsubscribe = editing ? null : navigation.addListener?.('focus', () => { load(); if (progressOpenRef.current) loadProgress(); });
    return () => {
      if (unsubscribe) unsubscribe();
      if (recordingIntroTimerRef.current) clearInterval(recordingIntroTimerRef.current);
    };
  }, []);

  // Taxonomy audit Phase 1: Settings' "Gender identity & who you're
  // interested in are managed on your Profile ->" link lands here.
  // editSectionYRef isn't measured until the About You section actually
  // lays out, so this waits a beat for that -- same short-delay convention
  // this codebase already uses elsewhere for "wait for layout before
  // scrolling" (e.g. RootNavigator's pending-navigation consume).
  useEffect(() => {
    if (route?.params?.scrollToGenderSection) {
      const timer = setTimeout(() => {
        scrollRef.current?.scrollTo({ y: editSectionYRef.current, animated: true });
      }, 300);
      return () => clearTimeout(timer);
    }
  }, [route?.params?.scrollToGenderSection]);

  // Item 56 fast-follow ("no dead ends" -- CLAUDE.md): Settings' own
  // RecommendationCustomizePanel "Add Interests" link lands here, scrolled
  // straight to the interest picker itself rather than just the top of
  // "Edit Your Profile" -- same wait-a-beat-then-scroll pattern
  // scrollToGenderSection already established just above.
  useEffect(() => {
    if (route?.params?.scrollToInterestsSection) {
      const timer = setTimeout(() => {
        scrollRef.current?.scrollTo({ y: interestsSectionYRef.current, animated: true });
      }, 300);
      return () => clearTimeout(timer);
    }
  }, [route?.params?.scrollToInterestsSection]);

  // Same two reads, same calculations as the retired Momentum screen.
  async function loadProgress() {
    setProgress((prev) => ({ ...prev, loading: !prev.momentum && !prev.insights, error: false }));
    try {
      const [momentum, insights] = await Promise.all([getMomentumStats(), getInsightsStats()]);
      setProgress({ loading: false, error: false, momentum, insights });
    } catch (e) {
      setProgress((prev) => ({ ...prev, loading: false, error: true }));
    }
  }

  function setProgressExpanded(open) {
    progressOpenRef.current = open;
    setProgressOpen(open);
    if (open) {
      setShowCommunities(false);
      // Audit B11's usage signal kept (owner, 2026-10-09): no personal detail, only that it was opened and from where.
      posthog?.capture('momentum_viewed', { source: route?.params?.expandProgress ? 'push' : 'profile' });
      loadProgress();
    } else if (scrollYRef.current > progressYRef.current) {
      // Collapsing from inside the details keeps the person at the section, not wherever the shorter page would leave them.
      scrollRef.current?.scrollTo({ y: progressYRef.current, animated: false });
    }
  }

  // A push that used to open the Momentum screen opens Profile with Your Progress expanded and in view.
  useEffect(() => {
    if (!route?.params?.expandProgress) return undefined;
    setProgressExpanded(true);
    const timer = setTimeout(() => scrollRef.current?.scrollTo({ y: progressYRef.current, animated: true }), 300);
    return () => clearTimeout(timer);
  }, [route?.params?.expandProgress]);

  async function load() {
    const { data: sessionData } = await supabase.auth.getSession();
    const id = sessionData?.session?.user?.id;
    setUserId(id);

    // The profile row needs to resolve first (several fetches below key
    // off id/managed_partner_id) -- but nothing after it needs each
    // other's result, they were only ever chained one after another,
    // which meant the screen's fields visibly filled in one at a time
    // instead of all at once. Fired together instead, same fix already
    // applied to Home's load().
    const { data } = await readMyProfile('*');
    if (data) {
      setDisplayName(data.display_name || '');
      setJoinedAt(data.created_at ?? null);
      setBio(data.bio || '');
      setPhotoVerified(!!data.photo_verified);
      setInterests(data.interests || []);
      setSocialComfortLevels(parseComfortLevels(data.social_comfort_level));
      setCuisinePreferences(data.cuisine_preferences || []);
      setVenuePreferences(data.venue_preferences || []);
      setPronouns(data.pronouns || '');
      setGender(data.gender || '');
      setSexualOrientation(data.sexual_orientation || '');
      setGenderIdentity(data.gender_identity || []);
      setInterestedInGenders(data.interested_in_genders || []);
      setMyEthnicity(data.ethnicity ?? null);
      setGenderHidden(data.gender_hidden ?? false);
      setEthnicityHidden(data.ethnicity_hidden ?? false);
      setOrientationVisible(sharingSwitchValue(data, 'sexual_orientation_visible'));
      setEthnicityVisible(sharingSwitchValue(data, 'ethnicity_visible'));
      setDatingBasicsVisible(datingBasicsVisibleFrom(data));
      setProfileBasicsVisible(profileBasicsVisibleFrom(data));
      setBirthdaySharing(sharingSwitchValue(data, 'share_birthday_with_connections'));
      const heightPair = totalInchesToFeetInches(data.height_inches);
      setHeightFeet(heightPair.feet);
      setHeightInchesVal(heightPair.inches);
      setBasics(data.basics || {});
      setPrompts(data.prompts || []);
      setConnectionGoal(data.connection_goal || '');
      setVoiceIntroPath(data.voice_intro_path || null);
      setManagesBusiness(!!data.managed_partner_id);
      baselineRef.current = profileFormSnapshot({
        displayName: data.display_name || '', bio: data.bio || '', interests: data.interests || [],
        socialComfortLevels: parseComfortLevels(data.social_comfort_level),
        cuisinePreferences: data.cuisine_preferences || [], venuePreferences: data.venue_preferences || [],
        pronouns: data.pronouns || '', gender: data.gender || '', sexualOrientation: data.sexual_orientation || '',
        genderIdentity: data.gender_identity || [], interestedInGenders: data.interested_in_genders || [],
        myEthnicity: data.ethnicity ?? null, heightFeet: heightPair.feet, heightInchesVal: heightPair.inches,
        basics: data.basics || {}, prompts: data.prompts || [], connectionGoal: data.connection_goal || '',
      });
    }

    // Quietly keep the stored timezone current — used server-side
    // so daily AI usage limits reset at the user's actual midnight,
    // not the database server's default UTC midnight. Fire-and-forget,
    // same as before -- never awaited either way.
    try {
      const deviceTimezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      if (deviceTimezone) {
        supabase.from('profiles').update({ timezone: deviceTimezone }).eq('id', id);
      }
    } catch (e) {
      // fail quietly, this is a background nicety, not critical
    }

    await Promise.all([
      data?.photo_url ? getSignedPhotoUrl(data.photo_url).then(setPhotoUrl) : Promise.resolve(),
      getExtraPhotos(id).then(setExtraPhotos),
      getProfileQuickStats().then(setQuickStats),
      getAchievements().then(setAchievements),
      getEarnedProfileStats()
        .catch(() => ({ favoriteVibe: null, usuallyActive: null }))
        .then(setEarnedStats),
    ]);
  }

  // Aug 30 2026 (CLAUDE.md, external product-critique reply): "Dating
  // should own the dating-specific information" -- this "why someone
  // would be lucky to date you" note is dating-specific matchmaking copy,
  // not general profile content. It now lives once, on
  // DatingPreferencesScreen, alongside the rest of what's genuinely
  // dating-specific (Looking For, age range, ethnicity preferences) --
  // removed from here so it isn't the same AI action offered from two
  // unrelated screens with no stated relationship between them.

  function toggleFieldExpanded(key) {
    animateLayout();
    setExpandedField((prev) => (prev === key ? null : key));
  }

  function toggleInterest(interest) {
    setInterests((prev) =>
      prev.includes(interest) ? prev.filter((i) => i !== interest) : [...prev, interest]
    );
  }

  function toggleCuisinePreference(key) {
    setCuisinePreferences((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]));
  }

  function toggleVenuePreference(key) {
    setVenuePreferences((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]));
  }

  // Same instant-write shape SettingsScreen's own toggleNotifPref already
  // established for these exact two columns -- relocated, not redesigned.
  async function toggleHiddenPref(key, value, setter) {
    setter(value);
    const { error } = await supabase.from('profiles').update({ [key]: value }).eq('id', userId);
    if (error) {
      setter(!value);
      presentRecoverableError(Alert, { what: 'complete that', error: error, onRetry: () => toggleHiddenPref(key, value, setter) });
    }
  }

  // Show my ethnicity (D1): one switch; showing also clears the older "hide" flag so the two never disagree.
  async function toggleEthnicityVisible(value) {
    setEthnicityVisible(value);
    const { error } = await supabase.from('profiles').update({ ethnicity_visible: value, ethnicity_hidden: !value }).eq('id', userId);
    if (error) {
      setEthnicityVisible(!value);
      presentRecoverableError(Alert, { what: 'complete that', error: error, onRetry: () => toggleEthnicityVisible(value) });
    }
  }

  // Show one dating answer on my Dating profile (D2); saved at once, like the other privacy switches.
  async function toggleDatingBasic(key, show) {
    const before = datingBasicsVisible;
    const next = toggledDisplayKeys(before, key, show, datingToggleKeys(profileBasicsVisible));
    setDatingBasicsVisible(next);
    const { error } = await supabase.from('profiles').update({ dating_basics_visible: next }).eq('id', userId);
    if (error) {
      setDatingBasicsVisible(before);
      presentRecoverableError(Alert, { what: 'complete that', error: error, onRetry: () => toggleDatingBasic(key, show) });
    }
  }

  // Show one private answer (diet) on my general profile (20270463); never to businesses.
  async function toggleProfileBasic(key, show) {
    const before = profileBasicsVisible;
    const next = toggledDisplayKeys(before, key, show, PROFILE_DISPLAY_KEYS);
    setProfileBasicsVisible(next);
    const { error } = await supabase.from('profiles').update({ profile_basics_visible: next }).eq('id', userId);
    if (error) {
      setProfileBasicsVisible(before);
      presentRecoverableError(Alert, { what: 'complete that', error: error, onRetry: () => toggleProfileBasic(key, show) });
    }
  }

  function datingSwitchShown(key) {
    return datingBasicsVisible !== null && datingToggleKeys(profileBasicsVisible).includes(key);
  }

  function toggleGenderIdentity(option) {
    setGenderIdentity((prev) =>
      prev.includes(option) ? prev.filter((g) => g !== option) : [...prev, option]
    );
  }

  function toggleInterestedInGender(option) {
    setInterestedInGenders((prev) =>
      prev.includes(option) ? prev.filter((g) => g !== option) : [...prev, option]
    );
  }

  function setBasicField(key, value) {
    setBasics((prev) => {
      const next = { ...prev };
      if (next[key] === value) {
        delete next[key];
      } else {
        next[key] = value;
      }
      return next;
    });
    animateLayout();
    setExpandedField(null);
  }

  function setBasicTextField(key, value) {
    setBasics((prev) => ({ ...prev, [key]: value }));
  }

  function openAddPrompt() {
    if (prompts.length >= MAX_PROMPTS) {
      return Alert.alert(t('ui.profile.limitReached'), t('ui.profile.youCanAddUpTo', { max: MAX_PROMPTS }));
    }
    setEditingPromptIndex(null);
    setQuestionPickerVisible(true);
  }

  function openEditPrompt(index) {
    setEditingPromptIndex(index);
    setDraftQuestion(prompts[index].question);
    setDraftAnswer(prompts[index].answer);
    setAnswerModalVisible(true);
  }

  function selectQuestion(question) {
    setDraftQuestion(question);
    setDraftAnswer('');
    setQuestionPickerVisible(false);
    setAnswerModalVisible(true);
  }

  async function saveDraftPrompt() {
    if (!draftAnswer.trim()) {
      return Alert.alert(t('ui.profile.answerRequired'), t('ui.profile.writeAShortAnswerTo'));
    }
    const check = await screenUserContent([{ text: draftAnswer, kind: UGC_KINDS.bio }]);
    if (blockedByScreening(Alert, t, check, { notAllowedTitle: t('ui.profile.answerNotAllowed'), notAllowedBody: t('ui.profile.pleaseReviseYourAnswerAnd') })) return;

    setPrompts((prev) => {
      const next = [...prev];
      const entry = { question: draftQuestion, answer: draftAnswer.trim() };
      if (editingPromptIndex !== null) {
        next[editingPromptIndex] = entry;
      } else {
        next.push(entry);
      }
      return next;
    });

    setAnswerModalVisible(false);
    setDraftQuestion('');
    setDraftAnswer('');
    setEditingPromptIndex(null);
  }

  function removePrompt(index) {
    setPrompts((prev) => prev.filter((_, i) => i !== index));
  }

  function formatVoiceIntroTime(seconds) {
    const m = Math.floor(seconds / 60);
    const s = seconds % 60;
    return `${m}:${String(s).padStart(2, '0')}`;
  }

  async function startVoiceIntroRecording() {
    try {
      const recording = await startRecording();
      recordingIntroRef.current = recording;
      setIsRecordingIntro(true);
      setRecordingIntroSeconds(0);

      recordingIntroTimerRef.current = setInterval(() => {
        setRecordingIntroSeconds((prev) => {
          if (prev + 1 >= MAX_VOICE_INTRO_SECONDS) {
            stopVoiceIntroRecording();
            return prev;
          }
          return prev + 1;
        });
      }, 1000);
    } catch (e) {
      presentRecoverableError(Alert, { what: 'complete that', error: e, onRetry: () => startVoiceIntroRecording() });
    }
  }

  async function cancelVoiceIntroRecording() {
    if (recordingIntroTimerRef.current) clearInterval(recordingIntroTimerRef.current);
    setIsRecordingIntro(false);
    if (recordingIntroRef.current) {
      await stopRecording(recordingIntroRef.current).catch(() => {});
      recordingIntroRef.current = null;
    }
  }

  async function stopVoiceIntroRecording() {
    if (recordingIntroTimerRef.current) clearInterval(recordingIntroTimerRef.current);
    setIsRecordingIntro(false);
    if (!recordingIntroRef.current) return;

    try {
      const uri = await stopRecording(recordingIntroRef.current);
      recordingIntroRef.current = null;

      setUploadingIntro(true);
      const previousPath = voiceIntroPath;
      const path = await uploadVoiceIntro(userId, uri);
      const { error } = await supabase.from('profiles').update({ voice_intro_path: path }).eq('id', userId);
      setUploadingIntro(false);

      if (error) {
        presentRecoverableError(Alert, { what: 'complete that', error: error, onRetry: () => stopVoiceIntroRecording() });
        return;
      }
      setVoiceIntroPath(path);
      if (previousPath) deleteVoiceIntro(previousPath).catch(() => {});
    } catch (e) {
      setUploadingIntro(false);
      presentRecoverableError(Alert, { what: 'complete that', error: e, onRetry: () => stopVoiceIntroRecording() });
    }
  }

  function removeVoiceIntro() {
    Alert.alert(t('ui.profile.removeVoiceIntro'), '', [
      { text: t('ui.profile.cancel'), style: 'cancel' },
      {
        text: t('ui.profile.remove'),
        style: 'destructive',
        onPress: async () => {
          const pathToDelete = voiceIntroPath;
          setVoiceIntroPath(null);
          const { error } = await supabase.from('profiles').update({ voice_intro_path: null }).eq('id', userId);
          if (error) {
            presentRecoverableError(Alert, { what: 'complete that', error: error, onRetry: () => removeVoiceIntro() });
            setVoiceIntroPath(pathToDelete);
            return;
          }
          deleteVoiceIntro(pathToDelete).catch(() => {});
        },
      },
    ]);
  }

  // Photo changes save at once; re-read only the photos so nothing typed into the form (and not yet saved) is reset.
  async function reloadPhotos() {
    if (!userId) return;
    const { data } = await readMyProfile('photo_url, photo_verified');
    setPhotoVerified(!!data?.photo_verified);
    await Promise.all([
      data?.photo_url ? getSignedPhotoUrl(data.photo_url).then(setPhotoUrl) : Promise.resolve(setPhotoUrl(null)),
      getExtraPhotos(userId).then(setExtraPhotos),
    ]);
  }

  async function save() {
    // 20270373: every changed public text is screened before the save (the database refuses unscreened text and checks only
    // what changes); 'hold' = saved, the published text stays until a person approves the new one.
    const base = baselineRef.current ? JSON.parse(baselineRef.current) : {};
    let held = false;
    const screenChanged = async (value, baseValue, kind, notAllowedTitle, notAllowedBody, onRefuse) => {
      const now = normalizeUgcText(value);
      if (!now || now === normalizeUgcText(baseValue ?? '')) return true;
      const result = await screenUserContent([{ text: value, kind }]);
      if (blockedByScreening(Alert, t, result, { notAllowedTitle, notAllowedBody, onRefuse })) return false;
      if (result.outcome === 'hold') held = true;
      return true;
    };
    if (!(await screenChanged(displayName, base.displayName, UGC_KINDS.displayName, t('ui.profile.displayNameNotAllowed'), t('ui.profile.pleaseReviseYourDisplayName'), (msg) => form.show('name', msg)))) return;
    if (!(await screenChanged(bio, base.bio, UGC_KINDS.bio, t('ui.profile.bioNotAllowed'), t('ui.profile.pleaseReviseYourBioAnd'), (msg) => form.show('bio', msg)))) return;
    for (const [label, value, baseValue] of [[t('ui.profile.fieldPronouns'), pronouns, base.pronouns], [t('ui.profile.fieldGender'), gender, base.gender], [t('ui.profile.fieldOrientation'), sexualOrientation, base.sexualOrientation]]) {
      if (!(await screenChanged(value, baseValue, UGC_KINDS.profileDetail, t('ui.profile.notAllowed', { label: label }), t('ui.profile.pleaseReviseThisFieldAnd')))) return;
    }

    const textBasicsFields = BASICS_FIELDS.filter((f) => f.type === 'text');
    for (const field of textBasicsFields) {
      const value = basics[field.key];
      if (typeof value === 'string' && value.trim()) {
        if (!(await screenChanged(value, base.basics?.[field.key], UGC_KINDS.profileDetail, t('ui.profile.notAllowed', { label: basicsLabel(field, language) }), t('ui.profile.pleaseReviseThisFieldAnd')))) return;
      }
    }
    // Prompt answers were screened when written; a new one is screened again here so the save is within its window.
    const baseAnswers = new Set((base.prompts || []).map((p) => normalizeUgcText(p?.answer)));
    for (const prompt of prompts) {
      if (baseAnswers.has(normalizeUgcText(prompt?.answer))) continue;
      if (!(await screenChanged(prompt?.answer, '', UGC_KINDS.bio, t('ui.profile.answerNotAllowed'), t('ui.profile.pleaseReviseYourAnswerAnd')))) return;
    }

    // Phase F -- height is optional, but a genuinely half-filled pair
    // (a real feet value with no inches, or vice versa) or a value
    // outside the real 4'0"-7'0" bound is worth blocking on and telling
    // the user about, not silently coercing to null and discarding what
    // they typed -- matches the hard-validation posture the age-range
    // fields on DatingPreferencesScreen already use for the identical
    // "partial/invalid range input" shape.
    let heightInchesToSave = null;
    if (!isBlankHeightPair(heightFeet, heightInchesVal)) {
      heightInchesToSave = feetInchesToTotalInches(heightFeet, heightInchesVal);
      if (heightInchesToSave === null) {
        return Alert.alert(t('ui.profile.invalidHeight'), t('ui.profile.enterARealHeightBetween'));
      }
    }

    const { error } = await supabase
      .from('profiles')
      .update({
        display_name: displayName,
        bio,
        interests,
        social_comfort_level: serializeComfortLevels(socialComfortLevels),
        cuisine_preferences: cuisinePreferences,
        venue_preferences: venuePreferences,
        pronouns: pronouns.trim() || null,
        gender: gender.trim() || null,
        sexual_orientation: sexualOrientation.trim() || null,
        gender_identity: genderIdentity,
        interested_in_genders: interestedInGenders,
        ethnicity: myEthnicity,
        height_inches: heightInchesToSave,
        basics,
        prompts,
        connection_goal: connectionGoal || null,
      })
      .eq('id', userId);
    if (error) {
      if (handledScreeningRefusal(Alert, t, error, { notAllowedTitle: t('ui.profile.bioNotAllowed'), notAllowedBody: t('ui.profile.pleaseReviseYourBioAnd') })) return;
      return presentRecoverableError(Alert, { what: 'complete that', error: error, onRetry: () => save() });
    }
    if (held) showSuccessToast(t('ui.shared.contentHeldTitle'), t('ui.shared.contentHeld'));
    else showSuccessToast(t('ui.profile.saved'));
    baselineRef.current = currentSnapshot;
    if (editing && navigation.canGoBack?.()) {
      allowLeaveRef.current = true;
      navigation.goBack();
    }
  }

  async function changePhoto() {
    try {
      const asset = await pickProfilePhoto();
      if (!asset) return;
      setUploading(true);
      await uploadProfilePhoto(userId, asset);
      setUploading(false);
      showSuccessToast(t('ui.profile.photoUpdated'), t('ui.profile.yourNewPhotoIsBeing'));
      reloadPhotos();
    } catch (e) {
      setUploading(false);
      presentRecoverableError(Alert, { what: 'complete that', error: e, onRetry: () => changePhoto() });
    }
  }

  async function addExtraPhoto() {
    if (extraPhotos.length >= MAX_EXTRA_PHOTOS) {
      return Alert.alert(t('ui.profile.limitReached'), t('ui.profile.youCanAddUpTo2', { max: MAX_EXTRA_PHOTOS }));
    }
    try {
      const asset = await pickExtraPhoto();
      if (!asset) return;
      setUploadingExtra(true);
      await uploadExtraPhoto(userId, asset, extraPhotos.length);
      setUploadingExtra(false);
      reloadPhotos();
    } catch (e) {
      setUploadingExtra(false);
      presentRecoverableError(Alert, { what: 'complete that', error: e, onRetry: () => addExtraPhoto() });
    }
  }

  function confirmDeleteExtraPhoto(photo) {
    Alert.alert(t('ui.profile.photoOptions'), '', [
      { text: t('ui.profile.cancel'), style: 'cancel' },
      {
        text: t('ui.profile.setAsMainPhoto'),
        onPress: async () => {
          try {
            await setAsMainPhoto(userId, photo.id);
            reloadPhotos();
          } catch (e) {
            presentRecoverableError(Alert, { what: 'complete that', error: e, onRetry: () => confirmDeleteExtraPhoto(photo) });
          }
        },
      },
      {
        text: t('ui.profile.remove'),
        style: 'destructive',
        onPress: async () => {
          try {
            await deleteExtraPhoto(photo.id, photo.photo_url);
            reloadPhotos();
          } catch (e) {
            presentRecoverableError(Alert, { what: 'complete that', error: e, onRetry: () => confirmDeleteExtraPhoto(photo) });
          }
        },
      },
    ]);
  }

  const usedQuestions = prompts.map((p) => p.question);
  const currentSnapshot = profileFormSnapshot({
    displayName, bio, interests, socialComfortLevels, cuisinePreferences, venuePreferences, pronouns, gender, sexualOrientation,
    genderIdentity, interestedInGenders, myEthnicity, heightFeet, heightInchesVal, basics, prompts, connectionGoal,
  });
  dirtyRef.current = editing && isProfileFormDirty(baselineRef.current, currentSnapshot);
  // Item 35 follow-up (owner, 2026-10-08): leaving Edit Profile with unsaved changes asks first, wherever it was opened from
  // (Profile, Settings, the interests link, Dating Preferences): header back, back swipe and Android back. Through the one
  // leave guard (useLeaveGuard: iOS cancels the native pop, so Back is never dead; Tier 1 fix 2026-11-22).
  useLeaveGuard({
    active: dirtyRef.current,
    allowLeaveRef,
    confirm: ({ onKeepEditing, onDiscard }) => Alert.alert(t('ui.profile.discardTitle'), t('ui.profile.discardBody'), [
      { text: t('ui.profile.keepEditing'), style: 'cancel', onPress: onKeepEditing },
      { text: t('ui.profile.discardChanges'), style: 'destructive', onPress: onDiscard },
    ]),
  });
  const completeness = getProfileCompleteness({ photoUrl, bio, prompts, interests, connectionGoal, extraPhotos });

  return (
    <SafeAreaView style={styles.container}>
      <KeyboardSafeView>
      <ScrollView ref={scrollRef} contentContainerStyle={{ padding: spacing.lg }} onScroll={(e) => { scrollYRef.current = e.nativeEvent.contentOffset.y; }} scrollEventThrottle={64}>
        {!editing && (
          <>
        <View style={styles.header}>
          <Text style={styles.headerTitle} accessibilityRole="header">{t('profile.title')}</Text>
          <TouchableOpacity
            onPress={() => navigation.navigate('Settings')}
            style={styles.settingsGear}
            accessibilityLabel={t('ui.profile.settingsA11y')}
            accessibilityRole="button"
          >
            <Ionicons name={FUNCTIONAL_ICONS.settings} size={FUNCTIONAL_ICON_SIZE + 3} color={colors.textPrimary} />
          </TouchableOpacity>
        </View>
        <Text style={styles.subtitle}>{t('ui.profile.yourStoryYourStatsYour')}</Text>

        {/* Aug 23 2026 IA pass (CLAUDE.md): a real "who am I" snapshot,
            first thing on the screen — direct feedback was that this
            screen dropped straight into numbers (stat tiles) with no
            visual sense of "this is me" until scrolling all the way down
            to the photo/bio editing fields. Read-only preview of the
            same already-loaded state the edit fields below use (no new
            query) — tapping "Edit Profile" opens the Edit Profile screen
            (item 35: editing is a different task, its own screen). */}
        <View style={styles.snapshotCard}>
          {photoUrl ? (
            <Image source={{ uri: photoUrl }} style={styles.snapshotPhoto} />
          ) : (
            <View style={[styles.snapshotPhoto, styles.snapshotPhotoPlaceholder]} />
          )}
          <View style={styles.snapshotInfo}>
            <Text style={styles.snapshotName} numberOfLines={1}>{displayName || t('ui.profile.yourName')}</Text>
            <Text style={styles.snapshotBio} numberOfLines={2}>
              {bio ? bio : t('ui.profile.addABioSoPeople')}
            </Text>
            <TouchableOpacity
              onPress={() => navigation.navigate('EditProfile')}
              accessibilityLabel={t('ui.profile.editYourProfileA11y')}
              accessibilityRole="button"
            >
              <Text style={styles.snapshotEditLink}>{t('ui.profile.editProfile')}</Text>
            </TouchableOpacity>
          </View>
        </View>

        {completeness.percent < 100 && (
          <View
            style={styles.completenessCard}
            accessibilityLabel={t('ui.profile.yourProfileIsCompleteMissingA11y', { percent: completeness.percent, join: completeness.missing.map((m) => t(`ui.profile.completeness.${m.key}`)).join(', ') })}
          >
            <Text style={styles.completenessTitle}>{t('ui.profile.yourProfileIsComplete', { percent: completeness.percent })}</Text>
            <View style={styles.completenessBarTrack}>
              <View style={[styles.completenessBarFill, { width: `${completeness.percent}%` }]} />
            </View>
            <View style={styles.completenessMissingList}>
              {completeness.missing.map((item) => (
                <View key={item.key} style={styles.completenessMissingRow}>
                  <Text style={styles.completenessMissingBullet}>○</Text>
                  <Text style={styles.completenessMissingText}>{t(`ui.profile.completeness.${item.key}`)}</Text>
                </View>
              ))}
            </View>
            <TouchableOpacity
              style={styles.completenessCta}
              onPress={() => navigation.navigate('EditProfile')}
              accessibilityLabel={t('ui.profile.completeYourProfileA11y')}
              accessibilityRole="button"
            >
              <Text style={styles.completenessCtaText}>{t('ui.profile.completeProfile')}</Text>
            </TouchableOpacity>
          </View>
        )}

        {/* Item 35 (owner, 2026-10-08): interests are always a section of the summary; editing them is the Edit Profile
            screen's job, opened scrolled to the interest picker. No interests = the same link reads "Add your interests". */}
        <Text style={styles.sectionLabel} accessibilityRole="header">{t('ui.profile.myInterests')}</Text>
        {interests.length > 0 && (
          <View style={styles.chipsWrap}>
            {interests.map((interest) => (
              <View key={interest} style={styles.interestSummaryChip}>
                <Text style={styles.interestSummaryChipText}>{names.tag(interest)}</Text>
              </View>
            ))}
          </View>
        )}
        <TouchableOpacity
          onPress={() => navigation.navigate('EditProfile', { scrollToInterestsSection: Date.now() })}
          accessibilityLabel={interests.length > 0 ? t('ui.profile.editInterests') : t('ui.profile.addInterests')}
          accessibilityRole="button"
        >
          <Text style={styles.snapshotEditLink}>{interests.length > 0 ? t('ui.profile.editInterests') : t('ui.profile.addInterests')}</Text>
        </TouchableOpacity>

        <Text style={styles.sectionLabel} accessibilityRole="header">{t('ui.profile.yourConnections')}</Text>
        <View style={styles.quickStatsRow}>
          <TouchableOpacity style={[styles.quickStat, showCommunities && { borderColor: colors.primaryBorder }]} onPress={() => { if (!showCommunities && progressOpenRef.current) setProgressExpanded(false); setShowCommunities((v) => !v); }} accessibilityLabel={countLabel(quickStats.communities, 'community', 'communities')} accessibilityRole="button" accessibilityState={{ expanded: showCommunities }}>
            <Text style={styles.quickStatNumber}>{quickStats.communities}</Text>
            <Text style={styles.quickStatLabel}>{t('ui.profile.communities')}</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.quickStat} onPress={() => navigation.navigate('Friends')} accessibilityLabel={countLabel(quickStats.friends, 'friend')} accessibilityRole="button">
            <Text style={styles.quickStatNumber}>{quickStats.friends}</Text>
            <Text style={styles.quickStatLabel}>{t('ui.profile.friends')}</Text>
          </TouchableOpacity>
        </View>

        {showCommunities && <MyCommunitiesSection navigation={navigation} />}

        {/* Aug 23 2026 IA pass (CLAUDE.md): "Your Plans" pulled out as its
            own leading section — "what am I actually doing" is a more
            important question than "who am I connected to," per direct
            product feedback, so it now comes first, right after the
            profile header, instead of buried inside the activity group
            below it. Same two real quick-stat tiles, same destination
            (the existing Plans screen) -- only the grouping moved. */}
        <Text style={styles.sectionLabel} accessibilityRole="header">{t('ui.profile.yourPlans')}</Text>
        {/* Item 77 follow-up (CLAUDE.md), direct user request ("i want
            that polish so it feels more integrated"): Occasions moved from
            its own separate bordered row below this card into a third row
            INSIDE the same card as the Upcoming/Past tiles, divided by a
            plain hairline rather than a second border -- one visual
            object (a single outer border/corner-radius/shadow), not two
            cards stacked with a gap. Still the exact same destination,
            still no new section/screen/tab -- purely a container change.
            "Your Connections" below keeps the original plain quickStatsRow
            (untouched) since it has no third row to integrate. */}
        <View style={styles.plansCard}>
          <View style={styles.plansStatsRow}>
            <TouchableOpacity style={styles.quickStat} onPress={() => navigation.navigate('Plans', { initialTab: 'upcoming' })} accessibilityLabel={t('ui.profile.upcomingPlansA11y', { upcomingPlans: quickStats.upcomingPlans })} accessibilityRole="button">
              <Text style={styles.quickStatNumber}>{quickStats.upcomingPlans}</Text>
              <Text style={styles.quickStatLabel}>{t('ui.profile.upcoming')}</Text>
            </TouchableOpacity>
            {/* Item 38: Interested is a state on the gathering, not a destination; its collection is Plans > Upcoming
                (rows labelled Interested). Shown only when there is at least one, so a failed or zero count adds nothing. */}
            {quickStats.interested > 0 && (
              <TouchableOpacity style={styles.quickStat} onPress={() => navigation.navigate('Plans', { initialTab: 'upcoming' })} accessibilityLabel={t('ui.profile.interestedA11y', { interested: quickStats.interested })} accessibilityRole="button">
                <Text style={styles.quickStatNumber}>{quickStats.interested}</Text>
                <Text style={styles.quickStatLabel}>{t('ui.profile.interested')}</Text>
              </TouchableOpacity>
            )}
            <TouchableOpacity style={styles.quickStat} onPress={() => navigation.navigate('Plans', { initialTab: 'past' })} accessibilityLabel={t('ui.profile.pastExperiencesA11y', { pastGatherings: quickStats.pastGatherings })} accessibilityRole="button">
              <Text style={styles.quickStatNumber}>{quickStats.pastGatherings}</Text>
              <Text style={styles.quickStatLabel}>{t('ui.profile.past')}</Text>
            </TouchableOpacity>
          </View>
          <View style={styles.plansCardDivider} />
          <TouchableOpacity
            style={styles.plansOccasionRow}
            onPress={() => navigation.navigate('Occasions')}
            activeOpacity={0.85}
            accessibilityLabel={t('ui.profile.viewYourSavedOccasionsA11y')}
            accessibilityRole="button"
          >
            <View style={styles.timelineLinkTextCol}>
              <Text style={styles.timelineLinkText}>{t('ui.profile.occasions')}</Text>
              <Text style={styles.timelineLinkSubtitle}>{t('ui.profile.anniversariesGraduationsAndOtherReal')}</Text>
            </View>
            <Text style={styles.timelineLinkChevron}>›</Text>
          </TouchableOpacity>
        </View>

        {/* Renamed from "Your Activity" -- that label now belongs to the
            leading Plans section above; this group is the "how am I
            doing / what have I earned" set of links, not the plans
            themselves. */}
        <Text style={styles.sectionLabel} accessibilityRole="header">{t('ui.profile.yourStory')}</Text>
        {/* One-line subtitle per row. "Your Rewards" was folded into Discover -> Perks as a tier line (rule 14,
            2026-10-04); the perk tier is context for Perks, not a destination of its own. */}
        {/* Rule 14 (2026-10-04): the read-only Timeline screen is removed (past gatherings live in Plans -> Past, progress
            in Your Progress below). Its one fact worth keeping is this quiet, non-interactive line, from profiles.created_at. */}
        {joinedLabel && <Text style={styles.joinedLine}>{t('ui.profile.joinedNearbyOn', { date: joinedLabel })}</Text>}
        {/* Your Progress (owner 2026-10-24): expands in place instead of opening the retired Momentum / "Your Activity" screen.
            Collapsed = the vibe/usually-active row + earned badges; expanded = the same row + every detail that screen had, whose
            full achievements grid (earned and not yet) replaces the earned-only one (replaces, never stacks: item 31). */}
        <View onLayout={(e) => { progressYRef.current = e.nativeEvent.layout.y; }}>
          <TouchableOpacity
            style={styles.timelineLink}
            onPress={() => setProgressExpanded(!progressOpen)}
            activeOpacity={0.85}
            accessibilityLabel={t('ui.profile.viewYourProgressA11y')}
            accessibilityRole="button"
            accessibilityState={{ expanded: progressOpen }}
          >
            <View style={styles.timelineLinkTextCol}>
              <Text style={styles.timelineLinkText}>{t('ui.profile.yourProgress')}</Text>
              <Text style={styles.timelineLinkSubtitle}>{t('ui.profile.yourWeeklyStreakAndSocial')}</Text>
            </View>
            <Text style={styles.timelineLinkChevron}>{progressOpen ? '⌃' : '⌄'}</Text>
          </TouchableOpacity>
        </View>
        {(earnedStats.favoriteVibe || earnedStats.usuallyActive) && (
          <View style={styles.earnedStatsRow}>
            {earnedStats.favoriteVibe && (
              <View style={styles.earnedStat}>
                <Text style={styles.earnedStatLabel}>{t('ui.profile.favoriteVibe')}</Text>
                <Text style={styles.earnedStatValue}>{categoryName(earnedStats.favoriteVibe, language)}</Text>
              </View>
            )}
            {earnedStats.usuallyActive && (
              <View style={styles.earnedStat}>
                <Text style={styles.earnedStatLabel}>{t('ui.profile.usuallyActive')}</Text>
                <Text style={styles.earnedStatValue}>{earnedStats.usuallyActiveDay != null ? t(`ui.momentum.activeDay.${earnedStats.usuallyActiveDay}`) : `${earnedStats.usuallyActive}s`}</Text>
              </View>
            )}
          </View>
        )}
        {!progressOpen && achievements.some((a) => a.earned) && (
          <>
            <Text style={styles.sectionLabel} accessibilityRole="header">{t('ui.profile.achievements')}</Text>
            <View style={styles.achievementsGrid}>
              {achievements.filter((a) => a.earned).map((a) => (
                <View key={a.label} style={styles.achievementBadge} accessibilityLabel={`${t(`ui.momentum.achievement.${a.key}.label`)}: ${t(`ui.momentum.achievement.${a.key}.description`)}`}>
                  <Text style={styles.achievementIcon}>{a.icon}</Text>
                  <Text style={styles.achievementLabel}>{t(`ui.momentum.achievement.${a.key}.label`)}</Text>
                </View>
              ))}
            </View>
          </>
        )}

        {progressOpen && (
          progress.loading ? (
            <View style={{ paddingVertical: spacing.lg }}>
              <NLoader fullScreen={false} />
              <Text style={{ marginTop: spacing.sm, color: colors.textSecondary, fontSize: 13, textAlign: 'center' }}>{t('ui.momentum.loadingYourProgress')}</Text>
            </View>
          ) : progress.error ? (
            <LoadErrorState message={t('ui.momentum.couldntLoadYourProgress')} onRetry={loadProgress} />
          ) : !progress.momentum && !progress.insights ? (
            <Text style={{ color: colors.textTertiary, fontSize: 13, textAlign: 'center', lineHeight: 19 }}>{t('ui.momentum.signInToSeeYourProgress')}</Text>
          ) : (
            <YourProgressDetails
              momentum={progress.momentum}
              insights={progress.insights}
              navigation={navigation}
              onCtaPress={() => posthog?.capture('momentum_cta_tapped', { source: 'profile' })}
            />
          )
        )}

        <Text style={styles.sectionLabel} accessibilityRole="header">{t('ui.profile.business')}</Text>
        {managesBusiness ? (
          <TouchableOpacity
            style={styles.businessModeButton}
            onPress={() => navigation.navigate('BusinessDashboard')}
            activeOpacity={0.85}
            accessibilityLabel={t('ui.profile.businessA11y')}
            accessibilityRole="button"
          >
            <Text style={styles.businessModeButtonText}>{t('ui.profile.business2')}</Text>
          </TouchableOpacity>
        ) : (
          <TouchableOpacity
            style={styles.businessModeButton}
            onPress={() => navigation.navigate('BusinessPartnerApply')}
            activeOpacity={0.85}
            accessibilityLabel={t('ui.profile.listYourBusinessOnNearbyA11y')}
            accessibilityRole="button"
          >
            <Text style={styles.businessModeButtonText}>{t('ui.profile.listYourBusiness')}</Text>
          </TouchableOpacity>
        )}

        {/* Item 35: Settings is the last section of the summary (the gear in the header stays as the usual shortcut). */}
        <Text style={styles.sectionLabel} accessibilityRole="header">{t('ui.nav.title.settings')}</Text>
        <TouchableOpacity
          style={styles.timelineLink}
          onPress={() => navigation.navigate('Settings', { scrollToPreferences: true })}
          activeOpacity={0.85}
          accessibilityLabel={t('ui.profile.preferencesControlWhoAndWhatA11y')}
          accessibilityRole="button"
        >
          <View style={styles.timelineLinkTextCol}>
            <Text style={styles.timelineLinkText}>{t('ui.profile.preferences')}</Text>
            <Text style={styles.timelineLinkSubtitle}>{t('ui.profile.controlWhoAndWhatNearby')}</Text>
          </View>
          <Text style={styles.timelineLinkChevron}>›</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.timelineLink}
          onPress={() => navigation.navigate('Settings')}
          activeOpacity={0.85}
          accessibilityLabel={t('ui.profile.settingsA11y')}
          accessibilityRole="button"
        >
          <View style={styles.timelineLinkTextCol}>
            <Text style={styles.timelineLinkText}>{t('ui.nav.title.settings')}</Text>
          </View>
          <Text style={styles.timelineLinkChevron}>›</Text>
        </TouchableOpacity>

          </>
        )}
        {editing && (
          <>
        {/* Item 35 (owner, 2026-10-08): the identity-editing form is its own screen (EditProfile), not the bottom of the
            Profile tab. onLayout keeps the top of the form measurable for the "gender identity" scroll target. */}
        <View
          style={styles.editSectionDivider}
          onLayout={(e) => { editSectionYRef.current = e.nativeEvent.layout.y; }}
        >
          <Text style={styles.editSectionSubtitle}>{t('ui.profile.yourPhotosBioAndWhat')}</Text>
        </View>
        <TouchableOpacity
          style={styles.photoWrap}
          onPress={changePhoto}
          disabled={uploading}
          activeOpacity={0.85}
          accessibilityLabel={photoUrl ? t('ui.profile.changeYourMainProfilePhotoA11y') : t('ui.profile.addAMainProfilePhotoA11y')}
          accessibilityRole="button"
        >
          {photoUrl ? (
            <Image source={{ uri: photoUrl }} style={styles.photoPreview} />
          ) : (
            <Text style={styles.photoPickerText}>{uploading ? t('ui.profile.uploading') : t('ui.profile.tapToAddAPhoto')}</Text>
          )}
          <View style={styles.photoEditBadge}>
            <Text style={styles.photoEditBadgeText}>✎</Text>
          </View>
        </TouchableOpacity>
        <View style={styles.verifiedRow}>
          <View style={[styles.verifiedDot, photoVerified && styles.verifiedDotActive]} />
          <Text style={styles.verifiedText}>
            {photoVerified ? t('ui.profile.mainPhotoVerified') : t('ui.profile.mainPhotoPendingReview')}
          </Text>
        </View>

        <Text style={styles.sectionLabel} accessibilityRole="header">{t('profile.morePhotos')}</Text>
        <View style={styles.galleryGrid}>
          {extraPhotos.map((photo, index) => (
            <TouchableOpacity accessibilityRole="button"
              key={photo.id}
              style={styles.galleryItem}
              onLongPress={() => confirmDeleteExtraPhoto(photo)}
              activeOpacity={0.85}
              accessibilityLabel={t('ui.profile.additionalPhotoA11y', { number: index + 1, pending: !photo.photo_verified ? t('ui.profile.pendingReviewA11y') : '' })}
              accessibilityHint={t('ui.profile.doubleTapAndHoldForA11y')}
            >
              {photo.signedUrl && <Image source={{ uri: photo.signedUrl }} style={styles.galleryImage} />}
              {!photo.photo_verified && (
                <View style={styles.pendingOverlay}>
                  <Text style={styles.pendingOverlayText}>{t('ui.profile.pending')}</Text>
                </View>
              )}
            </TouchableOpacity>
          ))}
          {extraPhotos.length < MAX_EXTRA_PHOTOS && (
            <TouchableOpacity
              style={styles.addPhotoButton}
              onPress={addExtraPhoto}
              disabled={uploadingExtra}
              activeOpacity={0.85}
              accessibilityLabel={t('ui.profile.addAnotherPhotoA11y')}
              accessibilityRole="button"
            >
              <Text style={styles.addPhotoText}>{uploadingExtra ? '...' : '+'}</Text>
            </TouchableOpacity>
          )}
        </View>
        <Text style={styles.helperText}>{t('ui.profile.tapAndHoldAPhoto', { max: MAX_EXTRA_PHOTOS })}</Text>

        <View style={styles.formCard}>
          <View ref={form.anchor('name')} />
          <Text style={styles.label}>{t('profile.displayName')}</Text>
          <TextInput ref={form.input('name')} style={styles.input} value={displayName} onChangeText={(v) => { setDisplayName(v); form.clear('name'); }} placeholderTextColor={colors.textTertiary} accessibilityLabel={t('ui.profile.displayNameA11y')} />
          <FieldError message={form.errorFor('name')} />

          <View ref={form.anchor('bio')} />
          <Text style={styles.label}>{t('profile.bio')}</Text>
          <TextInput
            ref={form.input('bio')}
            style={[styles.input, { height: 100, textAlignVertical: 'top' }]}
            value={bio}
            onChangeText={(v) => { setBio(v); form.clear('bio'); }}
            multiline
            placeholderTextColor={colors.textTertiary}
            accessibilityLabel={t('ui.profile.bioA11y')}
          />
          <FieldError message={form.errorFor('bio')} />
        </View>

        <Text style={styles.sectionLabel} accessibilityRole="header">{t('profile.prompts')}</Text>
        <View style={styles.formCard}>
          {prompts.map((prompt, index) => (
            <TouchableOpacity
              key={index}
              style={styles.promptCard}
              onPress={() => openEditPrompt(index)}
              activeOpacity={0.85}
              accessibilityLabel={t('ui.profile.promptAnswerDoubleTapToA11y', { question: prompt.question, answer: prompt.answer })}
              accessibilityRole="button"
            >
              <View style={{ flex: 1 }}>
                <Text style={styles.promptQuestion}>{prompt.question}</Text>
                <Text style={styles.promptAnswer}>{prompt.answer}</Text>
              </View>
              <TouchableOpacity
                onPress={() => removePrompt(index)}
                style={styles.promptRemove}
                accessibilityLabel={t('ui.profile.removeThisPromptA11y')}
                accessibilityRole="button"
              >
                <Text style={styles.promptRemoveText}>✕</Text>
              </TouchableOpacity>
            </TouchableOpacity>
          ))}
          {prompts.length < MAX_PROMPTS && (
            <TouchableOpacity
              style={styles.addPromptButton}
              onPress={openAddPrompt}
              activeOpacity={0.85}
              accessibilityLabel={t('ui.profile.addAPromptA11y')}
              accessibilityRole="button"
            >
              <Text style={styles.addPromptText}>{t('profile.addPrompt')}</Text>
            </TouchableOpacity>
          )}
          <Text style={styles.helperText}>{t('ui.profile.addUpToPromptsTo', { max: MAX_PROMPTS })}</Text>
        </View>

        <Text style={styles.sectionLabel} accessibilityRole="header">{t('ui.profile.voiceIntro')}</Text>
        <View style={styles.formCard}>
          {voiceIntroPath ? (
            <View style={styles.voiceIntroRow}>
              <VoicePlayButton
                getUrl={() => getSignedVoiceIntroUrl(voiceIntroPath)}
                label={t('ui.profile.yourVoiceIntro')}
                style={styles.voicePlayButton}
              />
              <Text style={styles.voiceIntroLabel}>{t('ui.profile.yourVoiceIntro')}</Text>
              <TouchableOpacity
                onPress={removeVoiceIntro}
                style={styles.promptRemove}
                accessibilityLabel={t('ui.profile.removeVoiceIntroA11y')}
                accessibilityRole="button"
              >
                <Text style={styles.promptRemoveText}>✕</Text>
              </TouchableOpacity>
            </View>
          ) : isRecordingIntro ? (
            <View style={styles.voiceIntroRow}>
              <Text style={styles.recordingIntroTime}>{formatVoiceIntroTime(recordingIntroSeconds)}</Text>
              <TouchableOpacity
                onPress={stopVoiceIntroRecording}
                style={styles.addPromptButton}
                accessibilityLabel={t('ui.profile.stopRecordingA11y')}
                accessibilityRole="button"
              >
                <Text style={styles.addPromptText}>{t('ui.profile.stop')}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={cancelVoiceIntroRecording}
                accessibilityLabel={t('ui.profile.cancelRecordingA11y')}
                accessibilityRole="button"
              >
                <Text style={styles.modalCancelText}>{t('ui.profile.cancel')}</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <TouchableOpacity
              style={styles.addPromptButton}
              onPress={startVoiceIntroRecording}
              disabled={uploadingIntro}
              activeOpacity={0.85}
              accessibilityLabel={t('ui.profile.recordAVoiceIntroA11y')}
              accessibilityRole="button"
            >
              <Text style={styles.addPromptText}>{uploadingIntro ? t('ui.profile.uploading') : t('ui.profile.recordAVoiceIntro')}</Text>
            </TouchableOpacity>
          )}
          <Text style={styles.helperText}>{t('ui.profile.upToSecondsAQuick', { seconds: MAX_VOICE_INTRO_SECONDS })}</Text>
        </View>

        <Text style={styles.sectionLabel} accessibilityRole="header">{t('ui.profile.whatAreYouHopingTo')}</Text>
        <View style={styles.chipsWrap}>
          {['Meet friends', 'Date', 'Network', 'Explore my city', 'Find community', 'Get out more'].map((goal) => {
            const selected = connectionGoal === goal;
            return (
              <TouchableOpacity
                key={goal}
                style={[styles.chip, selected && styles.chipSelected]}
                onPress={() => setConnectionGoal(selected ? '' : goal)}
                activeOpacity={0.85}
                accessibilityLabel={t(`ui.profile.goal.${GOAL_KEYS[goal]}`)}
                accessibilityRole="button"
                accessibilityState={{ selected }}
              >
                <Text style={[styles.chipText, selected && styles.chipTextSelected]}>{t(`ui.profile.goal.${GOAL_KEYS[goal]}`)}</Text>
              </TouchableOpacity>
            );
          })}
        </View>
        <Text style={styles.helperText}>{t('ui.profile.thisHelpsUsTailorWhat')}</Text>

        <Text style={styles.sectionLabel} accessibilityRole="header">{t('profile.aboutYou')}</Text>
        <View style={styles.formCard}>
          <Text style={styles.label}>{t('ui.profile.iIdentifyAs')}</Text>
          <View style={styles.chipsWrap}>
            {GENDER_IDENTITY_OPTIONS.map((option) => {
              const selected = genderIdentity.includes(option);
              return (
                <TouchableOpacity
                  key={option}
                  style={[styles.chip, selected && styles.chipSelected]}
                  onPress={() => toggleGenderIdentity(option)}
                  activeOpacity={0.85}
                  accessibilityLabel={basicsOption('gender', option, language)}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                >
                  <Text style={[styles.chipText, selected && styles.chipTextSelected]}>{basicsOption('gender', option, language)}</Text>
                </TouchableOpacity>
              );
            })}
          </View>
          <Text style={styles.helperText}>{t('ui.profile.selectAllThatApplyThis')}</Text>

          <Text style={[styles.label, { marginTop: spacing.lg }]}>{t('ui.profile.imInterestedInDating')}</Text>
          <View style={styles.chipsWrap}>
            {GENDER_IDENTITY_OPTIONS.map((option) => {
              const selected = interestedInGenders.includes(option);
              return (
                <TouchableOpacity
                  key={option}
                  style={[styles.chip, selected && styles.chipSelected]}
                  onPress={() => toggleInterestedInGender(option)}
                  activeOpacity={0.85}
                  accessibilityLabel={basicsOption('gender', option, language)}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                >
                  <Text style={[styles.chipText, selected && styles.chipTextSelected]}>{basicsOption('gender', option, language)}</Text>
                </TouchableOpacity>
              );
            })}
          </View>
          <Text style={styles.helperText}>{t('ui.profile.selectAllThatApplyMatching')}</Text>
          {datingSwitchShown('interested_in_genders') && interestedInGenders.length > 0 && (
            <ToggleRow style={[styles.settingRow, { marginTop: spacing.sm }]} value={datingBasicsVisible.includes('interested_in_genders')} onValueChange={(v) => toggleDatingBasic('interested_in_genders', v)} trackColor={{ true: colors.primaryBorder, false: colors.border }} accessibilityLabel={`${t('ui.profile.showOnDatingProfile')}: ${t('ui.profile.imInterestedInDating')}`}>
              <View style={{ flex: 1 }}>
                <Text style={styles.label}>{t('ui.profile.showOnDatingProfile')}</Text>
                <Text style={styles.helperText}>{t('ui.profile.datingPreferencePrivateHint')}</Text>
              </View>
            </ToggleRow>
          )}

          <ToggleRow style={[styles.settingRow, { marginTop: spacing.md }]} value={genderHidden} onValueChange={(v) => toggleHiddenPref('gender_hidden', v, setGenderHidden)} trackColor={{ true: colors.primaryBorder, false: colors.border }} accessibilityLabel={t('ui.profile.hideMyGenderA11y')}>
            <View style={{ flex: 1 }}>
              <Text style={styles.label}>{t('ui.profile.hideMyGender')}</Text>
              <Text style={styles.helperText}>{t('ui.profile.yourGenderWontBeShown')}</Text>
            </View>
          </ToggleRow>

          <Text style={[styles.label, { marginTop: spacing.lg }]}>{t('ui.profile.myEthnicity')}</Text>
          <View style={styles.chipsWrap}>
            {ETHNICITY_OPTIONS.map((option) => (
              <TouchableOpacity
                key={option}
                style={[styles.chip, myEthnicity === option && styles.chipSelected]}
                onPress={() => setMyEthnicity(myEthnicity === option ? null : option)}
                activeOpacity={0.85}
                accessibilityLabel={basicsOption('ethnicity', option, language)}
                accessibilityRole="button"
                accessibilityState={{ selected: myEthnicity === option }}
              >
                <Text style={[styles.chipText, myEthnicity === option && styles.chipTextSelected]}>{basicsOption('ethnicity', option, language)}</Text>
              </TouchableOpacity>
            ))}
          </View>
          {ethnicityVisible !== null ? (
            <ToggleRow style={[styles.settingRow, { marginTop: spacing.sm }]} value={ethnicityVisible} onValueChange={toggleEthnicityVisible} trackColor={{ true: colors.primaryBorder, false: colors.border }} accessibilityLabel={t('ui.profile.showMyEthnicity')}>
              <View style={{ flex: 1 }}>
                <Text style={styles.label}>{t('ui.profile.showMyEthnicity')}</Text>
                <Text style={styles.helperText}>{t('ui.profile.ethnicityPrivateHint')}</Text>
              </View>
            </ToggleRow>
          ) : (
            <ToggleRow style={[styles.settingRow, { marginTop: spacing.sm }]} value={ethnicityHidden} onValueChange={(v) => toggleHiddenPref('ethnicity_hidden', v, setEthnicityHidden)} trackColor={{ true: colors.primaryBorder, false: colors.border }} accessibilityLabel={t('ui.profile.hideMyEthnicityA11y')}>
              <View style={{ flex: 1 }}>
                <Text style={styles.label}>{t('ui.profile.hideMyEthnicity')}</Text>
                <Text style={styles.helperText}>{t('ui.profile.yourEthnicityWontBeShown')}</Text>
              </View>
            </ToggleRow>
          )}

          <Text style={[styles.label, { marginTop: spacing.lg }]}>{t('ui.profile.myHeight')}</Text>
          <View style={styles.heightRow}>
            <TextInput
              style={[styles.input, styles.heightInput]}
              value={heightFeet}
              onChangeText={setHeightFeet}
              keyboardType="number-pad"
              placeholder="ft"
              placeholderTextColor={colors.textTertiary}
              accessibilityLabel={t('ui.profile.heightFeetA11y')}
              maxLength={1}
            />
            <Text style={styles.heightDash}>'</Text>
            <TextInput
              style={[styles.input, styles.heightInput]}
              value={heightInchesVal}
              onChangeText={setHeightInchesVal}
              keyboardType="number-pad"
              placeholder="in"
              placeholderTextColor={colors.textTertiary}
              accessibilityLabel={t('ui.profile.heightInchesA11y')}
              maxLength={2}
            />
            <Text style={styles.heightDash}>"</Text>
          </View>
          <Text style={styles.helperText}>{t('ui.profile.optionalLeaveBothBlankIf')}</Text>

          <Text style={[styles.label, { marginTop: spacing.lg }]}>{t('profile.pronounsLabel')}</Text>
          <TextInput
            style={styles.input}
            value={pronouns}
            onChangeText={setPronouns}
            placeholder={t('profile.pronounsPlaceholder')}
            placeholderTextColor={colors.textTertiary}
            accessibilityLabel={t('ui.profile.pronounsA11y')}
          />

          <Text style={styles.label}>{t('profile.orientationLabel')}</Text>
          <TextInput
            style={styles.input}
            value={sexualOrientation}
            onChangeText={setSexualOrientation}
            placeholder={t('profile.optionalPlaceholder')}
            placeholderTextColor={colors.textTertiary}
            accessibilityLabel={t('ui.profile.sexualOrientationA11y')}
          />
          {orientationVisible !== null && (
            <ToggleRow style={[styles.settingRow, { marginTop: spacing.sm }]} value={orientationVisible} onValueChange={(v) => toggleHiddenPref('sexual_orientation_visible', v, setOrientationVisible)} trackColor={{ true: colors.primaryBorder, false: colors.border }} accessibilityLabel={t('ui.profile.showMyOrientation')}>
              <View style={{ flex: 1 }}>
                <Text style={styles.label}>{t('ui.profile.showMyOrientation')}</Text>
                <Text style={styles.helperText}>{t('ui.profile.orientationPrivateHint')}</Text>
              </View>
            </ToggleRow>
          )}
          {birthdaySharing !== null && (
            <ToggleRow style={[styles.settingRow, { marginTop: spacing.md }]} value={birthdaySharing} onValueChange={(v) => toggleHiddenPref('share_birthday_with_connections', v, setBirthdaySharing)} trackColor={{ true: colors.primaryBorder, false: colors.border }} accessibilityLabel={t('ui.profile.shareMyBirthday')}>
              <View style={{ flex: 1 }}>
                <Text style={styles.label}>{t('ui.profile.shareMyBirthday')}</Text>
                <Text style={styles.helperText}>{t('ui.profile.birthdaySharingHint')}</Text>
              </View>
            </ToggleRow>
          )}
        </View>

        <Text style={styles.sectionLabel} accessibilityRole="header">{t('profile.detailsSection')}</Text>
        <View style={styles.formCard}>
          {BASICS_FIELDS.filter((f) => f.type === 'text').map((field) => (
            <AccordionField
              key={field.key}
              field={field}
              value={basics[field.key]}
              expanded={expandedField === field.key}
              onToggle={() => toggleFieldExpanded(field.key)}
            >
              <TextInput
                style={styles.input}
                value={basics[field.key] || ''}
                onChangeText={(v) => setBasicTextField(field.key, v)}
                placeholder={basicsPlaceholder(field, language)}
                placeholderTextColor={colors.textTertiary}
                autoFocus
                accessibilityLabel={basicsLabel(field, language)}
              />
              {datingSwitchShown(field.key) && !!basics[field.key] && (
                <ToggleRow style={[styles.settingRow, { marginTop: spacing.sm }]} value={datingBasicsVisible.includes(field.key)} onValueChange={(v) => toggleDatingBasic(field.key, v)} trackColor={{ true: colors.primaryBorder, false: colors.border }} accessibilityLabel={`${t('ui.profile.showOnDatingProfile')}: ${basicsLabel(field, language)}`}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.label}>{t('ui.profile.showOnDatingProfile')}</Text>
                    <Text style={styles.helperText}>{t('ui.profile.datingAnswerPrivateHint')}</Text>
                  </View>
                </ToggleRow>
              )}
            </AccordionField>
          ))}
        </View>

        <Text style={styles.sectionLabel} accessibilityRole="header">{t('profile.basicsSection')}</Text>
        <View style={styles.formCard}>
          {BASICS_FIELDS.filter((f) => f.type === 'select').map((field) => (
            <AccordionField
              key={field.key}
              field={field}
              value={basics[field.key]}
              expanded={expandedField === field.key}
              onToggle={() => toggleFieldExpanded(field.key)}
            >
              <View style={styles.chipsWrap}>
                {field.options.map((option) => {
                  const selected = basics[field.key] === option;
                  return (
                    <TouchableOpacity
                      key={option}
                      style={[styles.chip, selected && styles.chipSelected]}
                      onPress={() => setBasicField(field.key, option)}
                      activeOpacity={0.85}
                      accessibilityLabel={basicsOption(field.key, option, language)}
                      accessibilityRole="button"
                      accessibilityState={{ selected }}
                    >
                      <Text style={[styles.chipText, selected && styles.chipTextSelected]}>{basicsOption(field.key, option, language)}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
              {profileBasicsVisible !== null && PROFILE_DISPLAY_KEYS.includes(field.key) && !!basics[field.key] && (
                <ToggleRow style={[styles.settingRow, { marginTop: spacing.sm }]} value={profileBasicsVisible.includes(field.key)} onValueChange={(v) => toggleProfileBasic(field.key, v)} trackColor={{ true: colors.primaryBorder, false: colors.border }} accessibilityLabel={`${t('ui.profile.showOnMyProfile')}: ${basicsLabel(field, language)}`}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.label}>{t('ui.profile.showOnMyProfile')}</Text>
                    <Text style={styles.helperText}>{t('ui.profile.profileAnswerPrivateHint')}</Text>
                  </View>
                </ToggleRow>
              )}
              {datingSwitchShown(field.key) && !!basics[field.key] && (
                <ToggleRow style={[styles.settingRow, { marginTop: spacing.sm }]} value={datingBasicsVisible.includes(field.key)} onValueChange={(v) => toggleDatingBasic(field.key, v)} trackColor={{ true: colors.primaryBorder, false: colors.border }} accessibilityLabel={`${t('ui.profile.showOnDatingProfile')}: ${basicsLabel(field, language)}`}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.label}>{t('ui.profile.showOnDatingProfile')}</Text>
                    <Text style={styles.helperText}>{t('ui.profile.datingAnswerPrivateHint')}</Text>
                  </View>
                </ToggleRow>
              )}
            </AccordionField>
          ))}
        </View>

        <View onLayout={(e) => { interestsSectionYRef.current = e.nativeEvent.layout.y; }}>
          <Text style={styles.sectionLabel} accessibilityRole="header">{t('profile.interestsSection')}</Text>
        </View>
        <TagGroupPicker options={INTEREST_OPTIONS} selected={interests} onToggle={toggleInterest} />

        {/* The onboarding social-plans question, editable here (owner, 2026-11-22; no screen of its own). */}
        <Text style={styles.sectionLabel} accessibilityRole="header">{t('ui.onboarding.socialPlansTitle')}</Text>
        <Text style={styles.sublabel}>{t('ui.onboarding.pickAnyThatFit')}</Text>
        <View style={styles.chipsWrap}>
          {COMFORT_LEVELS.map((value) => {
            const selected = socialComfortLevels.includes(value);
            return (
              <TouchableOpacity
                key={value}
                style={[styles.chip, selected && styles.chipSelected]}
                onPress={() => setSocialComfortLevels((prev) => toggleComfortLevel(prev, value))}
                activeOpacity={0.85}
                accessibilityLabel={t(`ui.onboarding.comfort.${value}`)}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: selected }}
              >
                <Text style={[styles.chipText, selected && styles.chipTextSelected]}>{t(`ui.onboarding.comfort.${value}`)}</Text>
              </TouchableOpacity>
            );
          })}
        </View>

        {/* Item 100 (CLAUDE.md, "Let the recipient contribute preferences
            without spoiling the surprise"), half A -- a real, optional,
            standing declaration, same shape as Interests above. A friend
            planning something for you can use this (getWhoForPreferenceSignals)
            without ever telling you anything's being planned. */}
        <Text style={styles.sectionLabel} accessibilityRole="header">{t('ui.profile.diningVenuePreferences')}</Text>
        <Text style={styles.sublabel}>
          {t('ui.profile.optionalAFriendPlanningSomething')}
        </Text>
        <View style={styles.chipsWrap}>
          {CUISINE_OPTIONS.map((o) => {
            const selected = cuisinePreferences.includes(o.key);
            return (
              <TouchableOpacity
                key={o.key}
                style={[styles.chip, selected && styles.chipSelected]}
                onPress={() => toggleCuisinePreference(o.key)}
                activeOpacity={0.85}
                accessibilityLabel={o.label}
                accessibilityRole="button"
                accessibilityState={{ selected }}
              >
                <Text style={[styles.chipText, selected && styles.chipTextSelected]}>{o.label}</Text>
              </TouchableOpacity>
            );
          })}
        </View>
        <View style={[styles.chipsWrap, { marginTop: spacing.sm }]}>
          {VENUE_PREFERENCE_OPTIONS.map((o) => {
            const selected = venuePreferences.includes(o.key);
            return (
              <TouchableOpacity
                key={o.key}
                style={[styles.chip, selected && styles.chipSelected]}
                onPress={() => toggleVenuePreference(o.key)}
                activeOpacity={0.85}
                accessibilityLabel={o.label}
                accessibilityRole="button"
                accessibilityState={{ selected }}
              >
                <Text style={[styles.chipText, selected && styles.chipTextSelected]}>{o.icon} {o.label}</Text>
              </TouchableOpacity>
            );
          })}
        </View>

        <TouchableOpacity
          style={styles.button}
          onPress={save}
          activeOpacity={0.85}
          accessibilityLabel={t('ui.profile.saveChangesA11y')}
          accessibilityRole="button"
        >
          <Text style={styles.buttonText}>{t('profile.save')}</Text>
        </TouchableOpacity>
          </>
        )}
      </ScrollView>
      </KeyboardSafeView>

      <Modal visible={questionPickerVisible} animationType={modalAnimation('slide')} onRequestClose={() => setQuestionPickerVisible(false)}>
        <SafeAreaView style={styles.container}>
          <View style={styles.modalHeader}>
            <Text style={styles.modalTitle} accessibilityRole="header">{t('ui.profile.chooseAPrompt')}</Text>
            <TouchableOpacity
              onPress={() => setQuestionPickerVisible(false)}
              accessibilityLabel={t('ui.profile.cancelA11y')}
              accessibilityRole="button"
            >
              <Text style={styles.modalCancelText}>{t('ui.profile.cancel')}</Text>
            </TouchableOpacity>
          </View>
          <FlatList
            data={PROMPT_QUESTIONS.filter((q) => !usedQuestions.includes(q))}
            keyExtractor={(item) => item}
            contentContainerStyle={{ padding: spacing.lg }}
            renderItem={({ item }) => (
              <TouchableOpacity
                style={styles.questionRow}
                onPress={() => selectQuestion(item)}
                accessibilityLabel={item}
                accessibilityRole="button"
              >
                <Text style={styles.questionText}>{item}</Text>
                <Text style={styles.chevron}>›</Text>
              </TouchableOpacity>
            )}
          />
        </SafeAreaView>
      </Modal>

      <Modal visible={answerModalVisible} animationType={modalAnimation('slide')} transparent onRequestClose={() => setAnswerModalVisible(false)}>
        <KeyboardAvoidingView style={styles.overlay} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <View style={styles.sheet}>
            <Text style={styles.sheetQuestion} accessibilityRole="header">{draftQuestion}</Text>
            <TextInput
              style={[styles.input, { height: 90, textAlignVertical: 'top', marginTop: spacing.md }]}
              placeholder={t('ui.profile.yourAnswer')}
              placeholderTextColor={colors.textTertiary}
              value={draftAnswer}
              onChangeText={setDraftAnswer}
              multiline
              autoFocus
              accessibilityLabel={t('ui.profile.yourAnswerA11y')}
            />
            <TouchableOpacity
              style={styles.button}
              onPress={saveDraftPrompt}
              activeOpacity={0.85}
              accessibilityLabel={t('ui.profile.savePromptAnswerA11y')}
              accessibilityRole="button"
            >
              <Text style={styles.buttonText}>{t('ui.profile.save')}</Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => setAnswerModalVisible(false)}
              style={{ marginTop: spacing.md }}
              accessibilityLabel={t('ui.profile.cancelA11y')}
              accessibilityRole="button"
            >
              <Text style={styles.modalCancelText}>{t('ui.profile.cancel')}</Text>
            </TouchableOpacity>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </SafeAreaView>
  );
}

const getStyles = (colors, shadow) => StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  header: { marginBottom: 2, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  settingsGear: { padding: spacing.xs },
  settingsGearText: { fontSize: 20 },
  headerTitle: { ...typography.title, color: colors.textPrimary },
  subtitle: { ...typography.body, color: colors.textSecondary, marginBottom: spacing.lg },
  // Phase 8 section H (Profile): "moderate/editorial" -- a deliberate step
  // up from the tiny 64x64 circular avatar this used to be (read as a
  // settings-list row, not a "this is me" moment), but not Discover's
  // full-bleed hero treatment either -- this screen is still primarily an
  // editing surface. A portrait-oriented photo plus a slightly heavier name
  // treatment is the moderate middle ground.
  snapshotCard: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.md,
    backgroundColor: colors.surface, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border,
    padding: spacing.md, marginBottom: spacing.lg,
  },
  snapshotPhoto: { width: 84, height: 104, borderRadius: radius.lg },
  snapshotPhotoPlaceholder: { backgroundColor: colors.surfaceElevated },
  snapshotInfo: { flex: 1 },
  snapshotName: { ...typography.headline, color: colors.textPrimary, fontSize: 20 },
  snapshotBio: { ...typography.caption, color: colors.textSecondary, marginTop: 4, marginBottom: spacing.sm },
  snapshotEditLink: { color: colors.primaryText, fontWeight: '700', fontSize: 13 },
  editSectionDivider: {
    borderTopWidth: 1, borderTopColor: colors.border, marginTop: spacing.xl, paddingTop: spacing.lg, marginBottom: spacing.sm,
  },
  editSectionTitle: { ...typography.title, color: colors.textPrimary },
  editSectionSubtitle: { ...typography.body, color: colors.textSecondary, marginTop: 2, marginBottom: spacing.sm },
  // Item 31: a lighter completion card (useful, never a requirement): tighter padding, same section gap as its neighbours.
  completenessCard: {
    backgroundColor: colors.surface, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border,
    paddingVertical: spacing.sm, paddingHorizontal: spacing.md, marginBottom: spacing.lg,
  },
  completenessTitle: { color: colors.textPrimary, fontWeight: '700', fontSize: 13, marginBottom: spacing.sm },
  completenessBarTrack: { height: 6, borderRadius: radius.full, backgroundColor: colors.surfaceElevated, overflow: 'hidden' },
  completenessBarFill: { height: '100%', borderRadius: radius.full, backgroundColor: colors.primary },
  completenessHint: { color: colors.textTertiary, fontSize: 12, marginTop: spacing.sm },
  completenessMissingList: { marginTop: spacing.sm },
  completenessMissingRow: { flexDirection: 'row', alignItems: 'center', marginTop: 4 },
  completenessMissingBullet: { color: colors.textTertiary, fontSize: 13, marginRight: spacing.xs },
  completenessMissingText: { color: colors.textSecondary, fontSize: 13 },
  completenessCta: {
    backgroundColor: colors.primary, borderRadius: radius.full, paddingVertical: spacing.sm,
    alignItems: 'center', marginTop: spacing.sm,
  },
  completenessCtaText: { color: colors.onPrimary, fontWeight: '700', fontSize: 13 },
  timelineLink: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
    backgroundColor: colors.surface, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border,
    padding: spacing.md, marginBottom: spacing.md,
  },
  timelineLinkTextCol: { flex: 1 },
  timelineLinkText: { color: colors.textPrimary, fontWeight: '700', fontSize: 13 },
  timelineLinkSubtitle: { color: colors.textTertiary, fontSize: 12, marginTop: 2 },
  joinedLine: { color: colors.textTertiary, fontSize: 13, marginBottom: spacing.sm },
  timelineLinkChevron: { color: colors.textTertiary, fontSize: 18, fontWeight: '700' },
  earnedStatsRow: { flexDirection: 'row', gap: spacing.sm, marginBottom: spacing.md },
  earnedStat: {
    flex: 1, backgroundColor: colors.surface, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border,
    padding: spacing.md,
  },
  earnedStatLabel: { color: colors.textTertiary, fontSize: 12, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 4 },
  earnedStatValue: { color: colors.textPrimary, fontWeight: '700', fontSize: 14 },
  quickStatsRow: {
    flexDirection: 'row', backgroundColor: colors.surface, borderRadius: radius.lg,
    borderWidth: 1, borderColor: colors.border, marginBottom: spacing.lg, overflow: 'hidden',
  },
  quickStat: { flex: 1, alignItems: 'center', paddingVertical: spacing.md },
  quickStatNumber: { ...typography.headline, color: colors.textPrimary },
  quickStatLabel: { color: colors.textTertiary, fontSize: 12, marginTop: 2 },
  // Item 77 follow-up: "Your Plans"' own card -- one outer border/radius
  // wrapping the stat-tiles row, a hairline divider, and the Occasions
  // row, so all three read as one integrated object instead of two
  // separately-bordered cards stacked with a gap.
  plansCard: {
    backgroundColor: colors.surface, borderRadius: radius.lg,
    borderWidth: 1, borderColor: colors.border, marginBottom: spacing.lg, overflow: 'hidden',
  },
  plansStatsRow: { flexDirection: 'row' },
  plansCardDivider: { height: 1, backgroundColor: colors.border },
  plansOccasionRow: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
    padding: spacing.md,
  },
  achievementsGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginBottom: spacing.md },
  achievementBadge: {
    alignItems: 'center', backgroundColor: colors.surface, borderRadius: radius.md,
    borderWidth: 1, borderColor: colors.border, paddingVertical: spacing.sm, paddingHorizontal: spacing.md, width: 90,
  },
  achievementIcon: { fontSize: 24, marginBottom: 4 },
  achievementLabel: { color: colors.textSecondary, fontSize: 12, fontWeight: '700', textAlign: 'center' },
  businessModeButton: {
    ...PRIMARY_BUTTON,
    backgroundColor: colors.primary,
    alignItems: 'center', marginBottom: spacing.lg,
  },
  businessModeButtonText: { color: colors.onPrimary, fontWeight: '700', fontSize: 15 },
  photoWrap: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    height: 110,
    width: 110,
    justifyContent: 'center',
    alignItems: 'center',
    overflow: 'hidden',
    alignSelf: 'center',
    borderWidth: 1,
    borderColor: colors.border,
  },
  photoPreview: { width: '100%', height: '100%' },
  photoPickerText: { color: colors.textTertiary, textAlign: 'center', fontSize: 12 },
  photoEditBadge: {
    position: 'absolute',
    bottom: 4,
    right: 4,
    backgroundColor: colors.primary,
    width: 26,
    height: 26,
    borderRadius: radius.full,
    justifyContent: 'center',
    alignItems: 'center',
  },
  photoEditBadgeText: { color: colors.onPrimary, fontSize: 12 },
  verifiedRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', marginTop: spacing.sm, marginBottom: spacing.lg },
  verifiedDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: colors.textTertiary, marginRight: 6 },
  verifiedDotActive: { backgroundColor: colors.success },
  verifiedText: { ...typography.caption, color: colors.textTertiary },
  // Device test 2026-11-27 (item 31): section headings read as headings (secondary text, bold), not faint captions.
  sectionLabel: { ...typography.caption, color: colors.textSecondary, fontWeight: '700', marginBottom: spacing.sm, marginTop: spacing.lg, textTransform: 'uppercase', letterSpacing: 0.5 },
  galleryGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginBottom: spacing.xs },
  galleryItem: {
    width: 108, height: 108, borderRadius: radius.md, overflow: 'hidden',
    backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border,
  },
  galleryImage: { width: '100%', height: '100%' },
  pendingOverlay: {
    position: 'absolute', bottom: 0, left: 0, right: 0,
    backgroundColor: 'rgba(0,0,0,0.6)', paddingVertical: 2,
  },
  pendingOverlayText: { color: '#fff', fontSize: 12, textAlign: 'center', fontWeight: '700' },
  addPhotoButton: {
    width: 108, height: 108, borderRadius: radius.md,
    borderWidth: 1.5, borderColor: colors.border, borderStyle: 'dashed',
    justifyContent: 'center', alignItems: 'center',
  },
  addPhotoText: { color: colors.textTertiary, fontSize: 28, fontWeight: '300' },
  helperText: { ...typography.small, color: colors.textTertiary, marginBottom: spacing.md },
  formCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    paddingHorizontal: spacing.md,
    borderWidth: 1,
    borderColor: colors.border,
    marginBottom: spacing.md,
  },
  basicFieldBlock: { marginBottom: spacing.sm },
  label: { ...typography.caption, color: colors.textTertiary, marginBottom: spacing.xs, marginTop: spacing.md },
  input: { backgroundColor: colors.surfaceElevated, color: colors.textPrimary, borderRadius: radius.sm, padding: spacing.md, fontSize: 15 },
  // Phase F -- matches DatingPreferencesScreen's ageRow/ageInput/ageDash
  // shape exactly, reused here (a small new set, not a shared import,
  // since the two screens' own style objects are each self-contained
  // getStyles(colors) calls with different colors/params).
  heightRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  heightInput: { flex: 1, textAlign: 'center' },
  heightDash: { color: colors.textTertiary },
  chipsWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs, marginBottom: spacing.md },
  settingRow: { flexDirection: 'row', alignItems: 'center', marginBottom: spacing.sm },
  chip: {
    paddingHorizontal: spacing.md, paddingVertical: spacing.sm,
    borderRadius: radius.full, borderWidth: 1, borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  chipSelected: { backgroundColor: colors.primary, borderColor: colors.primaryBorder },
  chipText: { color: colors.textSecondary, fontSize: 13, fontWeight: '600' },
  // Read-only "My Interests" summary chip -- same treatment
  // ViewProfileScreen already uses to display a real other person's
  // interests, distinct from the toggleable chip/chipSelected pair above.
  interestSummaryChip: {
    backgroundColor: colors.primaryMuted, paddingHorizontal: spacing.md, paddingVertical: spacing.sm,
    borderRadius: radius.full,
  },
  interestSummaryChipText: { color: colors.primaryText, fontSize: 13, fontWeight: '700' },
  chipTextSelected: { color: colors.onPrimary },
  button: { ...PRIMARY_BUTTON, backgroundColor: colors.primary, alignItems: 'center', ...shadow.button, marginTop: spacing.sm },
  buttonText: { color: colors.onPrimary, fontWeight: '700', fontSize: 16 },
  promptCard: {
    flexDirection: 'row', alignItems: 'flex-start', backgroundColor: colors.surfaceElevated,
    borderRadius: radius.lg, padding: spacing.md, marginBottom: spacing.sm,
  },
  promptQuestion: { ...typography.caption, color: colors.textTertiary, marginBottom: 4 },
  promptAnswer: { ...typography.bodyBold, color: colors.textPrimary, fontSize: 15 },
  promptRemove: { padding: spacing.xs },
  promptRemoveText: { color: colors.textTertiary, fontSize: 16 },
  addPromptButton: {
    borderWidth: 1.5, borderColor: colors.primaryBorder, borderStyle: 'dashed',
    borderRadius: radius.md, padding: spacing.md, alignItems: 'center', marginBottom: spacing.sm,
  },
  addPromptText: { color: colors.primaryText, fontWeight: '700', fontSize: 14 },
  voiceIntroRow: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.sm,
    backgroundColor: colors.surfaceElevated, borderRadius: radius.md, padding: spacing.md, marginBottom: spacing.sm,
  },
  voicePlayButton: {
    width: 36, height: 36, borderRadius: radius.full, backgroundColor: colors.primary,
  },
  voiceIntroLabel: { flex: 1, color: colors.textPrimary, fontWeight: '600', fontSize: 14 },
  recordingIntroTime: { flex: 1, color: colors.textPrimary, fontWeight: '700', fontSize: 16 },
  modalHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: spacing.lg },
  modalTitle: { ...typography.title, color: colors.textPrimary },
  modalCancelText: { color: colors.textSecondary, fontWeight: '600', textAlign: 'center' },
  questionRow: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
    backgroundColor: colors.surface, borderRadius: radius.md, padding: spacing.md,
    marginBottom: spacing.sm, borderWidth: 1, borderColor: colors.border,
  },
  questionText: { ...typography.body, color: colors.textPrimary, flex: 1 },
  chevron: { color: colors.textTertiary, fontSize: 20, fontWeight: '700' },
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: colors.background, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, padding: spacing.lg },
  sheetQuestion: { ...typography.headline, color: colors.textPrimary },
});