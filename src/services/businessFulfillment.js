import { declineNoteNeedsScreening, cleanNote } from '../utils/businessNoteScreening';
import { callNoteScreening } from './brandOffers';
import { translate } from '../i18n/translate';
import { withViewReceipts } from './offerViewReceipts';
import { requestRefusal } from '../utils/requestRefusal';
import { displayMoney } from '../i18n/display';
import { localWhenParts } from '../utils/gatheringStructure';
import { serviceError } from '../utils/recoverableError';
import { Platform } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import * as FileSystem from 'expo-file-system/legacy';
import { supabase, functionUrl } from './supabase';
import { functionFetch } from './functionFetch';
import { resetExperienceFeedbackCache } from './experienceFeedback';
import { requireUserLocation, getUserLocation } from './userLocation';
import { videoFrameTimes, videoLimitProblem } from '../utils/offerMedia';
import { uploadResize, OFFER_IMAGE_MAX_PX, LOGO_MAX_PX, UPLOAD_JPEG_QUALITY, createSignedUrlCache, SIGNED_URL_LIFETIME_S } from '../utils/mediaBudget';
import { throwSingleError } from '../utils/notFound';
import { wholePartyView } from '../utils/offerTimes';
import { tallyBusinessReplies, requestReplyStatuses, REPLY_TALLY_COLUMNS } from '../utils/planCompletion';

export const LOGO_UPLOAD_BUCKET = 'business-logo-uploads';

const BASE64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function base64ToUint8Array(base64) {
  const clean = base64.replace(/[^A-Za-z0-9+/]/g, '');
  const bytes = [];
  let buffer = 0;
  let bits = 0;
  for (let i = 0; i < clean.length; i++) {
    const c = BASE64_CHARS.indexOf(clean[i]);
    if (c === -1) continue;
    buffer = (buffer << 6) | c;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buffer >> bits) & 0xff);
    }
  }
  return new Uint8Array(bytes);
}

// Phase 4 (media upload, CLAUDE.md) -- lets a business pick a photo OR
// video for their own offer response / Signature Experience creative.
// Single picker (mediaTypes: All) rather than separate photo/video
// pickers -- the resulting asset.type ('image'|'video') tells us which
// it was, matching the media_type CHECK the schema already enforces.
export async function pickBusinessOfferMedia({ imagesOnly = false } = {}) {
  const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!permission.granted) {
    throw new Error('Photo library access is needed to add a photo or video.');
  }

  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: imagesOnly ? ImagePicker.MediaTypeOptions.Images : ImagePicker.MediaTypeOptions.All,
    quality: 0.7,
    videoMaxDuration: 30,
  });

  if (result.canceled || !result.assets?.[0]) return null;
  return result.assets[0];
}

// One shared bucket (business-offer-media), folder-keyed by the real
// partner_id, filename-prefixed offer-*/experience-* per CLAUDE.md's
// locked design -- kind distinguishes which prefix/caller this is for.
// Never fetch().blob() -- silently produces 0-byte files on iOS for
// local file:// URIs, this codebase's own already-learned lesson (see
// uploadGatheringCoverPhoto() in gatherings.js).
// Item 22: shrink a picked photo on the phone before upload (utils/mediaBudget.js). Video untouched. Any failure keeps the
// original file, so a resize problem never stops a business from sending.
export async function shrinkImageForUpload(asset, { maxPx = OFFER_IMAGE_MAX_PX, keepPng = false } = {}) {
  if (!asset || asset.type === 'video') return asset;
  const resize = uploadResize(asset.width, asset.height, maxPx);
  if (!resize) return asset;
  try {
    const ImageManipulator = require('expo-image-manipulator');
    const png = keepPng && /\.png($|\?)|image\/png/i.test(`${asset.uri} ${asset.mimeType ?? ''}`);
    const out = await ImageManipulator.manipulateAsync(asset.uri, [{ resize }], {
      compress: UPLOAD_JPEG_QUALITY,
      format: png ? ImageManipulator.SaveFormat.PNG : ImageManipulator.SaveFormat.JPEG,
    });
    return { ...asset, uri: out.uri, width: out.width, height: out.height, mimeType: png ? 'image/png' : 'image/jpeg' };
  } catch (_e) {
    return asset;
  }
}

export async function uploadBusinessOfferMedia(partnerId, pickedAsset, kind) {
  const asset = await shrinkImageForUpload(pickedAsset);
  const isVideo = asset.type === 'video';
  const prefix = kind === 'experience' ? 'experience' : kind === 'creative' ? 'creative' : 'offer';

  // Phase 7 (Business Web, CLAUDE.md) -- expo-file-system has no web
  // implementation at all. The base64 round-trip below only exists to
  // work around an iOS-specific fetch().blob() bug for local file://
  // URIs -- that bug doesn't apply on web, where asset.uri from
  // expo-image-picker's own web shim is already a real blob:/data: URL a
  // plain fetch().blob() can read directly.
  if (Platform.OS === 'web') {
    const response = await fetch(asset.uri);
    const blob = await response.blob();
    if (!blob || blob.size === 0) {
      throw new Error('Could not read the selected file. Please try a different one.');
    }
    const contentType = blob.type || (isVideo ? 'video/webm' : 'image/jpeg');
    const fileExt = contentType.split('/')[1]?.split(';')[0] || (isVideo ? 'webm' : 'jpg');
    const path = `${partnerId}/${prefix}-${Date.now()}.${fileExt}`;

    const { error } = await supabase.storage
      .from('business-offer-media')
      .upload(path, blob, { contentType });

    if (error) throw error;
    return { path, mediaType: isVideo ? 'video' : 'image' };
  }

  const base64 = await FileSystem.readAsStringAsync(asset.uri, { encoding: 'base64' });
  if (!base64 || base64.length === 0) {
    throw new Error('Could not read the selected file. Please try a different one.');
  }

  const bytes = base64ToUint8Array(base64);
  const fileExt = isVideo ? 'mov' : (asset.uri.split('.').pop()?.split('?')[0] || 'jpg');
  const path = `${partnerId}/${prefix}-${Date.now()}.${fileExt}`;

  const { error } = await supabase.storage
    .from('business-offer-media')
    .upload(path, bytes, { contentType: isVideo ? 'video/quicktime' : 'image/jpeg' });

  if (error) throw error;
  return { path, mediaType: isVideo ? 'video' : 'image' };
}

// Rich offers, Phase 2: a video is screened through preview frames sampled from it (never the whole clip), so the sender
// pulls up to three stills on the device and uploads them beside the video. The server classifies them before any customer
// can see the video, and the first becomes its poster. Native only (the website sends photos, not video).
export async function uploadOfferVideoFrames(partnerId, asset, kind = 'offer') {
  if (Platform.OS === 'web') throw new Error('Videos can be added from the Nearby app. Photos work here.');
  const VideoThumbnails = require('expo-video-thumbnails');
  const paths = [];
  for (const time of videoFrameTimes(asset.duration)) {
    const frame = await VideoThumbnails.getThumbnailAsync(asset.uri, { time, quality: 0.6 });
    const uploaded = await uploadBusinessOfferMedia(partnerId, { uri: frame.uri, type: 'image', width: frame.width, height: frame.height }, kind);
    paths.push(uploaded.path);
  }
  if (paths.length === 0) throw new Error('We could not read that video. Try a different one.');
  return paths;
}

// "Read this for me": an explicit owner action. Returns SUGGESTIONS only (nothing is saved or sent); the media is uploaded
// first so the server can read it from the business's own folder. A video is read through its device-sampled frames.
export async function readOfferCreative(partnerId, { mediaPath, mediaType, framePaths = [] }) {
  const { data: sessionData } = await supabase.auth.getSession();
  const token = sessionData?.session?.access_token;
  if (!token) throw new Error('You need to be signed in to do that.');
  const response = await functionFetch(functionUrl('read-offer-creative'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ partnerId, mediaPath, mediaType, framePaths }),
  });
  const result = await response.json().catch(() => null);
  if (!response.ok) throw new Error(result?.error || "We couldn't read this right now. You can fill the offer in yourself.");
  return result?.suggestions ?? null;
}

// "See it in plain language" (owner item 59): an explicit owner action. Returns a SUGGESTION only (nothing is
// saved or sent); the owner explicitly accepts or ignores it (src/utils/plainLanguageOffer.js). `context` is
// src/utils/plainLanguageOffer.js's plainLanguageContext() output -- read-only facts, never part of the reply.
export async function rewriteOfferPlainLanguage(partnerId, { title, description, ...context }) {
  const { data: sessionData } = await supabase.auth.getSession();
  const token = sessionData?.session?.access_token;
  if (!token) throw new Error('You need to be signed in to do that.');
  const response = await functionFetch(functionUrl('rewrite-offer-plain-language'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ partnerId, title, description, ...context }),
  });
  const result = await response.json().catch(() => null);
  if (!response.ok) throw new Error(result?.error || "We couldn't do that right now. Your own wording is unchanged.");
  // { suggestion } or { suggestion: null, message } when it was withheld (claim guard / screening). Never applied here.
  return { suggestion: result?.suggestion ?? null, message: result?.message ?? null };
}

// The owner's creative library: items saved automatically when an offer's media passed screening, and items added on
// "Your photos & videos" (each with its screening state). RLS scopes it to their business. The offer form's picker shows
// only the ready ones (utils/creativeLibrary.js pickerCreatives); the database refuses any other on an offer.
export async function getMyCreatives(partnerId) {
  const { data, error } = await supabase
    .from('business_creatives')
    .select('id, media_type, media_path, poster_path, created_at, status, matched_categories, problem, screening_id, reviewing_since, archived_at')
    .eq('partner_id', partnerId)
    .is('archived_at', null)
    .order('created_at', { ascending: false })
    .limit(24);
  if (error) throw new Error(error.message);
  return data ?? [];
}

