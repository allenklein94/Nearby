import { supabase, functionUrl } from './supabase';
import { functionFetch } from './functionFetch';

// Fails CLOSED (owner, 2026-11-29: never silently let unchecked text through): no session, a network error, a server error
// or an answer without a verdict = { safe: false, unavailable: true }, which screens show as "Couldn't check this right now"
// + Try again (textCheckUnavailable below), never as "not allowed" and never as a pass. Builds <= 88 still pass on a network
// error; the server-side screening (20270373) is what protects public text either way.
export async function checkTextModeration(text) {
  if (!text || !text.trim()) return { safe: true };

  try {
    const { data: sessionData } = await supabase.auth.getSession();
    const token = sessionData?.session?.access_token;
    if (!token) return { safe: false, unavailable: true };

    const response = await functionFetch(functionUrl('moderate-text'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ text }),
    });

    const result = await response.json().catch(() => null);
    if (!response.ok || typeof result?.safe !== 'boolean' || result?.unavailable) return { safe: false, unavailable: true };
    return result;
  } catch (err) {
    console.error('checkTextModeration failed', err);
    return { safe: false, unavailable: true };
  }
}

// true (and the person was told) when the check couldn't run; the screen then stops, keeping what was typed.
export function textCheckUnavailable(Alert, t, check) {
  if (!check?.unavailable) return false;
  Alert.alert(t('ui.shared.errors.contentCheckUnavailableTitle'), t('ui.shared.errors.contentCheckUnavailable'));
  return true;
}
