// Guard (owner, 2026-11-29): backup archives, edge-function bundle archives and their checksums can never be committed.
// Checks the real names our backup scripts produce against Git's own ignore rules, and that nothing like them is tracked.
const { execFileSync } = require('child_process');
const path = require('path');

const root = path.resolve(__dirname, '..', '..');
const git = (args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' });

const PRODUCED = [
  'nearby-backup-20261128T173845Z.tar.gpg',
  'nearby-backup-20261128T173845Z.tar.gpg.sha256',
  'edge-bundles-20261129.tar.gz',
  'edge-bundles-20261129.tar.gz.sha256',
  'edge-bundles-20261129/send-push.eszip',
  'prod-20261128T173845Z.dump',
  'prod-20261128T173845Z.dump.sha256',
  'source-20261128T173845Z.psql',
  '.passphrase',
  'backups/anything.json',
  'PRODUCT_AUDIT/nearby-backup-copy.tar.gpg',
];

test.each(PRODUCED)('%s is ignored by Git', (name) => {
  // check-ignore exits 0 (and prints the path) when the path is ignored, 1 when not
  expect(git(['check-ignore', '--no-index', name]).trim()).toBe(name);
});

test('no backup-like file is tracked', () => {
  const tracked = git(['ls-files']).split('\n')
    .filter((f) => /\.(gpg|dump|tgz|tar)$|\.tar\.gz$|\.(dump|tar\.gz|tar\.gpg)\.sha256$|(^|\/)(nearby-backup-|edge-bundles-)|(^|\/)backups\//.test(f));
  expect(tracked).toEqual([]);
});

test('backup scripts themselves are not ignored', () => {
  for (const f of ['scripts/backup/encrypt-backup.sh', 'scripts/backup/prod-logical-backup.sh', 'PRODUCT_AUDIT/BACKUP_VERIFICATION_NOTES_2026-11-28.md']) {
    let ignored = true;
    try { git(['check-ignore', '--no-index', '-q', f]); } catch (e) { ignored = e.status !== 1; }
    expect([f, ignored]).toEqual([f, false]);
  }
});