async function callCreativeScreening(partnerId, payload) {
  const { data: sessionData } = await supabase.auth.getSession();
  const token = sessionData?.session?.access_token;
  if (!token) throw new Error('You need to be signed in to do that.');
  const response = await functionFetch(functionUrl('screen-business-content'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ partnerId, targetType: 'creative', ...payload }),
  });
  const result = await response.json().catch(() => null);
  if (!response.ok) throw serviceError(response, result, "We couldn't add that right now.");
  return result; // { creativeId, status: 'reviewing' }
}

// "Your photos & videos": add a photo, video, graphic or offer image the business already has. Same limits as offer media
// (video up to 30 seconds and 25MB, never trimmed by Nearby); a video is checked through frames sampled on the phone, so
// the website adds photos and graphics only. Answers at once with the item in "Reviewing…"; the check runs on the server.
export async function addCreativeToLibrary(partnerId, asset) {
  const problem = videoLimitProblem(asset);
  if (problem) throw new Error(problem);
  const uploaded = await uploadBusinessOfferMedia(partnerId, asset, 'creative');
  const framePaths = uploaded.mediaType === 'video' ? await uploadOfferVideoFrames(partnerId, asset, 'creative') : [];
  return callCreativeScreening(partnerId, { mediaPath: uploaded.path, mediaType: uploaded.mediaType, framePaths });
}

// Check an item again after the check could not finish (the server only accepts this for such an item).
export async function retryCreativeCheck(partnerId, creativeId) {
  return callCreativeScreening(partnerId, { creativeId });
}

// Logo upload: the image is stored by Nearby (public bucket business-logos, write-once: a new logo is a new file), so the
// screened image can never change behind the address. Returns its public address, which the profile save then screens.
export async function uploadBusinessLogo(partnerId, pickedAsset) {
  if (!pickedAsset || pickedAsset.type === 'video') throw new Error('Pick an image for your logo.');
  const asset = await shrinkImageForUpload(pickedAsset, { maxPx: LOGO_MAX_PX, keepPng: true });
  let body;
  let contentType;
  if (Platform.OS === 'web') {
    const response = await fetch(asset.uri);
    body = await response.blob();
    if (!body || body.size === 0) throw new Error('Could not read the selected file. Please try a different one.');
    contentType = body.type || 'image/jpeg';
  } else {
    const base64 = await FileSystem.readAsStringAsync(asset.uri, { encoding: 'base64' });
    if (!base64) throw new Error('Could not read the selected file. Please try a different one.');
    body = base64ToUint8Array(base64);
    const ext = (asset.uri.split('.').pop()?.split('?')[0] || 'jpg').toLowerCase();
    contentType = ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : ext === 'gif' ? 'image/gif' : 'image/jpeg';
  }
  const ext = contentType.split('/')[1]?.replace('jpeg', 'jpg') || 'jpg';
  const path = `${partnerId}/logo-${Date.now()}.${ext}`;
  // 20270441: the file goes to the PRIVATE upload bucket; screen-business-content classifies these bytes and, only once they
  // are approved, publishes them at this same path in the public business-logos bucket. The address returned is that
  // future public address (the one every reader uses), so nothing unscreened is ever reachable by it.
  const { error } = await supabase.storage.from(LOGO_UPLOAD_BUCKET).upload(path, body, { contentType, upsert: false });
  if (error) throw error;
  return supabase.storage.from('business-logos').getPublicUrl(path).data.publicUrl;
}

// A logo still waiting for screening (or held for review) lives only in the private bucket: a short signed link for the
// business's own preview and the admin review queue. null when it isn't there (already public, or gone).
export async function getPendingLogoPreviewUrl(publicLogoUrl) {
  const marker = '/storage/v1/object/public/business-logos/';
  const at = typeof publicLogoUrl === 'string' ? publicLogoUrl.indexOf(marker) : -1;
  if (at < 0) return null;
  const { data, error } = await supabase.storage.from(LOGO_UPLOAD_BUCKET).createSignedUrl(publicLogoUrl.slice(at + marker.length), 300);
  return error ? null : data?.signedUrl ?? null;
}

export async function archiveBusinessCreative(creativeId) {
  const { error } = await supabase.rpc('archive_business_creative', { creative_id_param: creativeId });
  if (error) throw new Error(error.message);
}

// Item 22: one signed address per file, reused while it has life left (utils/mediaBudget.js), so the image cache hits.
const signedOfferMediaUrl = createSignedUrlCache();
export function getSignedBusinessOfferMediaUrl(path) {
  return signedOfferMediaUrl(path, async (p) => {
    const { data, error } = await supabase.storage
      .from('business-offer-media')
      .createSignedUrl(p, SIGNED_URL_LIFETIME_S);
    if (error) return null;
    return data?.signedUrl ?? null;
  });
}

// Intent Layer + Business Fulfillment, Phase 2 (see CLAUDE.md). The 1:1
// consumer -> business request/offer/reservation lifecycle: this is the
// client-side wrapper around the SECURITY DEFINER RPCs in
// 20260814_business_fulfillment.sql -- every write goes through one of
// these, matching this schema's own "no direct client INSERT/UPDATE on a
// lifecycle table" convention. No payment collection anywhere here --
// deliberately deferred, same standing decision as the rest of this app's
// business-billing gap.

// Creates the consumer's ask and fans it out to nearby active businesses
// as real pending opportunities, capped server-side. Requires real device
// location -- there's no "I'll decide later" here, same posture Create
// 2.0 already took for gathering location.
export async function submitBusinessRequest({
  text,
  category = null,
  partySize = null,
  budgetMin = null,
  budgetMax = null,
  date = null,
  timeWindowStart = null,
  timeWindowEnd = null,
  radiusMiles = 15,
  // Phase 3 item 1 of the "Scorecard to 10" initiative: the real
  // intent_submissions row this ask came from, when one exists (the
  // solo Home intent flow) -- persisted onto business_requests so a
  // group-plan-originated request can attribute back to its real
  // originating individual ask. Re-validated server-side against the
  // caller's own submissions, never trusted blindly.
  submissionId = null,
  // Finding 5 fix (CLAUDE.md's Intent Layer UX walkthrough): the specific
  // business_availability row the consumer already reviewed and tapped on
  // Home's resolver results, when this ask was reached that way -- lets the
  // RPC directly bind this exact posting (if it's still genuinely live)
  // instead of only ever re-deriving a match from scratch. Absent for every
  // other entry point into this screen, stays honestly null there.
  preferredAvailabilityId = null,
  // Taxonomy audit Phase 2 (CLAUDE.md, Aug 25 2026): the consumer's own
  // optional attribute/cuisine preferences, solo mode only on
  // AskBusinessScreen -- never inferred, always honestly null unless the
  // caller explicitly picked something.
  attributes = null,
  cuisine = null,
  // "Intelligent demand inbox" Phase 1 (CLAUDE.md, Sep 3 2026): the one
  // real WHY signal this schema tracks -- birthday/anniversary/date_night/
  // etc. Never inferred here (the client only ever sends what the caller
  // explicitly picked); create-assistant's own extraction is the one place
  // this gets a best-effort guess, and even that is server-validated.
  occasion = null,
  // Item 68 (CLAUDE.md): the specific business_occasion_package the
  // consumer already reviewed and tapped on the resolver's own results
  // (CelebrateSomethingScreen's "options" step) -- lets the RPC directly
  // bind this exact package (if it's still genuinely live) instead of
  // only ever re-deriving a match from scratch, same shape as
  // preferredAvailabilityId above. Absent for every other entry point.
  preferredPackageId = null,
  // Item 95 (CLAUDE.md, "Ask 'How important is the occasion?'"): a real,
  // explicit, never-inferred 'simple'/'special'/'go_all_out' answer --
  // reuses resolveIntent()'s own priceLevel scoring (via
  // experienceLevelToPriceLevel(), celebrateSomething.js) and is stored
  // as a real context signal for the business deciding how to respond.
  experienceLevel = null,
  // Item 96 (CLAUDE.md, "Add surprise mode"): "business knows it's a
  // surprise if relevant" -- a plain boolean, never the celebrated
  // person's identity (Item 69's own privacy boundary stays intact).
  surpriseMode = false,
  // Opt-in interest tags shared with businesses for THIS request only (design 2026-09-18). null = not shared.
  // The server keeps only tags the caller declared and never attaches them to a surprise-mode request.
  sharedInterests = null,
  // Structured dietary needs (closed vocabulary, consumer-picked, Foodie requests only) -- see DIETARY_OPTIONS.
  dietary = null,
  // What the customer wants on hand (closed list, REQUESTED_ITEM_OPTIONS).
  items = null,
  // Targeted request: ONE chosen business instead of the ranked nearby set. Same request model and validators;
  // the optional note reaches only that business (server-filtered). Both null = the normal broadcast.
  targetPartnerId = null,
  note = null,
}) {
  const location = await requireUserLocation('Location access is needed to find nearby businesses.');

  const { data, error } = await supabase.rpc('create_business_request', {
    raw_text_param: text,
    latitude_param: location.coords.latitude,
    longitude_param: location.coords.longitude,
    category_param: category,
    party_size_param: partySize,
    budget_min_param: budgetMin,
    budget_max_param: budgetMax,
    date_param: date,
    time_window_start_param: timeWindowStart,
    time_window_end_param: timeWindowEnd,
    radius_miles_param: radiusMiles,
    submission_id_param: submissionId,
    preferred_availability_id_param: preferredAvailabilityId,
    attributes_param: attributes,
    cuisine_param: cuisine,
    occasion_param: occasion,
    preferred_package_id_param: preferredPackageId,
    experience_level_param: experienceLevel,
    surprise_mode_param: surpriseMode,
    shared_interests_param: sharedInterests && sharedInterests.length > 0 ? sharedInterests : null,
    dietary_param: dietary && dietary.length > 0 ? dietary : null,
    target_partner_id_param: targetPartnerId,
    note_param: targetPartnerId ? note : null,
    items_param: items && items.length > 0 ? items : null,
  });
  if (error) throw requestRefusal(error);
  return { requestId: data.requestId, notifiedCount: data.notifiedCount, duplicate: !!data.duplicate };
}

