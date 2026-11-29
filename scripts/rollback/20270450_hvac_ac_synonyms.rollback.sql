-- Rollback of 20270450: removes only the three rows it seeded.
delete from public.category_synonyms where tag = 'HVAC' and phrase in ('my ac', 'the ac', 'ac unit');
