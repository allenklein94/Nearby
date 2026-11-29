// Surface audit 2026-11-29 (migration 20270447): profile music + shared playlist can't carry unscreened text or an outside
// image through a direct API write. Every write runs under the person's own JWT claims; screening results are recorded as
// screen-user-content records them (the real record_ugc_screening, as the server).
//   A. shape: an outside albumArt / previewUrl, a non-Spotify id, unknown keys, more than 5 tracks = refused (music_invalid)
//   B. text: unscreened track names = refused (screening_required); screened low = saved; held = the published list stays,
//      a held item waits; an admin approving it applies exactly that list; a non-admin can't decide
//   C. shared playlist: an outside album_art / preview_url refused, Spotify's own hosts accepted
//   D. clearing the list needs no screening; an unrelated profile edit is untouched by the guard
// State-aware: without 20270447 it asserts today's gap (an outside image address is stored).
const { runJourney, stepMap, hasToken, actorDeclares, actorsSql } = require('./journeyHarness');

const d = hasToken ? describe : describe.skip;

function as(step, sub, stmt, value = `'ok'::text`) {
  return `
  perform set_config('request.jwt.claims', json_build_object('sub', ${sub}, 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin ${stmt}; v_out := to_jsonb(${value});
  exception when others then
    get stacked diagnostics v_hint = pg_exception_hint;
    v_out := jsonb_build_object('error', sqlerrm, 'code', sqlstate, 'hint', v_hint);
  end;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  log := log || jsonb_build_array(jsonb_build_object('step', '${step}', 'ok', true, 'data', v_out));`;
}
const rec = (step, value) => `log := log || jsonb_build_array(jsonb_build_object('step', '${step}', 'ok', true, 'data', to_jsonb(${value})));`;
const q = (t) => `'${String(t).replace(/'/g, "''")}'`;
const screen = (who, text, risk = 'low', lang = 'en') =>
  `perform public.record_ugc_screening(${who}, private.ugc_text_sha(${q(text)}), 'profile_detail', false, '${risk}', '{}', array['${lang}']::text[], 'journey', 'journey');`;
const ID = 'J447abcdefghijklmnopqr'; // 22 characters, a Spotify-shaped track id
const ART = 'https://i.scdn.co/image/ab67616d00001e02abcdef';
const track = (o = {}) => ({ id: ID, name: 'J447 Song', artist: 'J447 Band', albumArt: ART, ...o });
const tracks = (list) => `${q(JSON.stringify(list))}::jsonb`;
const setTracks = (who, list) => `update profiles set favorite_tracks = ${list} where id = ${who}`;

