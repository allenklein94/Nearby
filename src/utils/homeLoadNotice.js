import { tr } from '../i18n/translate';
import { joinAnd } from '../i18n/list';
// Global rule 7: a failed load is not an empty result. A screen records which sources threw and turns that into one
// honest line, or null when everything loaded.
// Parts, subject and sentence are read in the person's language (ui.homeParts.loadNotice); English is unchanged.
const HOME_LABELS = { people: 'people', gatherings: 'gatherings', interests: 'interests', interested: 'interested', groupPlans: 'groupPlans', offers: 'offers' };

const ACTIVITY_LABELS = { notices: 'notices', people: 'crossedPaths', businessUpdates: 'businessUpdates', businessActivity: 'businessActivity', friendRequests: 'friendRequests', joinRequests: 'joinRequests', invitations: 'invitations', groupPlanInvites: 'groupPlans' };
// Owner 2026-12-05 (failed reads never shown as nothing; utils/loadParts.js): the same notice on the other multi-part screens.
const FRIENDS_LABELS = { friends: 'friends', pending: 'friendRequests', suggested: 'suggestedFriends' };
const PLANS_LABELS = { interested: 'interested' };
const COMMUNITY_LABELS = { gatherings: 'communityGatherings', members: 'communityMembers', offers: 'communityOffers' };

export function loadNotice(failures, labels, subject) {
  const names = [...new Set(failures ?? [])].map((k) => labels[k]).filter(Boolean).map((k) => tr(`ui.homeParts.loadNotice.part.${k}`));
  if (names.length === 0) return null;
  return tr('ui.homeParts.loadNotice.frame', { subject: tr(`ui.homeParts.loadNotice.subject.${subject}`), list: joinAnd(names) });
}

export const homeLoadNotice = (failures) => loadNotice(failures, HOME_LABELS, 'home');
export const activityLoadNotice = (failures) => loadNotice(failures, ACTIVITY_LABELS, 'activity');
export const friendsLoadNotice = (failures) => loadNotice(failures, FRIENDS_LABELS, 'friends');
export const plansLoadNotice = (failures) => loadNotice(failures, PLANS_LABELS, 'plans');
export const communityLoadNotice = (failures) => loadNotice(failures, COMMUNITY_LABELS, 'community');
// One section that couldn't load (the host's join requests, the invite sheet's friends): "Couldn't load join requests."
export const singleLoadNotice = (part) => tr('ui.homeParts.loadNotice.single', { part: tr(`ui.homeParts.loadNotice.part.${part}`) });
