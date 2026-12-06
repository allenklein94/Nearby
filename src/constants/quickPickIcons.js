import { groupForTag } from './gatheringCategories';
// Ionicons name per canonical interest_tag, used only by HomeScreen's
// Quick Picks chip row — matches the nav bar's own line-icon style instead
// of the mixed-style Unicode emoji QUICK_PROMPTS_BY_PERIOD's `icon` field
// carries (that field stays as-is; it's also read by StartSomethingModal's
// FAB flow, which this pass doesn't touch). Covers all 26 canonical tags
// categoryStyleFor() does, so any real personalized category can still
// resolve to something. Faith & Spirituality deliberately gets a neutral
// icon, not a religious-specific glyph — same reasoning already
// established for that category's cover photo (see gatheringCoverPhotos.js).
// Dating uses a distinct heart glyph from Volunteering's plain heart, so
// the two don't visually collapse into "the same icon" at chip size.
export const QUICK_PICK_ICON_BY_CATEGORY = {
  Travel: 'airplane-outline',
  Coffee: 'cafe-outline',
  Hiking: 'trail-sign-outline',
  Music: 'musical-notes-outline',
  Movies: 'film-outline',
  Foodie: 'restaurant-outline',
  Fitness: 'barbell-outline',
  Reading: 'book-outline',
  Art: 'color-palette-outline',
  Gaming: 'game-controller-outline',
  Photography: 'camera-outline',
  Yoga: 'body-outline',
  Dancing: 'disc-outline',
  Cooking: 'flame-outline',
  Wine: 'wine-outline',
  Dogs: 'paw-outline',
  Cats: 'paw-outline',
  Outdoors: 'leaf-outline',
  Sports: 'football-outline',
  Concerts: 'mic-outline',
  Museums: 'library-outline',
  Volunteering: 'heart-outline',
  Meditation: 'flower-outline',
  Running: 'walk-outline',
  'Faith & Spirituality': 'sparkles-outline',
  Dating: 'heart-circle-outline',
  // D7 Option B (owner 2026-12-06): every category in CATEGORY_STYLES gets a real icon (the larger tile made the
  // generic star fallback obvious), plus Live Music (a common declared interest).
  Brunch: 'cafe-outline',
  Bakeries: 'storefront-outline',
  'Bars & Lounges': 'wine-outline',
  Breweries: 'beer-outline',
  'Food Trucks': 'bus-outline',
  'Happy Hour': 'beer-outline',
  Pickleball: 'tennisball-outline',
  Padel: 'tennisball-outline',
  Tennis: 'tennisball-outline',
  Cycling: 'bicycle-outline',
  Swimming: 'water-outline',
  Climbing: 'trending-up-outline',
  Golf: 'golf-outline',
  Bowling: 'ellipse-outline',
  'Mini Golf': 'golf-outline',
  Karaoke: 'mic-circle-outline',
  Comedy: 'happy-outline',
  Trivia: 'help-circle-outline',
  Nightlife: 'moon-outline',
  'Speed Dating': 'timer-outline',
  'Singles Events': 'heart-half-outline',
  'Group Hangouts': 'people-outline',
  Crafts: 'cut-outline',
  Workshops: 'construct-outline',
  Lectures: 'school-outline',
  'Farmers Markets': 'basket-outline',
  'Thrift & Vintage': 'shirt-outline',
  'Spa Day': 'sparkles-outline',
  'Self-Care': 'leaf-outline',
  'Family Playdate': 'people-circle-outline',
  'Kids Activity': 'balloon-outline',
  Camping: 'bonfire-outline',
  Fishing: 'fish-outline',
  Kayaking: 'boat-outline',
  'Dog Meetup': 'paw-outline',
  Networking: 'briefcase-outline',
  Coworking: 'laptop-outline',
  Fundraiser: 'ribbon-outline',
  'Day Trip': 'map-outline',
  'Weekend Getaway': 'bag-handle-outline',
  Staycation: 'bed-outline',
  'Road Trip': 'car-outline',
  'Cooking Class': 'flame-outline',
  'Study Group': 'book-outline',
  'Language Exchange': 'chatbubbles-outline',
  'Tech Meetup': 'hardware-chip-outline',
  Zoos: 'paw-outline',
  Aquariums: 'fish-outline',
  Landmarks: 'flag-outline',
  'Amusement Park': 'rocket-outline',
  Sightseeing: 'binoculars-outline',
  'Live Music': 'musical-note-outline',
};

// Any other tag falls back to its category group's icon, never a generic star when a group is known.
export const QUICK_PICK_ICON_BY_GROUP = {
  food_drink: 'restaurant-outline', activities_recreation: 'bicycle-outline', sports_fitness: 'barbell-outline',
  entertainment_nightlife: 'musical-notes-outline', dating_social: 'heart-outline', arts_culture_learning: 'color-palette-outline',
  shopping: 'bag-outline', wellness_beauty: 'sparkles-outline', family_kids: 'people-outline', outdoors_nature: 'leaf-outline',
  pets: 'paw-outline', home_local_services: 'home-outline', auto_transportation: 'car-outline',
  business_networking: 'briefcase-outline', community_volunteering: 'heart-outline', travel_experiences: 'airplane-outline',
  health_personal_care: 'medkit-outline', education_classes: 'school-outline', attractions_things_to_see: 'ticket-outline',
};

const DEFAULT_ICON = 'star-outline';

export function iconNameForCategory(tag) {
  return QUICK_PICK_ICON_BY_CATEGORY[tag] || QUICK_PICK_ICON_BY_GROUP[groupForTag(tag)?.key] || DEFAULT_ICON;
}

// Icon lookup for Create's own option tiles (CreateHubScreen's grid,
// StartSomethingModal's FAB flow, and the Dinner sub-grid inside it) —
// these items carry a real interest_tag `category` most of the time, so
// this defers to iconNameForCategory() above whenever one's present, and
// only falls back to a label keyed lookup for the handful of options that
// don't have one (the catch-all "Something Else" tile, and the Dinner
// sub-grid's cuisine leaves, which are one level more specific than any
// canonical interest_tag).
const SUB_OPTION_ICON_BY_LABEL = {
  Pizza: 'pizza-outline',
  Mexican: 'restaurant-outline',
  Sushi: 'restaurant-outline',
  Burgers: 'fast-food-outline',
  Healthy: 'nutrition-outline',
  Italian: 'restaurant-outline',
  "Doesn't matter": 'shuffle-outline',
};

export function iconNameForOption(item) {
  if (item.category) return iconNameForCategory(item.category);
  if (item.label === 'Something Else') return 'ellipsis-horizontal-outline';
  return SUB_OPTION_ICON_BY_LABEL[item.label] || DEFAULT_ICON;
}