// Phase 3: a gathering becomes a demand generator for Business Fulfillment.
// Host-only. party_size/date/location are all sourced server-side from the
// gathering's own real data -- never re-collected from the device or
// typed by the caller, unlike the solo submitBusinessRequest() above.
export async function submitBusinessRequestForGathering({ gatheringId, text, category = null, budgetMax = null, radiusMiles = 15, occasion = null, dietary = null, targetPartnerId = null, note = null, items = null }) {
  // Item 65: the request stores the gathering's structured WHEN (local date + start time). The device knows its own
  // timezone, the server does not, so read the gathering's start and send it as local wall-clock parts. Best-effort:
  // without it the server falls back to the host's stored timezone, then to the UTC date with no time.
  let when = null;
  try {
    const { data: g } = await supabase.from('gatherings').select('scheduled_at').eq('id', gatheringId).single();
    when = g?.scheduled_at ? localWhenParts(g.scheduled_at) : null;
  } catch { when = null; }
  const { data, error } = await supabase.rpc('create_business_request_for_gathering', {
    date_param: when?.date ?? null,
    time_start_param: when?.time ?? null,
    gathering_id_param: gatheringId,
    raw_text_param: text,
    category_param: category,
    budget_max_param: budgetMax,
    radius_miles_param: radiusMiles,
    occasion_param: occasion,
    dietary_param: dietary && dietary.length > 0 ? dietary : null,
    target_partner_id_param: targetPartnerId,
    note_param: targetPartnerId ? note : null,
    items_param: items && items.length > 0 ? items : null,
  });
  if (error) throw requestRefusal(error);
  return { requestId: data.requestId, notifiedCount: data.notifiedCount, partySize: data.partySize, duplicate: !!data.duplicate };
}

// A community's own version of submitBusinessRequestForGathering() above --
// creator/leader-only, real fan-out to every eligible nearby business.
// Unlike the gathering path, party size/budget/date all stay caller-
// supplied (a community has no fixed attendee count the way one specific
// gathering does -- the organizer is describing a real but self-reported
// event, e.g. "our end-of-year mixer, about 100 people"). Location is
// sourced server-side from the community's own real Community Area
// (area_lat/area_lng) -- the RPC itself raises a clear, actionable error
// if that hasn't been set yet, rather than silently falling back to
// nothing.
export async function submitBusinessRequestForCommunity({ communityId, text, category = null, partySize = null, budgetMax = null, date = null, radiusMiles = 15, dietary = null }) {
  const { data, error } = await supabase.rpc('create_business_request_for_community', {
    community_id_param: communityId,
    raw_text_param: text,
    category_param: category,
    party_size_param: partySize,
    budget_max_param: budgetMax,
    date_param: date,
    radius_miles_param: radiusMiles,
    dietary_param: dietary && dietary.length > 0 ? dietary : null,
  });
  if (error) throw new Error(error.message);
  return { requestId: data.requestId, notifiedCount: data.notifiedCount, duplicate: !!data.duplicate };
}

// Community counterpart of getBusinessRequestForGathering() below -- same
// reasoning, same shape.
export async function getBusinessRequestForCommunity(communityId) {
  const { data, error } = await supabase
    .from('business_requests')
    .select('id, status, party_size')
    .eq('community_id', communityId)
    .in('status', ['open', 'fulfilled'])
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data;
}

// Whichever real business_requests row is currently active for this
// gathering, if any -- lets GatheringDetailScreen tell "never asked yet"
// apart from "already asked, waiting/confirmed" without re-deriving it
// from gatherings.ask_local_businesses alone (that flag is only ever the
// host's stored *intent*, see createGathering()'s own comment; the actual
// request may or may not exist yet, and may have been created via the
// plain manual "Ask Local Businesses" link instead of the deferred
// checkbox flow). RLS already scopes business_requests to its own
// requester (the gathering's host, since only the host can call
// create_business_request_for_gathering), matching getMatchBusinessRequest's
// identical shape/reasoning in dateProposals.js.
export async function getBusinessRequestForGathering(gatheringId) {
  const { data, error } = await supabase
    .from('business_requests')
    .select('id, status, party_size')
    .eq('gathering_id', gatheringId)
    .in('status', ['open', 'fulfilled'])
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data;
}

// The real winning offer on a request, if one has been accepted (or
// already completed) -- shared by GatheringDetailScreen and
// DateProposalScreen's own merged "linked business offer" views, so the
// two surfaces render the same real fields instead of drifting onto two
// different summaries. RLS already lets the requester see every offer on
// their own request, regardless of which business submitted it.
export async function getAcceptedOfferForRequest(requestId) {
  if (!requestId) return null;
  const { data, error } = await supabase
    .from('business_request_offers')
    .select('id, offer_type, offer_price, price_is_per_person, offer_description, proposed_time, proposed_party_size, status, partner_id, media_path, media_type, media_poster_path, redemption_instructions, valid_until, available_from, available_until, brand_partners(name, logo_url, address, latitude, longitude, location_source)')
    .eq('request_id', requestId)
    .in('status', ['accepted', 'completed'])
    .maybeSingle();
  if (error) {
    console.error('getAcceptedOfferForRequest error', error);
    return null;
  }
  return data;
}

// Aug 30 2026 (CLAUDE.md, "unfinished plan" persistent-state follow-up):
// real sub-state inside the Place row's single 'pending' stage -- the
// staged Find a place -> N businesses found -> Choose an option -> Booked
// flow needs to tell "just fanned out, nobody's replied yet" apart from
// "N businesses have replied, you need to pick one." Both real counts
// come off the same request's own business_request_offers rows (pending =
// notified, not yet responded; offered = a real competing offer exists),
// one query, only ever called once a real open request exists with no
// accepted offer yet -- a genuinely new, tiny query, not a widened one, so
// getAcceptedOfferForRequest's already-verified contract is untouched.
export async function getOpenOfferCounts(requestId) {
  if (!requestId) return { pendingCount: 0, offeredCount: 0, allOffers: false, offeredNames: [], offered: [] };
  const { data, error } = await supabase
    .from('business_request_offers')
    .select(`${REPLY_TALLY_COLUMNS}, business_requests(status, expires_at)`)
    .eq('request_id', requestId)
    .in('status', ['pending', 'offered']);
  if (error) {
    console.error('getOpenOfferCounts error', error);
    return { pendingCount: 0, offeredCount: 0, allOffers: false, offeredNames: [], offered: [] };
  }
  // Item 160: the one tally (open replies only, offer vs plain reply). Names only of businesses that actually replied
  // (the host command center's line); a business that has not answered is never named.
  return tallyBusinessReplies(data);
}

// Batched, list-shaped counterpart to getBusinessRequestForGathering()/
// getAcceptedOfferForRequest() -- Home's "Your Plans" section renders
// several gatherings at once, and a real per-row query for each one would
// be an N+1 fetch. Returns a map keyed by gathering_id so a caller can
// look up `placeStatus[gatheringId]` directly; a gathering with no
// business_requests row at all simply has no entry (the "nothing started
// yet" case is the caller's own default, not something this function
// needs to represent).
export async function getGatheringPlaceStatuses(gatheringIds) {
  if (!gatheringIds || gatheringIds.length === 0) return {};

  const { data: requests, error: rErr } = await supabase
    .from('business_requests')
    .select('id, gathering_id, status')
    .in('gathering_id', gatheringIds)
    .in('status', ['open', 'fulfilled']);
  if (rErr) {
    console.error('getGatheringPlaceStatuses requests error', rErr);
    return {};
  }

  const byRequest = await getRequestReplyStatuses((requests ?? []).map((r) => r.id));
  const result = {};
  for (const r of requests ?? []) {
    if (byRequest[r.id]) result[r.gathering_id] = byRequest[r.id];
  }
  return result;
}

// Item 160 (owner, 2026-10-18): the request-keyed core of getGatheringPlaceStatuses, also read by Plans' standalone
// request rows, so a gathering row and a request row word the same replies the same way. Per request:
//   { state: 'done', venueName, ... } once a reply is accepted/completed, else { state: 'pending', venueName: null, ... }
// plus tallyBusinessReplies' counts (open replies only, closed at their exact end; offer vs plain reply). Read on load;
// never live.
export async function getRequestReplyStatuses(requestIds) {
  const ids = (requestIds ?? []).filter(Boolean);
  if (ids.length === 0) return {};
  const { data: offers, error } = await supabase
    .from('business_request_offers')
    .select(`id, request_id, ${REPLY_TALLY_COLUMNS}, business_requests(status, expires_at)`)
    .in('request_id', ids)
    .in('status', ['pending', 'offered', 'accepted', 'completed']);
  if (error) {
    console.error('getRequestReplyStatuses error', error);
    return {};
  }
  return requestReplyStatuses(ids, offers);
}

const OFFER_TYPE_LABELS = {
  standard: 'Standard offer',
  discount: 'Discount',
  perk: 'Perk',
  upgrade: 'Upgrade',
  alt_time: 'Alternate time',
};

// One honest "what they offered" line (offer type + price, when present)
// -- same shared-rendering reasoning as getAcceptedOfferForRequest above.
// Item 93 follow-up (CLAUDE.md): "/person" only ever appears when the
// business (or a matched Occasion Package) genuinely said so via the real
// price_is_per_person column -- never inferred, since a flat total and a
// per-person rate are both honestly possible for the same raw number.
// `language` (optional, consumer surfaces): English stays exactly as below (the business dashboard calls it without one).
export function formatOfferSummary(offer, language = 'en') {
  if (!offer) return null;
  if (language && language !== 'en') {
    const local = [];
    if (offer.offer_type && OFFER_TYPE_LABELS[offer.offer_type]) local.push(translate(language, `ui.offerCopy.type.${offer.offer_type}`));
    if (offer.offer_price != null) {
      const price = displayMoney(Number(Number(offer.offer_price).toFixed(2)), language);
      local.push(offer.price_is_per_person ? translate(language, 'ui.offerCopy.perPerson', { price }) : price);
    }
    return local.length > 0 ? local.join(' · ') : null;
  }
  const parts = [];
  if (offer.offer_type && OFFER_TYPE_LABELS[offer.offer_type]) parts.push(OFFER_TYPE_LABELS[offer.offer_type]);
  if (offer.offer_price != null) parts.push(`$${Number(offer.offer_price).toFixed(2)}${offer.price_is_per_person ? '/person' : ''}`);
  return parts.length > 0 ? parts.join(' · ') : null;
}