d('journey: profile music + shared playlist carry no unscreened text or outside images (0447)', () => {
  let s;
  beforeAll(async () => {
    s = stepMap(await runJourney(`
      ${actorDeclares(['v_c', 'v_m', 'v_adm'])}
      v_fixed boolean; v_out jsonb; v_hint text; v_match uuid; v_item uuid;`, `
  ${actorsSql({ people: ['v_c', 'v_m', 'v_adm'] })}
  perform set_config('app.trusted_update', 'true', true);
  update profiles set is_admin = true where id = v_adm;
  perform set_config('app.trusted_update', 'false', true);
  update private.ugc_language_calibration set status = 'calibrated', calibrated_at = now(), evidence = 'journey' where language in ('en', 'names');
  insert into matches (user_a, user_b) values (least(v_c, v_m), greatest(v_c, v_m)) returning id into v_match;
  v_fixed := to_regprocedure('private.profile_music_guard()') is not null;
  ${rec('fixed', 'v_fixed')}

  -- A. shape (screened texts, so only the shape can refuse)
  ${screen('v_c', 'J447 Song')}
  ${screen('v_c', 'J447 Band')}
  ${as('outside_art', 'v_c', setTracks('v_c', tracks([track({ albumArt: 'https://evil.example/x.jpg' })])))}
  ${rec('stored_after_outside', `(select favorite_tracks from profiles where id = v_c)`)}
  if v_fixed then
    ${as('outside_preview', 'v_c', setTracks('v_c', tracks([track({ previewUrl: 'https://evil.example/a.mp3' })])))}
    ${as('bad_id', 'v_c', setTracks('v_c', tracks([track({ id: 'not-a-spotify-id' })])))}
    ${as('extra_key', 'v_c', setTracks('v_c', tracks([track({ caption: 'hello' })])))}
    ${as('six_tracks', 'v_c', setTracks('v_c', tracks(Array.from({ length: 6 }, () => track()))))}
    ${as('not_a_list', 'v_c', setTracks('v_c', `'{"name":"x"}'::jsonb`))}

    -- B. text
    ${as('unscreened_text', 'v_c', setTracks('v_c', tracks([track({ name: 'J447 never screened' })])))}
    ${as('screened_ok', 'v_c', setTracks('v_c', tracks([track()])))}
    ${rec('stored_ok', `(select favorite_tracks -> 0 ->> 'name' from profiles where id = v_c)`)}
    ${screen('v_c', 'J447 Kreyol tit', 'low', 'ht')}
    ${as('held_edit', 'v_c', setTracks('v_c', tracks([track({ name: 'J447 Kreyol tit' })])))}
    ${rec('stored_after_held', `(select favorite_tracks -> 0 ->> 'name' from profiles where id = v_c)`)}
    select id into v_item from private.ugc_held_items where target_table = 'profiles' and target_id = v_c and field = 'favorite_tracks' and status = 'pending';
    ${rec('held_item', 'v_item is not null')}
    ${as('non_admin_decides', 'v_m', 'null', `public.admin_decide_held_user_content(v_item, true, 'x')`)}
    ${as('admin_approves', 'v_adm', 'null', `public.admin_decide_held_user_content(v_item, true, 'fine')`)}
    ${rec('stored_after_approval', `(select favorite_tracks -> 0 ->> 'name' from profiles where id = v_c)`)}
    ${rec('approval_recorded', `(select count(*) from private.ugc_screenings where user_id = v_c and text_sha256 = private.ugc_text_sha('J447 Kreyol tit') and source = 'review')`)}
    ${screen('v_c', 'J447 refused words', 'high')}
    ${as('refused_text', 'v_c', setTracks('v_c', tracks([track({ name: 'J447 refused words' })])))}

    -- D.
    ${as('cleared', 'v_c', setTracks('v_c', 'null'))}
    ${rec('stored_cleared', `(select favorite_tracks from profiles where id = v_c)`)}
  end if;
  ${screen('v_c', 'J447 bio unrelated')}
  ${as('unrelated_edit', 'v_c', `update profiles set bio = 'J447 bio unrelated' where id = v_c`)}

  -- C. shared playlist
  ${as('playlist_outside', 'v_c', `insert into shared_playlist_items (match_id, added_by, song_title, album_art) values (v_match, v_c, 'J447 s', 'https://evil.example/p.jpg')`)}
  ${as('playlist_spotify', 'v_c', `insert into shared_playlist_items (match_id, added_by, song_title, spotify_track_id, album_art, preview_url) values (v_match, v_c, 'J447 s', ${q(ID)}, ${q(ART)}, 'https://p.scdn.co/mp3-preview/abc123?cid=def456')`)}
  ${rec('playlist_rows', `(select count(*) from shared_playlist_items where match_id = v_match)`)}

  -- E. a 1:1 chat GIF: GIPHY's own hosts only (the conversation itself is not screened)
  ${as('gif_outside', 'v_c', `insert into messages (match_id, sender_id, body, gif_url) values (v_match, v_c, '', 'https://evil.example/t.gif')`)}
  ${as('gif_lookalike', 'v_c', `insert into messages (match_id, sender_id, body, gif_url) values (v_match, v_c, '', 'https://media.giphy.com.evil.example/media/x/giphy.gif')`)}
  ${as('gif_giphy', 'v_c', `insert into messages (match_id, sender_id, body, gif_url) values (v_match, v_c, '', 'https://media2.giphy.com/media/v1.Y2lkPTc5/3o7aD2saalBwwftBIY/giphy.gif?cid=79&rid=giphy.gif&ct=g')`)}
  ${as('text_message', 'v_c', `insert into messages (match_id, sender_id, body) values (v_match, v_c, 'J447 plain text is not screened')`)}
`, { realUgcScreening: true }));
  });

  test('installed (prelude with 20270447, or live), else today\'s gap is shown', () => {
    if (!s.fixed.data) {
      expect(s.outside_art.data).toBe('ok');
      expect(s.stored_after_outside.data[0].albumArt).toBe('https://evil.example/x.jpg');
      return;
    }
    expect(s.fixed.data).toBe(true);
  });

  test('A: outside image/audio, non-Spotify ids, unknown keys, more than 5 and non-lists are refused', () => {
    if (!s.fixed.data) return;
    for (const k of ['outside_art', 'outside_preview', 'bad_id', 'extra_key', 'six_tracks', 'not_a_list']) {
      expect(s[k].data.hint).toBe('music_invalid');
    }
    expect(JSON.stringify(s.stored_after_outside.data)).not.toMatch(/evil/);
  });

  test('B: unscreened text refused, low saved, held keeps the published list until an admin approves exactly it', () => {
    if (!s.fixed.data) return;
    expect(s.unscreened_text.data).toEqual(expect.objectContaining({ hint: 'screening_required' }));
    expect(s.screened_ok.data).toBe('ok');
    expect(s.stored_ok.data).toBe('J447 Song');
    expect(s.held_edit.data).toBe('ok');
    expect(s.stored_after_held.data).toBe('J447 Song');
    expect(s.held_item.data).toBe(true);
    expect(s.non_admin_decides.data.error).toBeTruthy();
    expect(s.admin_approves.data).toBe('approved');
    expect(s.stored_after_approval.data).toBe('J447 Kreyol tit');
    expect(s.approval_recorded.data).toBe(1);
    expect(s.refused_text.data.hint).toBe('content_not_allowed');
  });

  test('C: shared playlist takes only Spotify\'s own image + preview hosts', () => {
    if (!s.fixed.data) { expect(s.playlist_outside.data).toBe('ok'); return; }
    expect(s.playlist_outside.data.hint).toBe('music_invalid');
    expect(s.playlist_spotify.data).toBe('ok');
    expect(s.playlist_rows.data).toBe(1);
  });

  test('E: a chat GIF must be a GIPHY address; plain chat text is untouched', () => {
    expect(s.text_message.data).toBe('ok');
    if (!s.fixed.data) { expect(s.gif_outside.data).toBe('ok'); return; }
    expect(s.gif_outside.data).toEqual(expect.objectContaining({ hint: 'gif_invalid' }));
    expect(s.gif_lookalike.data.hint).toBe('gif_invalid');
    expect(s.gif_giphy.data).toBe('ok');
  });

  test('D: clearing needs no screening; other profile edits are untouched', () => {
    expect(s.unrelated_edit.data).toBe('ok');
    if (!s.fixed.data) return;
    expect(s.cleared.data).toBe('ok');
    expect(s.stored_cleared.data).toBeNull();
  });
});
