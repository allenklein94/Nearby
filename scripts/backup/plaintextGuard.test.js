// Guard (owner, 2026-12-12): a backup run never leaves unencrypted production data behind, also when it is killed
// (a codespace restart skips every `trap ... EXIT`) or fails. Runs the real plaintext-guard.sh on a scratch folder.
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const root = path.resolve(__dirname, '..', '..');
const guard = path.join(root, 'scripts/backup/plaintext-guard.sh');
const run = (dir, cmd, extra = {}) => {
  try {
    return { code: 0, out: execFileSync('bash', [guard, cmd], { env: { ...process.env, OUT: dir, GUARD_ROOTS: dir, GUARD_NO_DOCKER: '1', ...extra }, encoding: 'utf8' }) };
  } catch (e) { return { code: e.status, out: `${e.stdout}` }; }
};
const old = (p) => { const t = new Date(Date.now() - 7 * 3600e3); fs.utimesSync(p, t, t); };
function scratch() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'pguard-'));
  for (const f of ['prod-20261125T123511Z.dump', '.env.5VQqNL', '.url.abcDEF', '.passphrase']) { fs.writeFileSync(path.join(d, f), 'x'); old(path.join(d, f)); }
  fs.mkdirSync(path.join(d, 'storage-20261125T1235Z/objects'), { recursive: true });
  fs.writeFileSync(path.join(d, 'storage-20261125T1235Z/objects/a.jpg'), 'x'); old(path.join(d, 'storage-20261125T1235Z'));
  for (const f of ['nearby-backup-x.tar.gpg', 'nearby-backup-x.tar.gpg.sha256', 'prod-x.dump.sha256', 'verified-x.json', 'run-x.log', '.env.example']) fs.writeFileSync(path.join(d, f), 'keep');
  return d;
}

test('a killed run (dead pid in the lock): every unencrypted leftover is shredded; archives, checksums, records, logs stay', () => {
  const d = scratch();
  fs.writeFileSync(path.join(d, '.backup.lock'), '999999');
  expect(run(d, 'check').code).toBe(1);
  const r = run(d, 'sweep');
  expect(r.out).toMatch(/removed 5, kept 0/);
  expect(fs.readdirSync(d).sort()).toEqual(['.env.example', 'nearby-backup-x.tar.gpg', 'nearby-backup-x.tar.gpg.sha256', 'prod-x.dump.sha256', 'run-x.log', 'verified-x.json']);
  expect(run(d, 'check').code).toBe(0);
});

test('a live run is never swept, and a second run cannot start beside it', () => {
  const d = scratch();
  fs.writeFileSync(path.join(d, '.backup.lock'), String(process.pid));
  expect(run(d, 'sweep').out).toMatch(/backup run active/);
  expect(fs.existsSync(path.join(d, 'prod-20261125T123511Z.dump'))).toBe(true);
  expect(run(d, 'lock').code).toBe(3);
});

test('a just-made file between hand-run steps is kept until the grace period ends', () => {
  const d = scratch();
  fs.writeFileSync(path.join(d, 'prod-20261212T190000Z.dump'), 'x');
  const r = run(d, 'sweep');
  expect(r.out).toMatch(/removed 5, kept 1/);
  expect(fs.existsSync(path.join(d, 'prod-20261212T190000Z.dump'))).toBe(true);
  expect(run(d, 'sweep', { GRACE_MIN: '0' }).out).toMatch(/removed 1, kept 0/);
});

test('the backup scripts wire it: every plaintext piece lives in the RAM-only folder; the archive only gets its name after the proof', () => {
  const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
  const logical = read('scripts/backup/prod-logical-backup.sh');
  expect(logical).toMatch(/bash "\$GUARD" sweep; OUT="\$OUT" bash "\$GUARD" lock \$\$/);
  expect(logical).toMatch(/RAM=\$\(OUT="\$OUT" bash "\$GUARD" ram\)/);
  expect(logical).toMatch(/DUMP="\$W\/prod-\$TS\.dump"/);                       // the dump in memory
  expect(logical).toMatch(/--tmpfs \/var\/lib\/postgresql\/data/);                // the restored copy in memory
  expect(logical).toMatch(/--log-driver none/);
  expect(logical).not.toMatch(/docker cp "\$DUMP"/);
  expect(logical).toMatch(/"\$rc" != 0 \] && \[ -n "\$DUMP_CREATED" \].*rm -rf "\$W"/);
  for (const f of ['prod-storage-backup.sh', 'prod-backup-via-login-role.sh']) expect(read(`scripts/backup/${f}`)).toMatch(/plaintext-guard\.sh" ram\)/);
  expect(read('scripts/backup/prod-storage-backup.sh')).toMatch(/DIR="\$RAM\/storage-\$TS"/);
  const enc = read('scripts/backup/encrypt-backup.sh');
  expect(enc).toMatch(/PART="\$ENC\.partial"/);
  expect(enc.indexOf('mv "$PART" "$ENC"')).toBeGreaterThan(enc.indexOf('FAIL: decrypted contents differ'));
  expect(enc.indexOf('rm -rf "$W" "$SDIR"; rm -f "$PASS"')).toBeGreaterThan(enc.indexOf('PASS: $ENC decrypts'));
  expect(read('scripts/backup/set-backup-passphrase.py')).toMatch(/'ram'\]/);
  expect(read('scripts/dev/workspace-cleanup.sh')).toMatch(/plaintext-guard\.sh" sweep/);
});