// The requester's own view of one request plus every offer on it (RLS
// already scopes both selects to rows the caller can legitimately see --
// their own request, and offers on it from any business, regardless of
// that business's own visibility rules).
export async function getBusinessRequestWithOffers(requestId) {
  const { data: request, error: requestError } = await supabase
    .from('business_requests')
    .select('*')
    .eq('id', requestId)
    .single();
  throwSingleError(requestError); // a deleted/invisible request reads as not found (item 139)

  // business_reservations(business_payments(...)) is a real, honest nested
  // embed -- both the requester and the business owner already have their
  // own real SELECT policies on both tables (see 20260817_offer_system_
  // phase1_reservation_payment_seams.sql), so this never surfaces payment
  // data to anyone but the two real parties to it. Only present once a
  // real reservation exists (i.e. the offer has been accepted).
  const { data: offers, error: offersError } = await supabase
    .from('business_request_offers')
    .select('*, brand_partners(name, logo_url, address, latitude, longitude, location_source), business_reservations(status, business_payments(status, amount, provider, failure_reason))')
    .eq('request_id', requestId)
    .order('created_at', { ascending: true });
  if (offersError) throw new Error(offersError.message);

  // Item 119b: a group plan's request never shows a reply's smaller-party time (the group books its whole party; the
  // server refuses the other), so every reader of this request gets the whole-party view.
  // 20270422: the requester's read receipt comes from business_offer_views (never the offer row a business reads).
  const rows = await withViewReceipts(offers ?? []);
  return { request, offers: request?.group_plan_id ? rows.map(wholePartyView) : rows };
}

// Item 119: chosenTime = the time picked on a two-time reply (offerTimes.timeToBook); null on a one-time reply.
// Item 118: seenRevision = the revision on the card the person tapped (offer.revision); the server refuses when the
// business changed the offer since, so a booking never carries terms the person didn't see.
export async function acceptBusinessOffer(offerId, chosenTime = null, seenRevision = 0) {
  const { data, error } = await supabase.rpc('accept_business_offer', {
    offer_id_param: offerId, chosen_time_param: chosenTime, seen_revision_param: Number(seenRevision ?? 0),
  });
  if (error) throw new Error(error.message);
  return data;
}

// Item 118: the business's ONE revision of an offer it sent (price only down or the same, its time(s) earlier or later).
// `params` = utils/offerRevision.js revisionParams(offer, draft); the server is the authority on every rule.
export async function reviseBusinessOffer(params) {
  const { data, error } = await supabase.rpc('revise_business_offer', params);
  if (error) throw new Error(error.message);
  return data;
}

// Offer System Phase 1's own withdraw_business_offer() RPC -- real and
// already live, but never had a client wrapper until the AI Trust
// Engine's own Activity Log needed it: the real mitigation path for a
// bad Level 2/3 auto-sent offer (never a fake second "undo," since
// auto_respond_offer is explicitly not reversible via undo_ai_action()).
// Only succeeds while the offer is still genuinely 'offered' -- rejected
// once it's been accepted, matching the RPC's own guard.
export async function withdrawBusinessOffer(offerId) {
  const { data, error } = await supabase.rpc('withdraw_business_offer', { offer_id_param: offerId });
  if (error) throw new Error(error.message);
  return data;
}

// Offer System Phase 3 (see CLAUDE.md's own plan): a real, honest read
// receipt -- fired the moment the requester's own session actually opens
// this specific offer on BusinessRequestDetailScreen. The RPC itself is
// already idempotent (only ever sets viewed_at once, internally scoped to
// the real requester) and a no-op for anyone else, so this is safe to
// call unconditionally, fire-and-forget, matching this codebase's
// established non-critical-write philosophy (e.g. recordIntentSelection).
export async function markBusinessOfferViewed(offerId) {
  const { error } = await supabase.rpc('mark_business_offer_viewed', { offer_id_param: offerId });
  if (error) console.error('markBusinessOfferViewed failed', error);
}

export async function cancelBusinessRequest(requestId) {
  const { data, error } = await supabase.rpc('cancel_business_request', { request_id_param: requestId });
  if (error) throw new Error(error.message);
  return data;
}

// Item 66: the requester brings back an expired request whose time has not passed (server refuses otherwise).
export async function reopenBusinessRequest(requestId) {
  const { data, error } = await supabase.rpc('reopen_business_request', { request_id_param: requestId });
  if (error) throw new Error(error.message);
  return data;
}

// Item 80 ("Make it special," CLAUDE.md) -- an add-on is a real,
// independent business_requests row (same lifecycle, same offer/accept/
// decline/reservation machinery as any other request), pointed back at
// the primary request it enhances. No location/date/party-size is
// collected here -- create_plan_addon_request inherits all of it from
// the parent server-side, since an add-on enhances an already-described
// occasion rather than starting a new one.
// Item 81 ("One Plan can contain multiple businesses," CLAUDE.md):
// planTime is a plain "HH:MM" string from a native time picker (never
// AI-inferred, per this repo's own standing rule) -- when set, it's what
// sorts this engagement into the real chronological plan timeline
// (planAddonReadiness.js's buildPlanTimeline). note doubles as this
// entry's short display label (plan_label) now, not just text folded
// into raw_text for the business -- e.g. "Ride home" distinguishing a
// second Transportation add-on from the first.
export async function createPlanAddonRequest(parentRequestId, addonType, note = null, planTime = null) {
  const { data, error } = await supabase.rpc('create_plan_addon_request', {
    parent_request_id_param: parentRequestId,
    addon_type_param: addonType,
    note_param: note,
    plan_time_param: planTime,
  });
  if (error) throw new Error(error.message);
  return { requestId: data.requestId, addonType: data.addonType, category: data.category, notifiedCount: data.notifiedCount };
}

// Freely retime/relabel any of the caller's own requests within a plan
// (the primary included) after the fact -- e.g. correcting a time, or
// giving the primary itself a label once accepted. clearLabel lets the
// caller explicitly blank plan_label (distinct from "leave it as-is,"
// which omitting planLabel entirely already does server-side).
export async function setPlanItemTime(requestId, planTime = null, planLabel = null, clearLabel = false) {
  const { data, error } = await supabase.rpc('set_plan_item_time', {
    request_id_param: requestId,
    plan_time_param: planTime,
    plan_label_param: planLabel,
    clear_label: clearLabel,
  });
  if (error) throw new Error(error.message);
  return { requestId: data.requestId, planTime: data.planTime, planLabel: data.planLabel };
}

// RLS already scopes both business_requests and business_request_offers
// to their real owner (the requester), so a plain nested-embed select
// works here exactly like getBusinessRequestWithOffers's own primary-
// request read -- no new RPC needed for a read the owner is already
// entitled to. Returns every add-on ever attempted for this plan
// (including cancelled/expired ones) -- buildPlanTimeline
// (planAddonReadiness.js, Item 81) filters out the cancelled ones itself
// when rendering the real chronological timeline, so a retry's own
// audit trail still stays in the DB without lingering as a ghost row.
// Item 88 (CLAUDE.md, "Let multiple people organize the same occasion"):
// resolves a business_request id (the primary or any of its add-ons -- the
// RPC itself figures out which plan is behind it) to the real host + real
// co-organizer list. Throws for anyone who isn't the host or an already-
// added organizer -- callers treat that as "no organizer panel to show,"
// never a hard error banner, since plenty of legitimate viewers of this
// screen (a match participant, a gathering-interest-approved attendee)
// simply aren't part of the plan's organizing group.
export async function getPlanOrganizers(requestId) {
  const { data, error } = await supabase.rpc('get_plan_organizers', { business_request_id_param: requestId });
  if (error) throw new Error(error.message);
  return data;
}

// Host-only -- adds a real connected friend/match as a co-organizer of the
// plan behind this request. They gain shared authority (view the plan,
// add/manage add-ons, invite people, retime plan items) but never the
// host's own final-decision powers (accept an offer, cancel the plan,
// add/remove other organizers) -- same "one real final decider" guardrail
// Item 66 already locked for the group-vote phase.
export async function addPlanOrganizer(requestId, friendUserId) {
  const { data, error } = await supabase.rpc('add_plan_organizer', {
    business_request_id_param: requestId,
    friend_user_id: friendUserId,
  });
  if (error) throw new Error(error.message);
  return data;
}

export async function removePlanOrganizer(requestId, userId) {
  const { error } = await supabase.rpc('remove_plan_organizer', {
    business_request_id_param: requestId,
    user_id_param: userId,
  });
  if (error) throw new Error(error.message);
  return true;
}

export async function getPlanAddons(parentRequestId) {
  const { data, error } = await supabase
    .from('business_requests')
    .select('*, business_request_offers(*, brand_partners(name))')
    .eq('parent_request_id', parentRequestId)
    .order('created_at', { ascending: true });
  if (error) throw new Error(error.message);
  return data ?? [];
}

// Removes an add-on that's still open (cancel_business_request already
// enforces this) so the same type can be retried -- reuses the exact
// generic primitive every other "cancel my own open request" action in
// this app already uses. The old row stays in the table, cancelled, per
// the "replacement creates a new independent engagement rather than
// mutating history" instruction; a subsequent createPlanAddonRequest
// call of the same type is then no longer blocked by the duplicate
// guard.
export async function removePlanAddon(addonRequestId) {
  return cancelBusinessRequest(addonRequestId);
}

export async function completeBusinessReservation(offerId) {
  const { data, error } = await supabase.rpc('complete_business_reservation', { offer_id_param: offerId });
  if (error) throw new Error(error.message);
  return data;
}

