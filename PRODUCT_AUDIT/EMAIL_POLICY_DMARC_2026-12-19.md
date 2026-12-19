# Stricter email policy for thisisnearby.com (F15). Prepared, not applied

**Today (public DNS, read 2026-12-19):** `_dmarc.thisisnearby.com` = `v=DMARC1; p=none; rua=mailto:support@thisisnearby.com`. That only
watches: a forged mail "from support@thisisnearby.com" is still delivered. Nearby's own Resend mail is signed and aligned (checked
2026-11-18). `mail.thisisnearby.com` has no record of its own, so it follows this one.

| Step | When | Record value (same name, type TXT) | Effect |
|---|---|---|---|
| 1 | after the domain move, once production alert emails are on | `v=DMARC1; p=none; rua=mailto:dmarc@thisisnearby.com` | same protection, reports to their own address |
| 2 | after 3 weeks in which all our own mail shows "pass" | `v=DMARC1; p=quarantine; pct=25; rua=mailto:dmarc@thisisnearby.com` | about a quarter of forged mail goes to spam |
| 3 | 2 clean weeks later | `v=DMARC1; p=quarantine; rua=mailto:dmarc@thisisnearby.com` | all of it goes to spam |
| 4 | 4 clean weeks later | `v=DMARC1; p=reject; rua=mailto:dmarc@thisisnearby.com` | forged mail is refused |

Some mail providers ignore `pct`; treat step 2 as if it could already apply to everything.

Before step 1: create the forwarding address `dmarc@` (Cloudflare > Email > Email Routing). Reports are zipped XML files, usually daily;
Claude can summarise them if you save them to a folder.

**Must be known before step 2:**
1. **Which address Brevo sends the sign-in emails from** (Supabase > Authentication > Emails > SMTP, "Sender email"). If it is
   `@thisisnearby.com`, Brevo's DNS signature must be on the domain first, or the older accounts' sign-in emails can land in spam. If it
   is another domain, this policy doesn't touch it.
2. **How you answer support mail.** A mail sent *as* support@ from ordinary Gmail isn't signed by this domain and would go to spam
   from step 2 on. Use a real mailbox on the domain, or Gmail's "send as" through an SMTP service that signs for it.

**Undo:** put the previous value back; other mail servers follow once their cached copy expires (minutes to an hour).
Each step is one DNS change through `scripts/infra/cloudflare-dns.js` with its own approval from you.
