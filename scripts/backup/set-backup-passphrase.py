#!/usr/bin/env python3
"""Owner types the backup encryption passphrase (hidden, twice). Stored only in a 0600 file in the RAM-only backup folder
(plaintext-guard.sh ram; a tmpfs, so it never reaches disk and a restart erases it); encrypt-backup.sh removes it after
the archive is proven.
Never paste the passphrase into chat.

    python3 /workspaces/.nearby-verify/wt-catchup/scripts/backup/set-backup-passphrase.py
"""
import getpass, os, subprocess, sys

GUARD = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'plaintext-guard.sh')
r = subprocess.run(['bash', GUARD, 'ram'], capture_output=True, text=True)
if r.returncode != 0:
    sys.exit('No RAM-only folder (%s). Nothing saved.' % r.stderr.strip())
PATH = os.path.join(r.stdout.strip(), '.passphrase')
p1 = getpass.getpass('Backup passphrase (hidden, at least 16 characters): ')
p2 = getpass.getpass('Type it again: ')
if p1 != p2:
    sys.exit('The two entries differ. Nothing saved; run it again.')
if len(p1) < 16:
    sys.exit('Use at least 16 characters (a few random words works well). Nothing saved.')
fd = os.open(PATH, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
with os.fdopen(fd, 'w') as f:
    f.write(p1)
os.chmod(PATH, 0o600)
print('Saved (mode 600). Put the same passphrase in your password manager now: without it the backup cannot be opened.')