// Live-loop instrumentation (2026-09-27): the business marks a confirmed visit as "Didn't show up" once its time has passed.
// Analysis only: nothing about the booking changes and the customer is neither told nor penalized. The server decides the
// visit time (utils/dashboardGlance.js visitHasPassed only decides when to offer the button).
export async function markBusinessNoShow(offerId) {
  const { data, error } = await supabase.rpc('mark_business_no_show', { offer_id_param: offerId });
  if (error) throw new Error(error.message);
  return data;
}

// The owner's own visits already marked as no-shows (offer ids).
export async function getMyBusinessNoShows() {
  const { data, error } = await supabase.rpc('get_my_business_no_shows');
  if (error) throw new Error(error.message);
  return new Set((data ?? []).map((r) => (typeof r === 'string' ? r : Object.values(r)[0])));
}

// Item 50 (CLAUDE.md, "state consistency audit") fix 5: the real "this fell
// through" path once an offer is accepted -- either party may call it. The
// RPC itself refuses once business_payments.status is 'captured'/
// 'authorized' (real money moved); that message surfaces here unchanged,
// no need to duplicate the guard client-side.
export async function cancelBusinessReservation(offerId) {
  const { data, error } = await supabase.rpc('cancel_business_reservation', { offer_id_param: offerId });
  if (error) throw new Error(error.message);
  return data;
}

// Offer System outcome capture (CLAUDE.md, Aug 23 2026): the real, missing
// "did it work?" step at the end of the Request -> Offer -> Commitment ->
// Fulfillment loop. Only the real requester can call this, and only once
// the offer is genuinely 'completed' -- both re-checked server-side, never
// trusted from the client. Private feedback, never shown to the business
// as raw text -- only feeds the aggregate satisfaction/would-repeat
// percentages get_partner_offer_reputation() computes.
export async function submitOfferOutcome(offerId, { satisfactionRating, wouldRepeat, feedbackText = null, matchFit = null } = {}) {
  const { data, error } = await supabase.rpc('submit_offer_outcome', {
    offer_id_param: offerId,
    satisfaction_rating_param: satisfactionRating,
    would_repeat_param: wouldRepeat,
    feedback_text_param: feedbackText,
    match_fit_param: matchFit,
  });
  if (error) throw new Error(error.message);
  resetExperienceFeedbackCache(); // item 35: the new word ranks the next recommendations
  return data;
}

// ---- Business-side (Business Dashboard's "Requests" / Opportunities tab) ----

// RLS already scopes business_request_offers to the caller's own managed
// partner, so no explicit partnerId filter is strictly required for
// security -- passed anyway for query clarity, matching this codebase's
// existing business-query convention elsewhere.
// Gap 3 of the merged gathering/date <-> business UX (see CLAUDE.md's own
// plan): gathering_id/match_id, plus a nested gatherings(title,
// scheduled_at) embed, so a real accepted offer can be named by the
// actual real-world thing it's tied to (gatherings' SELECT RLS has been
// visibility-scoped since item 147; see the RPC note below). Used to build BusinessDashboardScreen's "Upcoming Nearby
// Visits" card -- naming the specific gathering/date, not a generic
// accepted-offer row. price_level/party_type were added for Phase 3 (see
// CLAUDE.md's own plan) -- a real, gathering-sourced signal for the
// deterministic offer-recommendation ranking, only ever present for a
// gathering-sourced request.
// Item 69 (CLAUDE.md): "Businesses shouldn't need to know the person's
// identity." Routed through a SECURITY DEFINER RPC (get_business_
// opportunities, 20261029_business_request_privacy_boundary.sql) instead
// of a direct embedded table read -- its column list is fixed in the
// function body, so requester_id can never leave it no matter what a
// client asks for, and a linked gathering's real title never comes back
// at all (only its non-identity interest_tag) -- a real DB-authorization
// guarantee, not a client-side choice not to request those fields. The
// RPC's own jsonb shape mirrors the old embedded-select shape exactly (a
// flat offer row plus nested business_requests/business_reservations
// objects), so every existing renderer/scorer in BusinessDashboardScreen.js
// needed no changes beyond reading the new, honestly-scoped
// business_requests.requester_display_name field (null pre-acceptance,
// and for any dating-sourced request; the primary requester's real name
// once this specific offer is a genuine accepted/completed reservation).
export async function getBusinessOpportunities(partnerId) {
  const { data, error } = await supabase.rpc('get_business_opportunities', { partner_id_param: partnerId });
  if (error) throw new Error(error.message);
  return data ?? [];
}

export async function submitBusinessOfferResponse(requestId, { offerType, offerDescription, offerPrice = null, proposedTime = null, proposedTimeAlt = null, proposedPartySizeAlt = null, experienceId = null, mediaPath = null, mediaType = null, offerTitle = null, includedItems = [], priceIsPerPerson = false , discountPct = null}) {
  const { data, error } = await supabase.rpc('submit_business_offer', {
    request_id_param: requestId,
    offer_type_param: offerType,
    offer_description_param: offerDescription,
    offer_price_param: offerPrice,
    proposed_time_param: proposedTime,
    proposed_time_alt_param: proposedTimeAlt,
    proposed_party_size_alt_param: proposedTimeAlt ? proposedPartySizeAlt : null, // item 119b
    experience_id_param: experienceId,
    media_path_param: mediaPath,
    media_type_param: mediaType,
    offer_title_param: offerTitle,
    included_items_param: includedItems,
    price_is_per_person_param: priceIsPerPerson,
    discount_pct_param: discountPct,
  });
  if (error) throw new Error(error.message);
  return data;
}

// Decision 6, Phase 3 -- the real content-screening path for an offer
// response to a specific customer request, upgrading the pre-existing
// generic checkTextModeration() check to real policy classification, per
// the locked design's own instruction. partnerId is required here (unlike
// submitBusinessOfferResponse() above, whose underlying RPC derives
// ownership internally from request_id_param) since the Edge Function's
// top-level ownership gate needs it explicitly for every target_type.
export async function submitBusinessOfferResponseForScreening(partnerId, requestId, { offerType, offerDescription, offerPrice = null, proposedTime = null, proposedTimeAlt = null, proposedPartySizeAlt = null, experienceId = null, mediaPath = null, mediaType = null, offerTitle = null, includedItems = [], priceIsPerPerson = false , discountPct = null, framePaths = [], redemptionInstructions = null, creativeId = null, validUntil = null, availableFrom = null, availableUntil = null, queue = false}) {
  const { data: sessionData } = await supabase.auth.getSession();
  const token = sessionData?.session?.access_token;
  if (!token) throw new Error('You need to be signed in to do that.');

  const response = await functionFetch(functionUrl('screen-business-content'), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      partnerId,
      targetType: 'offer_response',
      // Item 83: queue = save the offer and screen it in the background (answers 202 { queued, submissionId }).
      async: queue === true,
      framePaths,
      redemptionInstructions,
      creativeId,
      validUntil,
      availableFrom,
      availableUntil,
      requestId,
      offerType,
      offerDescription,
      offerPrice,
      proposedTime,
      proposedTimeAlt, // item 119: a second time (null = one time)
      proposedPartySizeAlt: proposedTimeAlt ? proposedPartySizeAlt : null, // item 119b: that time for fewer people (null = whole party)
      experienceId,
      mediaPath,
      mediaType,
      offerTitle,
      includedItems,
      priceIsPerPerson,
      discountPct,
    }),
  });

  const result = await response.json();
  if (!response.ok && !result?.riskTier) {
    throw serviceError(response, result, 'Could not send your response right now.');
  }
  return result;
}

// "Business Web as an Operating System" Phase 1 (see CLAUDE.md): a real,
// categorized reason is now required on every decline, distinct from
// business_match_exclusions' own system-computed reason set -- this
// describes a human owner's stated judgment on a real opportunity they
// were shown, not why a request was never shown at all. reason must be
// one of DECLINE_REASON_OPTIONS' own keys; noteParam is only ever
// meaningful (and only ever stored) alongside reason === 'other'.
//
// 20270415: a note goes through Nearby's content check first ({ published, blocked, result }); without a note the decline
// is sent directly. The server never stores an unchecked note.
export async function declineBusinessOpportunity(requestId, reason, note = null, partnerId = null) {
  if (declineNoteNeedsScreening(reason, note)) {
    if (!partnerId) throw new Error('Missing business');
    return callNoteScreening({ partnerId, targetType: 'decline_note', requestId, reason, note: cleanNote(note) }, "Couldn't send that right now.");
  }
  const { data, error } = await supabase.rpc('decline_business_offer', {
    request_id_param: requestId,
    reason_param: reason,
    note_param: reason === 'other' ? cleanNote(note) : null,
  });
  if (error) throw new Error(error.message);
  return { published: true, blocked: false, result: data };
}

// The real, curated decline-reason vocabulary -- a human owner's own
// stated judgment, never repurposing business_match_exclusions' own
// system-computed reason set. Shared so the reason picker and the
// "What You've Declined" insight card can never drift onto two
// different label sets for the same six real values.
export const DECLINE_REASON_OPTIONS = [
  { key: 'too_far', label: 'Too far' },
  { key: 'too_busy_right_now', label: 'Too busy right now' },
  { key: 'cant_accommodate_group_size', label: "Can't fit that group size" },
  { key: 'outside_our_hours', label: 'Outside our hours' },
  { key: 'not_a_fit_for_us', label: 'Not a fit for us' },
  { key: 'other', label: 'Other' },
];

// Business Web as an Operating System, Phase 2: the real day-of-week
// vocabulary for a Fulfillment Policy's active_days -- matches Postgres's
// own extract(dow from date) convention (0=Sunday ... 6=Saturday), the
// exact values business_fulfillment_policies.active_days is CHECK-
// constrained to. Multi-select; an empty selection is client-side shorthand
// for "every day," saved as a real null (never an empty array), matching
// this table's own established "absent means every day" convention.
export const DAY_OF_WEEK_OPTIONS = [
  { key: 0, label: 'Su' },
  { key: 1, label: 'Mo' },
  { key: 2, label: 'Tu' },
  { key: 3, label: 'We' },
  { key: 4, label: 'Th' },
  { key: 5, label: 'Fr' },
  { key: 6, label: 'Sa' },
];

