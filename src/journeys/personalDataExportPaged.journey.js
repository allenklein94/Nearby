// Paged personal data export (owner, 2026-12-12, Round 6; 20270461). One rolled-back transaction, as service_role:
//   * every section read in pages of 2 (forcing several pages) gives exactly the rows the one-call export gives
//     (20270457), as sets, for a person with rows in several sections;
//   * `more` is true until the last page; past the end = no rows, more false; an unknown section is refused;
//   * files: only the person's own uploads (owner / owner_id), never another person's; an ID-document image is listed
//     without a link;
//   * signed-in and signed-out callers cannot call any of the three functions.
// The edge function's HTTP path + real signed links = staging check (scripts/replay/export-data-staging-api.js).
jest.mock('../services/supabase', () => ({ supabase: {} }));
const { runJourney, stepMap, hasToken, actorDeclares, actorsSql } = require('./journeyHarness');

const d = hasToken ? describe : describe.skip;

d('journey: the paged personal data export equals the full export and works in short calls', () => {
  let s;
  beforeAll(async () => {
    const log = await runJourney(`
      ${actorDeclares(['v_a', 'v_b'])}
      v_m uuid; v_x jsonb; v_out jsonb; v_key text; v_page jsonb; v_rows jsonb; v_off int; v_pages int;
      v_mismatch text[] := '{}'; v_multi text[] := '{}'; v_codes jsonb := '[]';`, `
  ${actorsSql({ people: ['v_a', 'v_b'] })}
  insert into matches (user_a, user_b) values (v_a, v_b) returning id into v_m;
  insert into messages (match_id, sender_id, body) select v_m, v_a, 'PDP-A-' || g from generate_series(1, 7) g;
  insert into messages (match_id, sender_id, body) values (v_m, v_b, 'PDP-B-WROTE');
  insert into behavior_events (user_id, event_type, entity_type, entity_id, category)
    select v_a, 'open', 'gathering', gen_random_uuid(), 'Coffee' from generate_series(1, 5);
  insert into emergency_contacts (user_id, name, phone) values (v_a, 'PDP-A-CONTACT', '5550101'), (v_b, 'PDP-B-CONTACT', '5550102');
  insert into storage.objects (bucket_id, name, owner_id, metadata) values
    ('profile-photos', v_a || '/pdp-a.jpg', v_a::text, '{"size": 11}'),
    ('id-verification', v_a || '/pdp-id.jpg', v_a::text, '{"size": 12}'),
    ('profile-photos', v_b || '/pdp-b.jpg', v_b::text, '{"size": 13}');

  v_x := public.export_personal_data(v_a);
  for v_key in select jsonb_array_elements_text(public.export_personal_data_manifest(v_a) -> 'sections') loop
    v_rows := '[]'; v_off := 0; v_pages := 0;
    loop
      v_page := public.export_personal_data_page(v_a, v_key, v_off, 2);
      v_rows := v_rows || (v_page -> 'rows'); v_pages := v_pages + 1;
      exit when not (v_page ->> 'more')::boolean;
      v_off := v_off + jsonb_array_length(v_page -> 'rows');
    end loop;
    if (select coalesce(jsonb_agg(e order by e::text), '[]') from jsonb_array_elements(v_rows) e)
       is distinct from (select coalesce(jsonb_agg(e order by e::text), '[]') from jsonb_array_elements(v_x -> v_key) e) then
      v_mismatch := v_mismatch || v_key;
    end if;
    if v_pages > 1 then v_multi := v_multi || v_key; end if;
  end loop;
  log := log || jsonb_build_array(jsonb_build_object('step', 'parity', 'ok', true, 'data', jsonb_build_object(
    'mismatch', to_jsonb(v_mismatch), 'multiPage', to_jsonb(v_multi),
    'manifestSections', jsonb_array_length(public.export_personal_data_manifest(v_a) -> 'sections'),
    'singleSections', (select count(*) from jsonb_object_keys(v_x) k where k not in ('exported_at', 'format', 'not_included')),
    'messagesPage1', public.export_personal_data_page(v_a, 'messages_sent', 0, 5),
    'pastEnd', public.export_personal_data_page(v_a, 'messages_sent', 100, 5),
    'bText', (select count(*) from jsonb_array_elements(v_x -> 'messages_sent') e where e ->> 'body' = 'PDP-B-WROTE'))));

  begin perform public.export_personal_data_page(v_a, 'no_such_section', 0, 5); v_out := to_jsonb('ok'::text);
  exception when others then v_out := to_jsonb(sqlstate); end;
  log := log || jsonb_build_array(jsonb_build_object('step', 'unknown', 'ok', true, 'data', v_out));
  log := log || jsonb_build_array(jsonb_build_object('step', 'files', 'ok', true, 'data', public.export_personal_files(v_a)));

  foreach v_key in array array['authenticated', 'anon'] loop
    perform set_config('request.jwt.claims', json_build_object('sub', v_a, 'role', v_key)::text, true);
    execute format('set local role %I', v_key);
    begin perform public.export_personal_data_manifest(v_a); v_codes := v_codes || to_jsonb('ok'::text);
    exception when others then v_codes := v_codes || to_jsonb(sqlstate); end;
    begin perform public.export_personal_data_page(v_a, 'messages_sent', 0, 5); v_codes := v_codes || to_jsonb('ok'::text);
    exception when others then v_codes := v_codes || to_jsonb(sqlstate); end;
    begin perform public.export_personal_files(v_a); v_codes := v_codes || to_jsonb('ok'::text);
    exception when others then v_codes := v_codes || to_jsonb(sqlstate); end;
    reset role;
  end loop;
  log := log || jsonb_build_array(jsonb_build_object('step', 'clients', 'ok', true, 'data', v_codes));`);
    s = stepMap(log);
  }, 120000);

  test('every section read in pages equals the one-call export', () => {
    expect(s.parity.data.mismatch).toEqual([]);
    expect(s.parity.data.manifestSections).toBe(s.parity.data.singleSections);
  });
  test('large sections really span several pages', () => {
    expect(s.parity.data.multiPage).toEqual(expect.arrayContaining(['messages_sent', 'activity_nearby_noticed']));
  });
  test('more is true until the last page; past the end is empty', () => {
    expect(s.parity.data.messagesPage1.rows).toHaveLength(5);
    expect(s.parity.data.messagesPage1.more).toBe(true);
    expect(s.parity.data.pastEnd).toEqual({ rows: [], more: false });
  });
  test('another person\'s message is never in the export', () => {
    expect(s.parity.data.bText).toBe(0);
  });
  test('an unknown section is refused', () => {
    expect(s.unknown.data).toBe('22023');
  });
  test('files: only the person\'s own uploads; the ID image has no link', () => {
    const f = s.files.data;
    expect(f.map((x) => x.path.split('/')[1])).toEqual(['pdp-id.jpg', 'pdp-a.jpg']);
    expect(f.find((x) => x.bucket === 'id-verification').link).toBe(false);
    expect(f.find((x) => x.bucket === 'profile-photos').link).toBe(true);
  });
  test('signed-in and signed-out callers cannot call it', () => {
    expect(s.clients.data).toEqual(Array(6).fill('42501'));
  });
});
