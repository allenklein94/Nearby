// Owner items 175-181 (2026-10-03, LOCKED): needs move from whole groups to individually approved service TAGS in the
// item-168 migration. These cases must give the same answer before and after that change: the ask resolves to its final
// canonical TAG first, and the need check reads that tag, never only the parent group. Runs the real deterministic
// resolver (no AI) and the real classifier input the intent resolver receives (toClassification(...).category).
import { resolveAsk, toClassification } from './askResolver';
import { askKind } from './needAsk';

const classify = (text) => toClassification(resolveAsk(text, null));

describe('need decisions survive the group -> per-tag need migration', () => {
  it.each([
    ['I need a tire changed today', 'Tires'],
    ['I need to get a tire changed today', 'Tires'],
    ['I need an oil change', 'Oil Change'],
    ['I need a plumber', 'Plumbing'],
    ['I need a haircut', 'Barbers'],
    ['I need CPR certification', 'Certifications'],
    ['I need to get CPR certified', 'Certifications'],
    // Item 184: the three need-capable Business & Networking categories, with task framing
    ['I need a coworking space', 'Coworking'],
    ['I need help with my finances', 'Finance'],
  ])('"%s" resolves to %s and is a NEED', (text, tag) => {
    const c = classify(text);
    expect(c.category).toBe(tag);
    expect(askKind({ category: c.category, rawText: text })).toBe('need');
  });

  it.each([
    ["what's fun tonight"],
    ["my car won't start"],
    ['car wash near me'],
    ['plumbers near me'],
    ['my AC is broken'],
    // Item 182: Education & Classes is per-tag already; a class is something people choose to do, so "need" alone
    // never makes it a need (an intentional change from the old group-level NEED).
    ['find a cooking class'],
    ['I need a cooking class'],
    ['I need dance classes'],
    // Item 184: Business & Networking is per-tag; events never inherit NEED from the parent group
    ['find a networking event tonight'],
    ['looking for a conference'],
    ['I need to find a networking event'],
    ['find a career event'],
    ['entrepreneurship meetup this week'],
    // ...and the three service categories still need task framing
    ['coworking near me'],
    ['real estate'],
  ])('"%s" is a WANT', (text) => {
    const c = classify(text);
    expect(askKind({ category: c.category, rawText: text })).toBe('want');
  });

  // Item 182 (owner, LOCKED): ambiguous words stay unmapped, never guessed.
  it.each([['business class'], ['training']])('"%s" maps to no category', (text) => {
    expect(classify(text).category).toBeNull();
  });

  // The former placeholders (documented 2026-11-29): item 168 is live, so these now run for real.
  it.each([
    ['I need a tow truck', 'Towing'],
    ['I need a dog walker', 'Dog Walking'],
    ['I need pet sitting', 'Pet Sitting'],
    ['I need to get pet food', 'Pet Stores'],
    ['I need a hotel tonight', 'Hotels'],
    ['I need an accountant', 'Finance'],
    ['I need a realtor', 'Real Estate'],
    ['I need a tutor for my son', 'Tutoring'],
  ])('(item 168 wording) "%s" resolves to %s and is a NEED', (text, tag) => {
    const c = classify(text);
    expect(c.category).toBe(tag);
    expect(askKind({ category: c.category, rawText: text })).toBe('need');
  });
  it.each([
    ['dog parks', 'Dogs'], ['pet events', 'Pet Events'], ['family resorts', 'Family Resorts'], ['harbor cruises', 'Boat Tours'],
    ['campsite tonight', 'Camping'], ['seminar', 'Professional Events'], ['trade show', 'Professional Events'],
    ['career fair', 'Career Events'], ['co-working', 'Coworking'],
  ])('(item 168 wording) "%s" resolves to %s and stays a WANT', (text, tag) => {
    const c = classify(text);
    expect(c.category).toBe(tag);
    expect(askKind({ category: c.category, rawText: text })).toBe('want');
  });
  // Taxonomy-miss process (2026-11-29): "ac" alone is too short to match inside a sentence (2-letter phrases only match a
  // whole query), so the HVAC row carries "my ac" / "the ac" / "ac unit". Need still needs task framing in the words (locked
  // rule): "my ac is broken" is HVAC but stays a want.
  it.each([['fix my AC'], ['repair the AC']])('"%s" resolves to HVAC and is a NEED', (text) => {
    const c = classify(text);
    expect(c.category).toBe('HVAC');
    expect(askKind({ category: c.category, rawText: text })).toBe('need');
  });
  it('"my ac is broken" resolves to HVAC (no task word, so not a need)', () => {
    expect(classify('my ac is broken').category).toBe('HVAC');
  });
  it.each([['back to the academy'], ['accent wall ideas'], ['jazz in the park']])('"%s" never reads as HVAC', (text) => {
    expect(classify(text).category).not.toBe('HVAC');
  });
});

// Item 184 (owner, LOCKED): only the resolved tag decides; the bare Business & Networking group is never a need.
describe('Business & Networking needs are per tag', () => {
  const { isNeedCategory } = require('../constants/gatheringCategories');
  it('only Coworking, Finance and Real Estate are need-capable; the group key and every event tag are not', () => {
    expect(['Coworking', 'Finance', 'Real Estate'].every(isNeedCategory)).toBe(true);
    expect(['business_networking', 'Networking', 'Conferences', 'Professional Events', 'Entrepreneurship', 'Career Events'].some(isNeedCategory)).toBe(false);
  });
});
