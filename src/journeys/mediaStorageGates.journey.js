// Media storage gates (owner, 2026-11-29; migration 20270441, + 20270442 when present). Every read and write runs as an
// ORDINARY signed-in user, signed out (anon) or the service role under the real role + JWT claims: storage.objects RLS,
// the community cover guard, the logo screening lookup.
//   Offer media: a file is readable only by its business and by people who can see a reply / experience using that exact
//   file; never signed out, never a stranger, never an unpublished upload. Voice intros: owner only. Logo uploads: private,
//   own business folder only, admins can see a held one, the public bucket refuses client writes once 20270442 is in.
//   Community cover URLs: a client can't set one. approved_logo_for_screening answers only for an approved, logo-screened
//   profile result, and only to the service role.
// State-aware: without 20270441 it asserts today's exposure instead (offer media readable signed out), so it proves it
// detects the problem. One rolled-back transaction. Not covered: the Storage HTTP API (it enforces these same policies:
// scripts/replay/photo-storage-api.js pattern) and the edge functions' byte copy (src/utils/logoStaging.test.js).
const { runJourney, stepMap, hasToken, actorDeclares, actorsSql } = require('./journeyHarness');

const d = hasToken ? describe : describe.skip;

function as(step, sub, stmt, value = `'ok'::text`, role = 'authenticated') {
  const claims = sub ? `json_build_object('sub', ${sub}, 'role', '${role}')` : `json_build_object('role', '${role}')`;
  return `
  perform set_config('request.jwt.claims', ${claims}::text, true);
  set local role ${role};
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
const files = (bucket, like) => `(select coalesce(jsonb_agg(split_part(name, '/', 2) order by name), '[]'::jsonb) from storage.objects where bucket_id = '${bucket}' and name like ${like})`;

d('journey: unscreened media is never readable beyond its owner (0441)', () => {
  let s;
  beforeAll(async () => {
    const log = await runJourney(`
      ${actorDeclares(['v_o', 'v_p', 'v_c', 'v_s', 'v_adm'])}
      v_fixed boolean; v_closed boolean; v_out jsonb; v_hint text; v_req uuid; v_comm uuid; v_scr uuid; v_scr_held uuid;
      v_url text;`, `
  ${actorsSql({ people: ['v_o', 'v_c', 'v_s', 'v_adm'], business: { owner: 'v_o', partner: 'v_p' } })}
  perform set_config('app.trusted_update', 'true', true);
  update profiles set is_admin = true where id = v_adm;
  perform set_config('app.trusted_update', 'false', true);
  v_fixed := exists (select 1 from storage.buckets where id = 'business-logo-uploads');
  v_closed := not exists (select 1 from pg_policies where schemaname = 'storage' and policyname = 'Business owners can upload their own logo');
  ${rec('fixed', 'v_fixed')}
  ${rec('closed', 'v_closed')}

  -- offer media: one published (on a reply to C), one never published; an experience photo
  insert into storage.objects (bucket_id, name, owner) values
    ('business-offer-media', v_p || '/offer-sent.jpg', v_o),
    ('business-offer-media', v_p || '/offer-draft.jpg', v_o),
    ('business-offer-media', v_p || '/exp.jpg', v_o);
  insert into business_requests (requester_id, raw_text, latitude, longitude, expires_at, party_size, category, date)
    values (v_c, 'coffee', 40.0, -75.0, now() + interval '1 day', 2, 'Coffee', current_date + 1) returning id into v_req;
  insert into business_request_offers (request_id, partner_id, status, offer_type, offer_description, media_path)
    values (v_req, v_p, 'offered', 'standard', 'We can do this.', v_p || '/offer-sent.jpg')
    on conflict (request_id, partner_id) do update set status = 'offered', media_path = excluded.media_path;
  insert into business_experiences (partner_id, title, description, active, media_path)
    values (v_p, 'Tasting', 'A tasting', true, v_p || '/exp.jpg');

  ${as('offer_files_customer', 'v_c', 'null', files('business-offer-media', 'v_p || \'/%\''))}
  ${as('offer_files_stranger', 'v_s', 'null', files('business-offer-media', 'v_p || \'/%\''))}
  ${as('offer_files_anon', null, 'null', files('business-offer-media', 'v_p || \'/%\''), 'anon')}
  ${as('offer_files_owner', 'v_o', 'null', files('business-offer-media', 'v_p || \'/%\''))}
  ${as('offer_files_admin', 'v_adm', 'null', files('business-offer-media', 'v_p || \'/%\''))}

  -- voice intro
  insert into storage.objects (bucket_id, name, owner) values ('profile-audio', v_s || '/voice-intro-1.m4a', v_s);
  perform set_config('app.trusted_update', 'true', true);
  update profiles set photo_verified = true where id = v_s;
  perform set_config('app.trusted_update', 'false', true);
  ${as('audio_owner', 'v_s', 'null', files('profile-audio', 'v_s || \'/%\''))}
  ${as('audio_other', 'v_c', 'null', files('profile-audio', 'v_s || \'/%\''))}

  -- community cover address
  ${as('cover_insert', 'v_c', `insert into communities (name, description, interest_tag, is_public, creator_id, cover_photo_url)
      values ('Journey club', 'A club', 'Coffee', true, v_c, 'https://evil.example/x.jpg')`)}
  insert into communities (name, description, interest_tag, is_public, creator_id) values ('Journey club 2', 'A club', 'Coffee', true, v_c) returning id into v_comm;
  ${as('cover_update', 'v_c', `update communities set cover_photo_url = 'https://evil.example/x.jpg' where id = v_comm`)}
  ${as('cover_clear', 'v_c', `update communities set cover_photo_url = null, description = 'Still a club' where id = v_comm`)}

  if v_fixed then
    -- logo uploads: own folder only; private
    ${as('logo_upload_own', 'v_o', `insert into storage.objects (bucket_id, name, owner) values ('business-logo-uploads', v_p || '/logo-1.png', v_o)`)}
    ${as('logo_upload_other', 'v_s', `insert into storage.objects (bucket_id, name, owner) values ('business-logo-uploads', v_p || '/logo-x.png', v_s)`)}
    ${as('logo_pending_owner', 'v_o', 'null', files('business-logo-uploads', 'v_p || \'/%\''))}
    ${as('logo_pending_stranger', 'v_s', 'null', files('business-logo-uploads', 'v_p || \'/%\''))}
    ${as('logo_pending_admin', 'v_adm', 'null', files('business-logo-uploads', 'v_p || \'/%\''))}
    ${as('logo_pending_anon', null, 'null', files('business-logo-uploads', 'v_p || \'/%\''), 'anon')}
    ${as('logo_public_write', 'v_o', `insert into storage.objects (bucket_id, name, owner) values ('business-logos', v_p || '/logo-direct.png', v_o)`)}

    -- which logo a screening approved
    v_url := 'https://ref.supabase.co/storage/v1/object/public/business-logos/' || v_p || '/logo-1.png';
    insert into business_content_screening_results (partner_id, target_type, submitted_by, content_snapshot, risk_tier, model_reasoning, source)
      values (v_p, 'business_profile', v_o, jsonb_build_object('name', 'Cafe', 'logoUrl', v_url, 'logoScreened', true), 'low', 'j', 'submission') returning id into v_scr;
    insert into business_content_screening_results (partner_id, target_type, submitted_by, content_snapshot, risk_tier, model_reasoning, source)
      values (v_p, 'business_profile', v_o, jsonb_build_object('name', 'Cafe', 'logoUrl', v_url, 'logoScreened', true), 'medium', 'j', 'submission') returning id into v_scr_held;
    insert into private.business_media_fingerprints (partner_id, kind, ref, sha256) values (v_p, 'logo', v_url, repeat('a', 64));
    ${as('approved_low', null, 'null', `(select jsonb_agg(jsonb_build_object('path', logo_path, 'sha', sha256)) from approved_logo_for_screening(v_scr))`, 'service_role')}
    ${as('approved_held_pending', null, 'null', `(select count(*) from approved_logo_for_screening(v_scr_held))`, 'service_role')}
    update business_content_screening_results set review_outcome = 'approved', reviewed_by = v_adm, reviewed_at = now() where id = v_scr_held;
    ${as('approved_held_approved', null, 'null', `(select count(*) from approved_logo_for_screening(v_scr_held))`, 'service_role')}
    ${as('approved_as_client', 'v_o', `perform approved_logo_for_screening(v_scr)`)}
  end if;
`);
    s = stepMap(log);
  }, 120000);

  test('the migration is present', () => {
    expect(s.fixed.data).toBe(true);
  });

  test('offer media: customer sees only the file their reply uses + the active experience; stranger only the experience', () => {
    expect(s.offer_files_customer.data).toEqual(['exp.jpg', 'offer-sent.jpg']);
    expect(s.offer_files_stranger.data).toEqual(['exp.jpg']);
  });

  test('offer media: signed out sees no unpublished file; the business sees all its own', () => {
    expect(s.offer_files_anon.data).toEqual([]);
    expect(s.offer_files_admin.data).toEqual(['exp.jpg', 'offer-draft.jpg', 'offer-sent.jpg']);
    expect(s.offer_files_owner.data).toEqual(['exp.jpg', 'offer-draft.jpg', 'offer-sent.jpg']);
  });

  test('voice intros: owner only', () => {
    expect(s.audio_owner.data).toEqual(['voice-intro-1.m4a']);
    expect(s.audio_other.data).toEqual([]);
  });

  test('community cover addresses can\'t be set by a client, only cleared', () => {
    expect(s.cover_insert.data.hint).toBe('community_cover_unavailable');
    expect(s.cover_update.data.hint).toBe('community_cover_unavailable');
    expect(s.cover_clear.data).toBe('ok');
  });

  test('logo uploads are private and only into the own folder', () => {
    expect(s.logo_upload_own.data).toBe('ok');
    expect(s.logo_upload_other.data.code).toBe('42501');
    expect(s.logo_pending_owner.data).toEqual(['logo-1.png']);
    expect(s.logo_pending_admin.data).toEqual(['logo-1.png']);
    expect(s.logo_pending_stranger.data).toEqual([]);
    expect(s.logo_pending_anon.data).toEqual([]);
  });

  test('direct client write to the public logo bucket: allowed before 20270442 (builds <= 88), refused after', () => {
    if (s.closed.data) expect(s.logo_public_write.data.code).toBe('42501');
    else expect(s.logo_public_write.data).toBe('ok');
  });

  test('approved_logo_for_screening: low + approved-held answer, pending held does not, clients can\'t call it', () => {
    expect(s.approved_low.data).toEqual([{ path: expect.stringMatching(/\/logo-1\.png$/), sha: 'a'.repeat(64) }]);
    expect(s.approved_held_pending.data).toBe(0);
    expect(s.approved_held_approved.data).toBe(1);
    expect(s.approved_as_client.data.code).toBe('42501');
  });
});
