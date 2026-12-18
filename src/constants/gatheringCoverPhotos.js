// Curated cover photos: category -> a real, verified image, used as the
// hero fallback wherever a host hasn't uploaded a real cover_photo_path.
// Not AI-generated (locked decision #2 in the Create 2.0 plan) -- static
// stock imagery, one per category. Every URL here was checked with a real
// HTTP request (200 + image/* content-type) and visually inspected before
// being hardcoded, not guessed -- several initial candidates were dropped
// after visual inspection turned out wrong: two "Dancing" candidates were
// actually a mountain-silhouette yoga pose and a neon sign; a "Cats"
// candidate (sunglasses on a cat) was swapped for a more neutral shot; a
// "Faith & Spirituality" attempt was abandoned entirely after 9 candidates
// (church interior, open Bible, a "JESUS" worship-concert sign, a
// mislabeled yoga-pose silhouette, others) turned out either wrong or
// specific to one religion -- forcing a single-denomination photo onto a
// category meant to span all faiths would be worse than no photo, so it's
// deliberately left unsourced. `Faith & Spirituality` and every other
// category not listed here fall back to the existing icon/color block,
// never a broken or mismatched photo.
// BUNDLED (owner 2026-12-18, Build 90 exception): the 24 images ship inside the app (assets/covers, 1080 px wide, JPEG q72,
// metadata stripped; 4.5 MB as served by Unsplash -> 2.3 MB), so no phone contacts Unsplash to show a cover. Free Unsplash
// License (download, modify, distribute, commercial use, no attribution required); none is an Unsplash+ image. Source ids
// are kept in COVER_PHOTO_SOURCES for the record. A value is an image module (a number): render it with imageSource().
export const CATEGORY_COVER_PHOTOS = {
  Coffee: require('../../assets/covers/coffee.jpg'),
  Foodie: require('../../assets/covers/foodie.jpg'),
  Outdoors: require('../../assets/covers/outdoors.jpg'),
  Sports: require('../../assets/covers/sports.jpg'),
  Gaming: require('../../assets/covers/gaming.jpg'),
  Music: require('../../assets/covers/music.jpg'),
  Volunteering: require('../../assets/covers/volunteering.jpg'),
  Movies: require('../../assets/covers/movies.jpg'),
  Hiking: require('../../assets/covers/hiking.jpg'),
  Yoga: require('../../assets/covers/yoga.jpg'),
  Wine: require('../../assets/covers/wine.jpg'),
  Dancing: require('../../assets/covers/dancing.jpg'),
  Fitness: require('../../assets/covers/fitness.jpg'),
  Travel: require('../../assets/covers/travel.jpg'),
  Reading: require('../../assets/covers/reading.jpg'),
  Art: require('../../assets/covers/art.jpg'),
  Photography: require('../../assets/covers/photography.jpg'),
  Cooking: require('../../assets/covers/cooking.jpg'),
  Dogs: require('../../assets/covers/dogs.jpg'),
  Cats: require('../../assets/covers/cats.jpg'),
  Concerts: require('../../assets/covers/concerts.jpg'),
  Museums: require('../../assets/covers/museums.jpg'),
  Meditation: require('../../assets/covers/meditation.jpg'),
  Running: require('../../assets/covers/running.jpg'),
};

// Unsplash photo ids of the bundled files (https://unsplash.com/photos/<id>), never loaded by the app.
export const COVER_PHOTO_SOURCES = {
  Coffee: 'photo-1495474472287-4d71bcdd2085',
  Foodie: 'photo-1504674900247-0877df9cc836',
  Outdoors: 'photo-1441974231531-c6227db76b6e',
  Sports: 'photo-1461896836934-ffe607ba8211',
  Gaming: 'photo-1493711662062-fa541adb3fc8',
  Music: 'photo-1493225457124-a3eb161ffa5f',
  Volunteering: 'photo-1593113646773-028c64a8f1b8',
  Movies: 'photo-1489599849927-2ee91cede3ba',
  Hiking: 'photo-1551632811-561732d1e306',
  Yoga: 'photo-1544367567-0f2fcb009e0b',
  Wine: 'photo-1510812431401-41d2bd2722f3',
  Dancing: 'photo-1535525153412-5a42439a210d',
  Fitness: 'photo-1571019613454-1cb2f99b2d8b',
  Travel: 'photo-1488646953014-85cb44e25828',
  Reading: 'photo-1512820790803-83ca734da794',
  Art: 'photo-1460661419201-fd4cecdf8a8b',
  Photography: 'photo-1502920917128-1aa500764cbd',
  Cooking: 'photo-1556910103-1c02745aae4d',
  Dogs: 'photo-1543466835-00a7907e9de1',
  Cats: 'photo-1495360010541-f48722b34f7d',
  Concerts: 'photo-1470229722913-7c0e2dbbafd3',
  Museums: 'photo-1554907984-15263bfd63bd',
  Meditation: 'photo-1506126613408-eca07ce68773',
  Running: 'photo-1476480862126-209bfaa8edc8',
};

export function curatedCoverPhotoFor(interestTag) {
  return CATEGORY_COVER_PHOTOS[interestTag] ?? null;
}
