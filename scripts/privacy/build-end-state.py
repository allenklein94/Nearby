#!/usr/bin/env python3
"""Builds the complete END-STATE Privacy Policy for owner + counsel review (2026-11-30), NOT for publication as is.

Start = staged-docs/privacy.html (published page + the Part 1 live corrections + the 0402/0403 deletion wording). Each
insertion below is the drafted sentence for one migration/switch, tagged with its marker <!-- nearby-processing: N -->
(the marker deploy.js looks for). Rule 8 still applies: each sentence is published on the day its migration goes live,
never earlier; this file shows everything together so it can be reviewed once.
Usage: python3 scripts/privacy/build-end-state.py > PRODUCT_AUDIT/privacy-review/privacy-end-state-2026-11-30.html
"""
import pathlib, sys
ROOT = pathlib.Path(__file__).resolve().parents[2]
src = (ROOT / 'staged-docs/privacy.html').read_text()
lines = src.split('\n')

def tag(v): return f'<!-- nearby-processing: {v} -->' if str(v).isdigit() else f'<!-- {v} -->'
def p(v, title, body): return f'<p><strong>{title}</strong> {body}{tag(v)}</p>'
def li(v, body): return f'  <li>{body}{tag(v)}</li>'

# (anchor substring of an existing line, line(s) to insert AFTER it)
INSERTS = [
  # section 2: information we collect
  ('<p><strong>Profile photo(s):</strong>', [
    p(20270357, 'Photo fingerprints:', "To find accounts that reuse the same photo, we compute fingerprints of each profile photo you upload: an exact one, and compact summaries of the image's overall pattern that also match resized, re-saved, filtered, mirrored or slightly trimmed copies. They are not face recognition and do not identify who is in a photo. A match is reviewed by a person and never by itself leads to action on your account. We keep a photo's fingerprints only while that photo is on your profile."),
    p(20270444, 'Gathering memory photos:', "Photos you add to a gathering's memories are checked by our automated moderation provider (Amazon Web Services) before anyone else can see them. Until the check finishes, only you can see the photo. A photo that doesn't pass is never shown to others."),
  ]),
  ('For hosting a Gathering:', [
    p(20270363, 'Rejected location reports:', "If your phone reports a location that is impossible to reach from your last one in the time between them (for example, hundreds of miles in a few minutes), we don't use it. We keep only a rough area of that rejected report (about 70 miles across) for up to one hour, to spot location spoofing, and then delete it."),
  ]),
  # section 3: how we use information
  ('<li>To moderate photo and text content and protect the safety of our community.</li>', [
    li(20270373, "Before text you make public on Nearby (your profile, a gathering, a community, a question or comment) is published, it is checked automatically by our AI provider (Anthropic) for harmful content. Text that the check isn't sure about is reviewed by a person at Nearby before it is published. We keep a record of each check (a one-way code of the text and the result, never the text itself) for up to 30 days."),
    li(20270448, "Messages in group chats (gatherings, communities and group plans) are delivered right away and then checked automatically by our AI provider for serious safety violations such as threats, harassment or scams. A message found to be a serious violation is hidden from the other members and kept, with the information needed to review it, for up to 12 months after our team decides on it. Ordinary conversation is not reviewed by a person unless it is reported or flagged. Private one-to-one messages are not checked this way."),
    li(20270445, "Notes you add to a request to a business, partnership requests and messages you send to a business are checked by our AI provider before the business receives them. A message that needs a closer look is held for review by our team and delivered only if it is approved."),
    li(20270449, "Text you write for a guest invitation link (such as a plan's title, the guest's name or a stop's description) is checked by our AI provider before it appears on the public page. If you change it, the new text is checked again; until then the page keeps showing the earlier approved text."),
    li(20270396, "When you publish text with a link in it (for example a gathering description), we send the link, and any address it redirects to, to Google Web Risk to check that it isn't a known phishing or malware site. We don't store the link for this check."),
    li(20270356, "To prevent spam and abuse we limit how often some actions can be taken (for example, messages per minute or public posts with contact details per day). Limits depend on whether your phone number is verified and how long your account has existed."),
    li(20270414, "Business applications and business images: to prevent fraud and duplicate registrations, our team may compare the contact details in a business application (phone number, email address, website) with other business applications and businesses on Nearby, and compare business logos and offer photos with those of other businesses. For images we keep a one-way fingerprint (not the image) only while the image is in use. A match is only a reason for our team to look more closely; it never rejects an application or limits a business by itself, and no applicant or business is shown another's details. <!-- business-disclosure:duplicate-check -->"),
    li('switch: shared-text detector (20270378)', "To help our team find networks of fake accounts, when the same longer profile bio or public gathering description appears on several accounts, we keep a scrambled, one-way code of that text (never the text itself) for 30 days. It is only used to let our team review possible misuse; it never blocks or limits an account by itself. <!-- nearby-processing: 20270378 -->"),
    li('switch: shared-link detector (20270413)', "To help our team find coordinated misuse, when public gatherings from several accounts link to the same website, we keep a scrambled, one-way code of that website (never the link itself) for 30 days. It is only used to let our team review possible misuse; it never blocks or limits an account by itself."),
    li('switch: shared-device detector (20270376)', "To help detect people who return after being suspended, we keep a scrambled, one-way code derived from your device's notification token (not the token itself, and nothing else about your device) for 90 days after you last used Nearby on that device. If the account is suspended and then deleted, that code is kept for 12 months. It is only used to let our team review possible misuse; it never blocks or limits an account by itself. <!-- nearby-processing: 20270376 -->"),
  ]),
  # section 4: providers
  ('<p><strong>Notifications (Expo):</strong>', [
    p('secrets: Resend (20270428 email fallback)', 'Business alert emails (Resend):', "If you run a business on Nearby and have no notification device, we email you business alerts (for example a new request) through our email delivery provider Resend. The email contains the alert and a link to the request; it never names the customer before they accept your offer."),
  ]),
  # section 5: retention
  ('<li>Messages and match history are retained while your account is active.</li>', [
    li(20270355, "When you report someone, we keep a copy of the reported message or chat excerpt with your report so our safety team can review it, even if the message is later deleted. Reports are visible only to Nearby's safety team (you can see the reports you filed). We keep a report for 12 months after it is resolved, even if either account is deleted, and then delete it."),
    li(20270391, "If you report a photo, we keep a copy of that photo and the details of your report so our team can review it, even if the photo expires, is removed, or its owner deletes their account. If no action is needed, we delete the kept photo when the review ends. If we act on the report, we keep it with the report for up to 12 months after the review ends. Only authorized reviewers can see it."),
    li(20270374, "If we suspend an account for breaking our rules and that account is later deleted, we keep a scrambled code made from its phone number (not the number itself) and a record of our decision for 12 months, then delete them. If someone signs up with the same number during that time, a member of our safety team reviews it. Phone numbers are reassigned, so this never by itself leads to action on the new account."),
    li(20270400, "If you submit an ID for verification, we delete the photo of your ID and the selfie 7 days after the review if it is approved, 30 days after if it is rejected, and at once if it is never reviewed within 60 days (it is then rejected). When you delete your account, they are deleted within about an hour. We keep a record that a check took place (its status and dates), never the images. Images are kept longer only if a legal hold applies."),
    li(20270414, "Business image fingerprints are deleted when the image is no longer used or the business is deleted."),
  ]),
  # section 6: rights
  ('<li><strong>Account deletion:</strong>', [
    li(20270351, "<strong>If your account is suspended:</strong> you can still ask us for a copy of your personal data, or for its deletion, by emailing <a href=\"mailto:support@thisisnearby.com\">support@thisisnearby.com</a>. We will first confirm the request comes from the account holder (for example, from the email address or phone number on the account). We may keep information we are required to keep by law, or need to keep to handle a safety report, a dispute or to prevent fraud; we will tell you what we keep and why."),
  ]),
  # section 7: security
  ('<h2>7. Data Security</h2>', [
    p(20270375, 'Security events:', "To protect your account, we keep a short record of security events, such as a new sign-in while you're signed in elsewhere, a phone number change, or a blocked attempt to add a password or email. It holds only what happened and when, never your number, device or location, is seen only by our safety team, and is deleted after 12 months."),
  ]),
]

out = list(lines)
for anchor, block in INSERTS:
    hits = [i for i, l in enumerate(out) if anchor in l]
    if len(hits) != 1: sys.exit(f'anchor not unique/found ({len(hits)}): {anchor}')
    i = hits[0]
    # a <p> anchor that wraps over several lines ends at the next blank line; a <li>/<h2> anchor is one line
    j = i
    if anchor.startswith('For hosting'):
        while j + 1 < len(out) and out[j + 1].strip(): j += 1
    out[j + 1:j + 1] = block
# 0402/0403's wording is already in staged-docs; mark it so deploy.js finds it.
for key, v in (('If you delete your account, we delete your profile information, photos, voice', 20270403),
               ('We may keep limited records after your account is deleted', 20270402)):
    k = [i for i, l in enumerate(out) if key in l]
    if len(k) != 1: sys.exit(f'deletion line not found: {key}')
    out[k[0]] = out[k[0]].replace('</li>', f'{tag(v)}</li>')
print('\n'.join(out).replace('Last updated: October 23, 2026', 'Last updated: [DATE OF PUBLICATION] (END-STATE DRAFT for review, 2026-11-30)'))