// Real, owner-only, aggregated counts of the caller's own declines,
// grouped by real reason over a recent window -- never fed back into
// matching automatically (CLAUDE.md's own locked Decision 2: a real,
// disclosed rule against silently self-adjusting ranking behavior).
export async function getPartnerDeclinePatterns(partnerId, daysBack = 30) {
  const { data, error } = await supabase.rpc('get_partner_decline_patterns', {
    partner_id_param: partnerId,
    days_back_param: daysBack,
  });
  if (error) throw new Error(error.message);
  return data ?? [];
}

// ---- Tier 2 of the Intent Layer resolver ----
// "Do any of my accepted friends/matches have an open business_requests
// row with an overlapping category/date right now" -- see the Tier 2
// retrofit migration (20260814_business_fulfillment_tier2.sql) for why
// this is a narrow SECURITY DEFINER RPC rather than a broadened SELECT
// policy on business_requests itself. Takes a real date *range*
// (dateStart/dateEnd), not a single exact date -- see
// 20260814_business_fulfillment_tier2_weekend_range.sql, which closed a
// real "weekend" meant two different things depending on which resolver
// branch you asked bug (PRODUCT_AUDIT/INTENT_LAYER_UX_WALKTHROUGH_
// 2026-08-14.md, finding 2). dateEnd defaults to dateStart server-side
// when omitted, so a single-day caller can still pass just dateStart.
// Previously each row also carried match_id; removed:
// Item 93 (owner, 2026-10-15; migration 20270307): accepted friends who
// opted in (intent_visibility = 'friends', OFF by default) only, never
// dating matches; structured facts only (category, date, party size) --
// no raw_text, no match_id.
export async function getConnectedOpenBusinessRequests({ category = null, dateStart = null, dateEnd = null } = {}) {
  const { data, error } = await supabase.rpc('get_connected_open_business_requests', {
    category_param: category,
    date_start_param: dateStart,
    date_end_param: dateEnd,
  });
  if (error) throw new Error(error.message);
  return data ?? [];
}

// ---- Phase 4: proactive business availability ----
// A business posts real, time-boxed availability ("4 empty seats
// tonight") and it's immediately matched against every currently-open
// business_requests row server-side -- no separate "browse availability"
// screen was built, since the match happens automatically and the
// consumer just sees a real offer show up on BusinessRequestDetailScreen,
// same as if a business had responded manually.
export async function postBusinessAvailability({ category = null, title, description = null, offerType = null, price = null, capacity = null, startsAt, endsAt, radiusMiles = 15 , discountPct = null}) {
  const { data, error } = await supabase.rpc('post_business_availability', {
    category_param: category,
    title_param: title,
    description_param: description,
    offer_type_param: offerType,
    price_param: price,
    capacity_param: capacity,
    starts_at_param: startsAt,
    ends_at_param: endsAt,
    radius_miles_param: radiusMiles,
    discount_pct_param: discountPct,
  });
  if (error) throw new Error(error.message);
  return { availabilityId: data.availabilityId, matchedCount: data.matchedCount };
}

// Decision 6, Phase 3 (CLAUDE.md's Aug 27 2026 plan) -- the real content-
// screening path for availability postings. Deliberately does NOT compute
// starts_at/ends_at client-side the way postBusinessAvailability() above
// does -- durationHours (null meaning "rest of today") is sent instead,
// and the Edge Function computes the real window at the actual moment of
// publish, whether that's this call's own LOW-tier path or a later admin
// approval -- avoids ever baking a submission-time window that would go
// stale during a MEDIUM/UNCERTAIN hold.
export async function submitBusinessAvailabilityForScreening(partnerId, { category = null, title, description = null, offerType = null, price = null, capacity = null, durationHours = null, radiusMiles = 15, bundleOccasion = null, bundleComponents = [] , discountPct = null, startsAt = null, endsAt = null}) {
  const { data: sessionData } = await supabase.auth.getSession();
  const token = sessionData?.session?.access_token;
  if (!token) throw new Error('You need to be signed in to do that.');

  const response = await functionFetch(functionUrl('screen-business-content'), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      partnerId,
      targetType: 'availability',
      category,
      title,
      description,
      offerType,
      price,
      capacity,
      durationHours,
      radiusMiles,
      bundleOccasion,
      bundleComponents,
      discountPct,
      startsAt,
      endsAt,
    }),
  });

  const result = await response.json();
  if (!response.ok && !result?.riskTier) {
    throw serviceError(response, result, 'Could not post your availability right now.');
  }
  return result;
}

export async function cancelBusinessAvailability(availabilityId) {
  const { data, error } = await supabase.rpc('cancel_business_availability', { availability_id_param: availabilityId });
  if (error) throw new Error(error.message);
  return data;
}

export async function getMyBusinessAvailability(partnerId) {
  const { data, error } = await supabase.rpc('get_my_business_availability', { partner_id_param: partnerId });
  if (error) throw new Error(error.message);
  return data ?? [];
}

