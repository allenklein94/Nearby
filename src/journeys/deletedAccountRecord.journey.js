// Deletions survive a backup restore (owner, 2026-12-12, Round 6 R6-7; 20270462). One rolled-back transaction:
// NOTE (2026-12-12): this journey restores auth.users rows but KEEPS the newer deleted_accounts rows, so it does not model a real
// restore (which also rolls the record back). The real proof is scripts/replay/restore-deletion-local.sh (outside record required).
//   * deleting a sign-in account (the same DELETE every deletion path ends with) records its id + time, nothing else;
//   * after a simulated restore (the account row is back), private.deletions_since(<backup time>) lists it, and only it;
//     an account deleted BEFORE the backup is not listed (the backup didn't have it);
//   * records older than 13 months are purged; the daily job is scheduled; clients can't read or call any of it;
//   * the personal data export inventory classifies the new table.
jest.mock('../services/supabase', () => ({ supabase: {} }));
const { runJourney, stepMap, hasToken, actorDeclares, actorsSql } = require('./journeyHarness');

const d = hasToken ? describe : describe.skip;

d('journey: a deleted account stays deleted after a backup restore', () => {
  let s;
  beforeAll(async () => {
    const log = await runJourney(`
      ${actorDeclares(['v_a', 'v_b', 'v_c'])}
      v_backup timestamptz; v_out jsonb;`, `
  ${actorsSql({ people: ['v_a', 'v_b', 'v_c'] })}
  delete from auth.users where id = v_b;                      -- deleted before the backup
  update private.deleted_accounts set deleted_at = now() - interval '2 days' where user_id = v_b;
  v_backup := now() - interval '1 day';
  delete from auth.users where id = v_a;                      -- deleted after the backup
  log := log || jsonb_build_array(jsonb_build_object('step', 'recorded', 'ok', true, 'data', jsonb_build_object(
    'columns', (select jsonb_agg(column_name order by column_name) from information_schema.columns where table_schema = 'private' and table_name = 'deleted_accounts'),
    'a', exists (select 1 from private.deleted_accounts where user_id = v_a),
    'c', exists (select 1 from private.deleted_accounts where user_id = v_c))));
  -- the restore brings both rows back
  insert into auth.users (id, aud, role) values (v_a, 'authenticated', 'authenticated'), (v_b, 'authenticated', 'authenticated');
  log := log || jsonb_build_array(jsonb_build_object('step', 'restore', 'ok', true, 'data', jsonb_build_object(
    'since', (select jsonb_agg(x) from private.deletions_since(v_backup) x),
    'a', v_a, 'b', v_b)));
  update private.deleted_accounts set deleted_at = now() - interval '14 months' where user_id = v_b;
  v_out := to_jsonb(private.purge_deleted_account_records());
  log := log || jsonb_build_array(jsonb_build_object('step', 'purge', 'ok', true, 'data', jsonb_build_object(
    'n', v_out,
    'b', exists (select 1 from private.deleted_accounts where user_id = v_b),
    'a', exists (select 1 from private.deleted_accounts where user_id = v_a),
    'job', (select schedule from cron.job where jobname = 'purge-deleted-account-records'),
    'inventory', (select decision from private.personal_data_inventory where tbl = 'private.deleted_accounts'))));
  set local role authenticated;
  begin perform 1 from private.deleted_accounts; v_out := to_jsonb('read'::text);
  exception when others then v_out := to_jsonb(sqlstate); end;
  begin perform private.deletions_since(now()); v_out := v_out || to_jsonb('call'::text);
  exception when others then v_out := jsonb_build_array(v_out, sqlstate); end;
  reset role;
  log := log || jsonb_build_array(jsonb_build_object('step', 'clients', 'ok', true, 'data', v_out));`);
    s = stepMap(log);
  }, 90000);

  test('a deletion records the account id and time, nothing else', () => {
    expect(s.recorded.data.columns).toEqual(['deleted_at', 'user_id']);
    expect(s.recorded.data.a).toBe(true);
    expect(s.recorded.data.c).toBe(false);
  });
  test('after a restore, only accounts deleted after the backup are listed to delete again', () => {
    expect(s.restore.data.since).toEqual([s.restore.data.a]);
  });
  test('records older than 13 months are purged daily; newer ones stay', () => {
    expect(s.purge.data.n).toBeGreaterThanOrEqual(1);
    expect(s.purge.data.b).toBe(false);
    expect(s.purge.data.a).toBe(true);
    expect(s.purge.data.job).toBe('41 4 * * *');
    expect(s.purge.data.inventory).toBe('exclude');
  });
  test('clients cannot read the record or call the restore list', () => {
    expect(s.clients.data).toEqual(['42501', '42501']);
  });
});
