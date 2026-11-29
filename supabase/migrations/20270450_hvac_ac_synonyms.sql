-- Taxonomy-miss process (owner 2026-11-29: complete the "fix my AC" placeholder if it needs no product scope). "ac" is
-- already an HVAC synonym, but a 2-letter phrase only matches a whole query, so "fix my AC" named no category. Seeds the
-- same rows as the client table (src/constants/categorySynonyms.js; categorySynonyms.test.js keeps them identical).
-- Existing tag only; no new category; the need rule (task framing in the words) is unchanged.
insert into public.category_synonyms (phrase, tag) values
  ('my ac', 'HVAC'),
  ('the ac', 'HVAC'),
  ('ac unit', 'HVAC')
on conflict do nothing;