// "The Offer System" Phase 2 (see CLAUDE.md's own plan, Gap 2): a real,
// standing, owner-configured fulfillment policy -- set once, governs
// every future matching request automatically, unlike a one-time
// business_availability posting. business_fulfillment_policies has
// owner-only SELECT RLS (same shape as business_reservations/
// business_payments), so a plain client select is enough for the read
// side -- no getter RPC needed, matching that established convention.
// Writes always go through upsert_business_fulfillment_policy().
export async function getMyBusinessFulfillmentPolicy(partnerId) {
  const { data, error } = await supabase
    .from('business_fulfillment_policies')
    .select('*')
    .eq('partner_id', partnerId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data;
}

export async function upsertBusinessFulfillmentPolicy(partnerId, {
  partySizeMin = null,
  partySizeMax = null,
  activeHoursStart = null,
  activeHoursEnd = null,
  minSpendPerPerson = null,
  maxDiscountPct = null,
  autoAcceptPartySizeMax = null,
  depositAmount = null,
  cancellationWindowHours = null,
  active = true,
  weatherDependent = false,
  // Phase 2: Business Web as an Operating System. null (unset) means
  // "every day," matching this schema's own established convention for
  // every other nullable bound on this table -- never coalesced to a
  // default here, since null is itself the real, meaningful value.
  activeDays = null,
}) {
  const { data, error } = await supabase.rpc('upsert_business_fulfillment_policy', {
    partner_id_param: partnerId,
    party_size_min_param: partySizeMin,
    party_size_max_param: partySizeMax,
    active_hours_start_param: activeHoursStart,
    active_hours_end_param: activeHoursEnd,
    min_spend_per_person_param: minSpendPerPerson,
    max_discount_pct_param: maxDiscountPct,
    auto_accept_party_size_max_param: autoAcceptPartySizeMax,
    deposit_amount_param: depositAmount,
    cancellation_window_hours_param: cancellationWindowHours,
    active_param: active,
    weather_dependent_param: weatherDependent,
    active_days_param: activeDays,
  });
  if (error) throw new Error(error.message);
  return data;
}

// ---- Intent Layer resolver integration fix (see
// PRODUCT_AUDIT/INTENT_LAYER_INTEGRATION_AUDIT_2026-08-14.md) ----
// Read-only search over already-posted standing availability, so the Home
// resolver can treat live business supply as a real, scored candidate
// instead of a dead-end fallback only reached when everything else is
// empty. business_availability has owner-only SELECT RLS, so this goes
// through the same narrow "RPC scoped to exactly what's needed" shape as
// getConnectedOpenBusinessRequests above, not a broadened SELECT policy.
// Universal Signal Remediation Pass, P0 item 2 (CLAUDE.md, Aug 28 2026):
// partySize is a real hard feasibility constraint now, not just a display
// value -- the RPC itself excludes any posting whose real remaining
// capacity can't fit the requester's own real party size, and returns
// that real remaining_capacity so a caller can show it honestly (never
// guessed or displayed as if unlimited).
// A search with no coordinates asks the server for availability anywhere -- never what "where I am"
// means. Callers that don't have a position to hand get the shared one (passive, never prompts).
async function coordsOrShared(lat, lng) {
  if (lat != null && lng != null) return { latitude: lat, longitude: lng };
  const l = await getUserLocation({ ask: false });
  return l ? { latitude: l.coords.latitude, longitude: l.coords.longitude } : { latitude: null, longitude: null };
}

export async function searchActiveBusinessAvailability({ category = null, latitude: lat = null, longitude: lng = null, radiusMiles = 15, partySize = null } = {}) {
  const { latitude, longitude } = await coordsOrShared(lat, lng);
  const { data, error } = await supabase.rpc('search_active_business_availability', {
    category_param: category,
    latitude_param: latitude,
    longitude_param: longitude,
    radius_miles_param: radiusMiles,
    party_size_param: partySize,
  });
  if (error) throw new Error(error.message);
  return data ?? [];
}

// Real supply, one tier weaker than the above: a business's own standing
// Offer System fulfillment policy (CLAUDE.md, Aug 23 2026 decision) rather
// than a manually-posted live availability slot. business_fulfillment_policies
// has the same owner-only SELECT RLS as business_availability, so this is
// the same narrow read-only RPC shape, not a broadened policy. Callers must
// rank/label this below a confirmed business_availability match -- never
// "Available," always "may be available."
// Item 49 (CLAUDE.md, "don't notify users about things they can't actually
// act on"): looks up ONE business_availability posting by id, for a
// recommended_business_availability push tap to land on the specific
// matched posting (see notifications.js's routeNotificationTap) instead of
// a generic browse tab. Backed by get_business_availability_by_id(), a
// narrow SECURITY DEFINER RPC (business_availability itself has owner-only
// SELECT RLS) filtered to status='active' and ends_at > now() -- a stale
// notification tapped after the slot's already gone returns null, an
// honest empty state, never dead inventory presented as live.
export async function getBusinessAvailabilityById(availabilityId) {
  const { data, error } = await supabase.rpc('get_business_availability_by_id', {
    availability_id_param: availabilityId,
  });
  if (error) throw new Error(error.message);
  return data?.[0] ?? null;
}

// "Anniversaries could work the same way" follow-up (CLAUDE.md, direct user
// request): two real, already-captured personalization signals for
// resolveBusinessAvailability() (intentResolver.js) to score against --
// which businesses the caller has explicitly followed (business_followers,
// the same real relationship the "+Follow" button on BusinessProfileScreen
// already writes) and which businesses the caller has actually transacted
// with before (a real past business_request_offers row of theirs at status
// accepted/completed -- genuine repeat-visit affinity, not a browse/view).
// Both queries are scoped to the caller's own rows by RLS (business_followers'
// own user_id policy; business_request_offers' "Requesters can view offers
// on their own requests" policy via the business_requests join). Best-effort:
// an unauthenticated caller or either query failing returns empty sets
// rather than throwing -- this personalizes ranking, it never gates it.
export async function getMyBusinessAffinitySignals() {
  const { data: sessionData } = await supabase.auth.getSession();
  const myId = sessionData?.session?.user?.id;
  if (!myId) return { followedPartnerIds: new Set(), pastPartnerIds: new Set(), declaredInterests: [] };

  const [followedResult, pastResult, interestsResult] = await Promise.allSettled([
    supabase.from('business_followers').select('brand_partner_id').eq('user_id', myId),
    supabase
      .from('business_request_offers')
      .select('partner_id, status, business_requests!inner(requester_id)')
      .eq('business_requests.requester_id', myId)
      .in('status', ['accepted', 'completed']),
    supabase.from('profiles').select('interests').eq('id', myId).single(),
  ]);
  // The person's own declared interests, for the hobby -> business-attribute ranking lift (hobbyRelations.js).
  const declaredInterests = interestsResult.status === 'fulfilled' ? (interestsResult.value.data?.interests ?? []) : [];

  const followedPartnerIds = new Set(
    followedResult.status === 'fulfilled' ? (followedResult.value.data ?? []).map((r) => r.brand_partner_id) : []
  );
  const pastPartnerIds = new Set(
    pastResult.status === 'fulfilled' ? (pastResult.value.data ?? []).map((r) => r.partner_id) : []
  );
  return { followedPartnerIds, pastPartnerIds, declaredInterests };
}

// "Occasions we offer" (20270102): businesses near the caller that explicitly offer this occasion,
// whether or not they have a package or a live posting.
export async function searchOccasionOfferingBusinesses({ occasion, latitude: lat = null, longitude: lng = null, radiusMiles = 15 } = {}) {
  if (!occasion) return [];
  const { latitude, longitude } = await coordsOrShared(lat, lng);
  const { data, error } = await supabase.rpc('search_occasion_offering_businesses', {
    occasion_param: occasion,
    latitude_param: latitude,
    longitude_param: longitude,
    radius_miles_param: radiusMiles,
  });
  if (error) throw new Error(error.message);
  return data ?? [];
}

export async function searchPolicyOnlyBusinesses({ latitude: lat = null, longitude: lng = null, radiusMiles = 15, partySize = null } = {}) {
  const { latitude, longitude } = await coordsOrShared(lat, lng);
  const { data, error } = await supabase.rpc('search_policy_only_businesses', {
    latitude_param: latitude,
    longitude_param: longitude,
    radius_miles_param: radiusMiles,
    party_size_param: partySize,
  });
  if (error) throw new Error(error.message);
  return data ?? [];
}

// ---- 10/10 roadmap Part 5: business marketplace reliability (see
// CLAUDE.md's "10/10 roadmap" plan) ----
// Both real, public-safe aggregates over a partner's own past
// business_request_offers rows -- null/zero for a partner with no history
// yet, never a fabricated "usually fast!" placeholder.
// ---- Nearby 2.0 vision, partial build (see CLAUDE.md's "Nearby 2.0
// Vision" doc + the Aug 15 2026 "Nearby 2.0 partial build" plan) ----
// Layer 3, "Group intent": the caller's accepted friends who opted in
// (item 93: never matches; same rule getConnectedOpenBusinessRequests uses), rolled up to "N people I know are independently looking
// for the same kind of thing" -- real counts only, empty array (not a
// fabricated zero-state) when nothing crosses the real 2+ threshold.
export async function getMyGroupIntentSignals() {
  const { data, error } = await supabase.rpc('get_my_group_intent_signals');
  if (error) throw new Error(error.message);
  return data ?? [];
}

// Layer 1, "Aggregated demand -> business opportunities": real open
// business_requests within this business's own real fan-out reach,
// grouped by category. Owner-only server-side (returns empty for a
// non-owner rather than erroring, same convention as every other
// business-facing RPC here) -- honestly near-zero until real request
// volume exists nearby, never padded.
export async function getAggregatedDemandForPartner(partnerId) {
  const { data, error } = await supabase.rpc('get_aggregated_demand_for_partner', { partner_id_param: partnerId });
  if (error) throw new Error(error.message);
  return data ?? [];
}

// "Demand near you" card: privacy-floored (>= min_people distinct people), explicit demand only
// (business requests + intent searches), owner-only server-side. Returns
// { min_people, window_days, signals: [] } -- an empty list is the honest "not enough yet" state.
export async function getPartnerDemandSignals(partnerId) {
  const { data, error } = await supabase.rpc('get_partner_demand_signals', { partner_id_param: partnerId });
  if (error) throw new Error(error.message);
  return data ?? { signals: [] };
}

// Item 79 (CLAUDE.md, "businesses get a new demand signal"): the
// occasion-primary sibling of getAggregatedDemandForPartner() above --
// same real geo-scoped rollup, grouped by occasion instead of category
// ("8 groups are looking for graduation celebrations," never a fabricated
// count). Owner-only server-side, same convention as every other
// business-facing RPC here.
export async function getOccasionDemandForPartner(partnerId) {
  const { data, error } = await supabase.rpc('get_occasion_demand_for_partner', { partner_id_param: partnerId });
  if (error) throw new Error(error.message);
  return data ?? [];
}

export async function getPartnerAvgResponseTime(partnerId) {
  const { data, error } = await supabase.rpc('get_partner_avg_response_time', { partner_id_param: partnerId });
  if (error) throw new Error(error.message);
  return data?.[0] ?? null;
}

// Need asks (item 162): the "Our pick" reliability record for several businesses at once. A failed lookup for one business is
// simply absent (neutral), never an error for the whole ask.
export async function getPartnerReputations(partnerIds) {
  const ids = [...new Set((partnerIds ?? []).filter(Boolean))].slice(0, 30);
  const rows = await Promise.all(ids.map((id) => getPartnerOfferReputation(id).then((r) => [id, r], () => [id, null])));
  return new Map(rows.filter(([, r]) => r));
}

export async function getPartnerOfferReputation(partnerId) {
  const { data, error } = await supabase.rpc('get_partner_offer_reputation', { partner_id_param: partnerId });
  if (error) throw new Error(error.message);
  return data?.[0] ?? null;
}

// Owner-only aggregate of the consumer's optional "Good match?" answer. Null until >= 5 distinct people
// have answered (the server withholds it); percentages only, never a per-person answer.
export async function getPartnerMatchFit(partnerId) {
  const { data, error } = await supabase.rpc('get_partner_match_fit', { partner_id_param: partnerId });
  if (error) throw new Error(error.message);
  return data?.[0] ?? null;
}

// Business Intelligence & Opportunity Engine, Phase 4 -- "Learning" (see
// CLAUDE.md's own plan). A real, aggregated-only view over
// business_match_exclusions -- never a raw per-event dump, only counts
// grouped by source/reason over a real recent window. Owner-gated
// server-side; a non-owner call returns an empty array, matching this
// schema's established "just don't show it" posture.
export async function getMissedMatchSummary(partnerId, daysBack = 30) {
  const { data, error } = await supabase.rpc('get_missed_match_summary', {
    partner_id_param: partnerId,
    days_back_param: daysBack,
  });
  if (error) throw new Error(error.message);
  return data ?? [];
}

// The other real half of Phase 4 -- extends get_partner_offer_reputation's
// own exact funnel-stat shape, grouped by the real business_requests
// category this partner actually got opportunities in, gated at the same
// real 5+ minimum sample per category.
export async function getPartnerCategoryOutcomes(partnerId) {
  const { data, error } = await supabase.rpc('get_partner_category_outcomes', { partner_id_param: partnerId });
  if (error) throw new Error(error.message);
  return data ?? [];
}

// "Business Web as an Operating System" Phase 3 -- a real, owner-only
// per-template offer-performance funnel: viewed/accepted/completed counts
// grouped by which real Signature Experience (business_experiences row)
// generated the offer, or by offer type when no template was linked.
// Built entirely over already-tracked data via the new experience_id
// column on business_request_offers -- no new signal invented.
export async function getPartnerOfferPerformance(partnerId) {
  const { data, error } = await supabase.rpc('get_partner_offer_performance', { partner_id_param: partnerId });
  if (error) throw new Error(error.message);
  return data ?? [];
}

// Real, human-readable labels for the fixed exclusion-reason vocabulary --
// shared so the UI never has to re-derive them, and so a business owner
// reading "no_auto_accept" never has to guess what it actually means.
export const MISSED_MATCH_REASON_LABELS = {
  no_auto_accept: {
    label: "Your fulfillment policy doesn't auto-accept any party size yet",
    hint: 'Set an auto-accept party size in your Fulfillment Policy to catch requests like these automatically.',
  },
  party_size_out_of_range: {
    label: 'Party size outside your policy',
    hint: 'Consider raising your auto-accept party size or your policy’s party-size range.',
  },
  hours_mismatch: {
    label: "Requested time was outside your policy's active hours",
    hint: 'Widen your Fulfillment Policy’s active hours if you’re actually open then.',
  },
  category_mismatch: {
    label: "A posting's category didn't match what was asked for",
    hint: 'Post availability under the category people are actually asking for.',
  },
  zero_capacity: {
    label: 'A posting had no remaining capacity',
    hint: 'Post fresh availability once you have real capacity again.',
  },
  insufficient_capacity: {
    label: "A posting's remaining capacity was too small for the party size requested",
    hint: 'Post availability with a real capacity that covers the group sizes you actually get asked about.',
  },
  date_or_time_mismatch: {
    label: "A posting's date/time didn't overlap what was asked for",
    hint: 'Post availability for the real dates/times people are actually asking about.',
  },
  active_days_mismatch: {
    label: "The request's day of the week was outside your policy's active days",
    hint: 'Widen the days your Fulfillment Policy auto-accepts, or leave every day selected if you’re open daily.',
  },
  weather_unfavorable: {
    label: 'Your weather-dependent policy paused itself for real rain/storms',
    hint: 'This only fires when you’ve turned on "Weather-Dependent" and our last hourly check found real rain or storms at your location -- it clears again once conditions improve.',
  },
};

// Real, human-readable labels for the fixed decline-reason vocabulary --
// the "What You've Declined" card's own sibling to MISSED_MATCH_REASON_
// LABELS above. A genuinely different concept: this is a human owner's
// own stated judgment on an opportunity they were shown and reviewed,
// never a system computation of a request that was excluded before the
// business ever saw it.
export const DECLINE_REASON_LABELS = {
  too_far: { label: 'Too far', hint: 'Worth checking whether your fulfillment policy/availability radius is wider than you actually want to travel.' },
  too_busy_right_now: { label: 'Too busy right now', hint: "A real, recurring pattern here might mean it's worth tightening your active hours or auto-accept party size." },
  cant_accommodate_group_size: { label: "Can't fit that group size", hint: 'Consider adjusting your Fulfillment Policy’s party-size range if this keeps coming up.' },
  outside_our_hours: { label: 'Outside our hours', hint: 'If this happens often at a specific time, your posted hours may not match when people are actually asking.' },
  not_a_fit_for_us: { label: 'Not a fit for us', hint: 'A pattern here might point at your category/attributes not matching what tends to get sent your way.' },
  other: { label: 'Other', hint: null },
};

// Shared formatting so BusinessRequestDetailScreen and BusinessProfileScreen
// never drift onto two different renderings of the same underlying
// numbers. Only speaks once there's genuinely enough history to say
// anything honest (5+ past opportunities) -- a 0-of-1 "0% acceptance"
// would read as damning noise, not a real signal, for a partner who has
// simply never gotten an opportunity before.
export function formatPartnerReliabilityLine(reputation, responseTime) {
  if (!reputation || reputation.total_opportunities < 5) return null;
  const parts = [];
  if (responseTime?.median_response_minutes != null && responseTime.response_sample_size >= 3) {
    const mins = Number(responseTime.median_response_minutes);
    parts.push(mins < 60 ? `usually responds in ~${mins} min` : `usually responds in ~${Math.round(mins / 60)}h`);
  }
  if (reputation.acceptance_rate != null) {
    parts.push(`${Math.round(reputation.acceptance_rate)}% of offers accepted`);
  }
  if (reputation.completion_rate != null) {
    parts.push(`${Math.round(reputation.completion_rate)}% completed`);
  }
  // Offer System outcome capture (CLAUDE.md, Aug 23 2026): a real, honest
  // consumer-satisfaction signal, gated on its own small minimum sample
  // (3+ real ratings) since ratings accumulate independently of, and
  // usually slower than, opportunities -- a partner could easily clear
  // the 5-opportunity bar above with zero people having bothered to rate
  // yet, and a 1-of-1 100% would read as false confidence either way.
  if (reputation.rated_count >= 3 && reputation.pct_would_repeat != null) {
    parts.push(`${Math.round(reputation.pct_would_repeat)}% would do this again`);
  }
  return parts.length > 0 ? `⭐ ${parts.join(' · ')}` : null;
}

// Phase 6 of the "build everything" plan (see CLAUDE.md): "Activity as
// ecosystem memory" — the one real, checkable gap that section named was
// that business-side events (a business's own reply, an accepted offer, a
// confirmed reservation) weren't represented as Activity rows the way
// social events already are. Reuses real, already-tracked columns
// (business_request_offers.status/responded_at/accepted_at,
// business_reservations.status/confirmed_at) -- no new signal, no new
// table, and RLS already scopes both tables to the real requester (the
// same "Requesters can view..." policies BusinessRequestDetailScreen
// itself already relies on), so this is a plain client read, no new RPC.
// Deliberately scoped to exactly the three events the plan names, not a
// broader business-activity feed.
export async function getMyBusinessEcosystemActivity(myId) {
  if (!myId) return [];

  const { data: myRequests } = await supabase
    .from('business_requests')
    .select('id, raw_text, category')
    .eq('requester_id', myId);

  const requestIds = (myRequests ?? []).map((r) => r.id);
  if (requestIds.length === 0) return [];

  const requestById = Object.fromEntries((myRequests ?? []).map((r) => [r.id, r]));

  // No status filter here, deliberately -- an offer that's since moved on
  // to 'accepted' or 'completed' still genuinely had a real 'offered'
  // moment (responded_at), and the memory trail should keep showing both
  // real facts (a reply, then later an accept) rather than only the
  // offer's own current status. Each event below is derived from real
  // timestamp presence, not a snapshot of "what status is this row at
  // right now".
  const { data: offers } = await supabase
    .from('business_request_offers')
    .select('id, request_id, offer_type, offer_price, price_is_per_person, offer_title, discount_pct, included_items, status, responded_at, accepted_at, brand_partners(name)')
    .in('request_id', requestIds);

  const events = [];

  for (const offer of offers ?? []) {
    const request = requestById[offer.request_id];
    const partnerName = offer.brand_partners?.name ?? 'A local business';
    if (offer.responded_at) {
      events.push({
        type: 'business_reply',
        key: `business-reply-${offer.id}`,
        timestamp: offer.responded_at,
        raw: { offer, request, partnerName },
      });
    }
    if (offer.accepted_at) {
      events.push({
        type: 'business_offer_accepted',
        key: `business-accepted-${offer.id}`,
        timestamp: offer.accepted_at,
        raw: { offer, request, partnerName },
      });
    }
  }

  const acceptedOfferIds = (offers ?? []).filter((o) => o.accepted_at).map((o) => o.id);
  if (acceptedOfferIds.length > 0) {
    const { data: reservations } = await supabase
      .from('business_reservations')
      .select('id, offer_id, status, confirmed_at')
      .in('offer_id', acceptedOfferIds)
      .eq('status', 'confirmed');

    const offerById = Object.fromEntries((offers ?? []).map((o) => [o.id, o]));
    for (const reservation of reservations ?? []) {
      const offer = offerById[reservation.offer_id];
      if (!offer || !reservation.confirmed_at) continue;
      const request = requestById[offer.request_id];
      events.push({
        type: 'business_reservation_confirmed',
        key: `business-reservation-${reservation.id}`,
        timestamp: reservation.confirmed_at,
        raw: { offer, request, partnerName: offer.brand_partners?.name ?? 'A local business' },
      });
    }
  }

  return events;
}

// "Supply first": how many people nearby have an open request a scheduled window would match.
// Returns { people, floor }; people is null below the privacy floor (demand_min_people(), 5) --
// the database enforces it, callers must treat null as "no count to show", never as zero.
export async function getAvailabilityDemandPreview({ category = null, startsAt, endsAt, capacity = null, radiusMiles = 15 }) {
  const { data, error } = await supabase.rpc('get_availability_demand_preview', {
    category_param: category,
    starts_at_param: startsAt,
    ends_at_param: endsAt,
    capacity_param: capacity,
    radius_miles_param: radiusMiles,
  });
  if (error) throw new Error(error.message);
  return { people: data?.people ?? null, floor: data?.floor ?? 5 };
}

// Item 83: the owner's offers being screened / recently decided.
export async function getMyOfferSubmissions(partnerId) {
  const { data, error } = await supabase.rpc('get_my_offer_submissions', { partner_id_param: partnerId });
  if (error) throw error;
  return data ?? [];
}

export async function dismissOfferSubmission(submissionId) {
  const { error } = await supabase.rpc('dismiss_offer_submission', { submission_id_param: submissionId });
  if (error) throw error;
}

// Re-runs the saved offer's screening ("Try again" after the service could not finish). Nothing is retyped.
export async function retryOfferSubmission(partnerId, submissionId) {
  const { data: sessionData } = await supabase.auth.getSession();
  const token = sessionData?.session?.access_token;
  if (!token) throw new Error('You need to be signed in to do that.');
  const response = await functionFetch(functionUrl('screen-business-content'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ partnerId, targetType: 'offer_response', async: true, retrySubmissionId: submissionId }),
  });
  const result = await response.json();
  if (!response.ok) throw serviceError(response, result, 'Could not retry right now.');
  return result;
}

