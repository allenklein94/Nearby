// Guard (owner, 2026-12-12 evening): (1) delete-account writes the outside deletion record BEFORE deleting anything, deletes
// nothing when that write fails, and withdraws the entry only when nothing was deleted; (2) no typed sentence opens a restored
// copy: only a complete record or the owner-approved reviewed procedure. The real behaviour: deletion-record-local.sh.
const fs = require('fs');
const path = require('path');
const root = path.resolve(__dirname, '..', '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

describe('write-ahead deletion record', () => {
  const src = read('supabase/functions/delete-account/index.ts');
  const body = src.slice(src.indexOf('async function deleteEverything'), src.indexOf('// Outside services that hold the account id'));
  test('the outside entry is written before the profile and the sign-in account are deleted', () => {
    const ahead = body.indexOf('writeAhead(');
    expect(ahead).toBeGreaterThan(0);
    expect(ahead).toBeLessThan(body.indexOf(".from('profiles').delete()"));
    expect(ahead).toBeLessThan(body.indexOf('auth.admin.deleteUser'));
  });
  test('a failed write stops the deletion (counted as outside_record), never reported done', () => {
    expect(body).toMatch(/catch \(e\) \{\s*throw await failed\(admin, userId, 'outside_record'/);
  });
  test('withdrawn only when the profile delete failed (nothing deleted); kept once the profile is gone', () => {
    expect(body).toMatch(/if \(profileError\) \{ await undoAhead\(\); throw/);
    expect(body).not.toMatch(/if \(authDeleteError\) \{ await undoAhead/);
  });
  test('the database accepts the new failure step (0466) and the rollback restores the old check', () => {
    expect(read('supabase/migrations/20270466_deletion_record_mirror.sql')).toMatch(/'preserve', 'profile', 'auth', 'outside_record'/);
    expect(read('scripts/rollback/20270466_deletion_record_mirror.rollback.sql')).toMatch(/check \(step in \('preserve', 'profile', 'auth'\)\)/);
  });
});

describe('restore gate: no typed-sentence opener', () => {
  const sql = read('scripts/backup/restore-gate.sql');
  const js = read('scripts/backup/restore-gate.js');
  test('the sentence override is gone from the SQL and the script', () => {
    expect(sql).not.toMatch(/I accept that deleted accounts may come back/);
    expect(sql).toMatch(/drop function if exists private\.restore_release\(text\)/);
    expect(js).toMatch(/--without-record no longer exists/);
  });
  test('the normal open needs a complete record; the reviewed open needs reconciliation, a reason and the owner code', () => {
    const rel = sql.slice(sql.indexOf('function private.restore_release()'), sql.indexOf('function private.restore_review_code'));
    expect(rel).toMatch(/record_source !~ '\(outside store\|live database\)'/);
    const rev = sql.slice(sql.indexOf('function private.restore_release_reviewed'));
    expect(rev).toMatch(/reconciled_at is null/);
    expect(rev).toMatch(/< 40/);
    expect(rev).toMatch(/p_code <> private\.restore_review_code\(p_reason\)/);
  });
  test('the approval code comes only from the environment, never a command-line flag', () => {
    expect(js).toMatch(/process\.env\.NEARBY_RESTORE_APPROVAL/);
    expect(js).not.toMatch(/arg\('code'\)|--code=/);
  });
});
