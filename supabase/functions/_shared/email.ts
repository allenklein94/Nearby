// Minimal transactional-email adapter (Resend REST API). Deliberately provider-thin: one function, one env pair. Returns
// { sent: false, reason: 'email_not_configured' } when RESEND_API_KEY / EMAIL_FROM are unset so callers stay honest
// (nothing is stored, nothing is promised) until a real provider account is connected.
export function emailConfigured(): boolean {
  return !!(Deno.env.get('RESEND_API_KEY') && Deno.env.get('EMAIL_FROM'));
}

export async function sendEmail(to: string, subject: string, text: string): Promise<{ sent: boolean; reason?: string; id?: string }> {
  const key = Deno.env.get('RESEND_API_KEY');
  const from = Deno.env.get('EMAIL_FROM');
  if (!key || !from) return { sent: false, reason: 'email_not_configured' };
  const replyTo = (Deno.env.get('EMAIL_REPLY_TO') || '').trim();
  // A slow or unreachable provider never hangs the caller (send-push, business-email): 10 s, then 'provider_unreachable'.
  let res: Response;
  try {
    res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      // EMAIL_REPLY_TO (optional): the sender (alerts@mail.<domain>) receives no mail, so a reply goes to the support inbox.
      body: JSON.stringify({ from, to: [to], subject, text, ...(replyTo ? { reply_to: replyTo } : {}) }),
      signal: AbortSignal.timeout(10_000),
    });
  } catch (_e) {
    return { sent: false, reason: 'provider_unreachable' };
  }
  if (!res.ok) return { sent: false, reason: `provider_error_${res.status}` };
  // Resend's message id (20270470): accepted is not delivered; the id lets a later delivery/bounce event find this email.
  let id: string | undefined;
  try { const j = await res.json(); if (typeof j?.id === 'string') id = j.id.slice(0, 100); } catch (_e) { /* body optional */ }
  return { sent: true, id };
}