// Item 150: this month's funnel stage counts (get_partner_offer_funnel, owner-only).
export async function getPartnerOfferFunnel(partnerId) {
  const { data, error } = await supabase.rpc('get_partner_offer_funnel', { partner_id_param: partnerId });
  if (error) throw new Error(error.message);
  return Array.isArray(data) ? data[0] ?? null : data;
}

// Item 85: redemptions and the value of the owner's OWN prices on them (see get_partner_offer_value).
export async function getPartnerOfferValue(partnerId) {
  const { data, error } = await supabase.rpc('get_partner_offer_value', { partner_id_param: partnerId });
  if (error) throw new Error(error.message);
  return Array.isArray(data) ? data[0] ?? null : data;
}

// 20270441: after an admin approves a held business profile edit that carries a new logo, the approved bytes are copied
// from the private upload bucket to the public address (publish-business-logo; admins only, idempotent). Throws on failure
// so the review screen can offer Try Again; the profile change itself is already approved either way.
export async function publishApprovedBusinessLogo(screeningId) {
  const { data: sessionData } = await supabase.auth.getSession();
  const token = sessionData?.session?.access_token;
  if (!token) throw new Error('You need to be signed in to do that.');
  const response = await functionFetch(functionUrl('publish-business-logo'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ screeningId }),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || !result?.ok) {
    throw serviceError(response, result, 'The logo could not be published.');
  }
  return true;
}
