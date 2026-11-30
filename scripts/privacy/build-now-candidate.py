#!/usr/bin/env python3
"""Builds the PUBLISH-NOW Privacy Policy candidate (2026-11-30): only statements true on production TODAY (0349, build 87/89).
= the published page (origin/main docs/privacy.html, given on stdin) + group A (Anthropic, Turnstile, Expo, GIPHY from
staged-docs/privacy.html) + corrections 1-6 of PRIVACY_CONSOLIDATED_REVIEW_2026-11-30.md. Leaves OUT every sentence tied to an
undeployed migration (incl. staged-docs' 0402/0403 deletion wording). Fails if an anchor is missing, so a changed source can't
silently skip a correction. Usage: git show origin/main:docs/privacy.html | python3 scripts/privacy/build-now-candidate.py > out.html
"""
import pathlib, sys
ROOT = pathlib.Path(__file__).resolve().parents[2]
page = sys.stdin.read()
staged = (ROOT / 'staged-docs/privacy.html').read_text().split('\n')
group_a = [l for l in staged if l.startswith(('<p><strong>With our AI provider (Anthropic):', '<p><strong>Bot protection (Cloudflare Turnstile):',
                                               '<p><strong>Notifications (Expo):', '<p><strong>GIF search (GIPHY):'))]
assert len(group_a) == 4, group_a
def sub(old, new):
    global page
    assert page.count(old) == 1, f'anchor not found exactly once: {old[:80]}'
    page = page.replace(old, new)
C = '<!-- correction {}: PRIVACY_CONSOLIDATED_REVIEW_2026-11-30.md -->'
sub('We verify your age at signup and do not knowingly collect',
    'We require you to confirm your date of birth at signup, and accounts under 18 are refused. ' + C.format(3) + 'We do not knowingly collect')
sub('<p><strong>Account information:</strong> email address, display name, date of birth, and bio (optional).</p>',
    '<p><strong>Account information:</strong> phone number (older accounts: email address), display name, date of birth, and bio (optional).' + C.format(2) + '</p>')
sub('Blocking is immediate and one-directional; the blocked user is not notified.',
    'Blocking is immediate: you and the blocked person no longer see each other on Nearby. The blocked person is not notified.' + C.format(1))
sub("<li><strong>Reporting:</strong> you may report another user's profile or messages for review.</li>",
    "<li><strong>Reporting:</strong> you may report another person from their profile or from a message (including group, community and business messages) for review." + C.format(4) + '</li>')
n = page.count('allenklein94@gmail.com')
assert n >= 2, n
page = page.replace('mailto:allenklein94@gmail.com', 'mailto:support@thisisnearby.com').replace('>allenklein94@gmail.com<', '>support@thisisnearby.com<')
assert 'gmail.com' not in page
lines = page.split('\n')
i = next(k for k, l in enumerate(lines) if l.startswith('<p><strong>With service providers:</strong>'))
lines[i + 1:i + 1] = ['<!-- correction 6 + group A (true today) -->'] + group_a
page = '\n'.join(lines)
sys.stdout.write(page)
