// ONE place for which Claude model Nearby calls, how the request is shaped for it and how its answer is read (2026-12-19).
// The model is a per-project server setting: NEARBY_AI_MODEL. Unset or unknown = the model production uses today, so shipping
// this code changes nothing anywhere. Evaluation of claude-haiku-5-5 is approved for STAGING ONLY (owner, 2026-12-19);
// production needs its own approval. Facts: PRODUCT_AUDIT/HAIKU_5_5_EVALUATION_2026-12-19.md.
export const DEFAULT_MODEL = 'claude-haiku-4-5-20251001';
// room: the newer tokenizer counts about 30% more tokens for the same text, so a limit tuned for 4.5 would cut answers off.
// thinkingOff: 5.5 thinks first unless told not to, and that counts against the (short) answer limits here.
export const MODELS = Object.freeze({
  [DEFAULT_MODEL]: Object.freeze({ room: 1, thinkingOff: false }),
  'claude-haiku-5-5': Object.freeze({ room: 1.5, thinkingOff: true }),
});

/** @param {string | null | undefined} [wanted] */
export function aiModel(wanted = /** @type {any} */ (globalThis).Deno?.env?.get?.('NEARBY_AI_MODEL')) {
  const name = typeof wanted === 'string' ? wanted.trim() : '';
  if (!name) return DEFAULT_MODEL;
  if (Object.prototype.hasOwnProperty.call(MODELS, name)) return name;
  console.error('anthropicModel: unknown NEARBY_AI_MODEL, using the default');
  return DEFAULT_MODEL;
}

/** The request body: the caller's max_tokens is what the answer needed on DEFAULT_MODEL. @param {any} body @param {string} [model] */
export function aiRequest(body, model = aiModel()) {
  const m = MODELS[/** @type {keyof typeof MODELS} */ (model)] ?? MODELS[DEFAULT_MODEL];
  return {
    ...body,
    model,
    max_tokens: Math.ceil(body.max_tokens * m.room),
    ...(m.thinkingOff ? { thinking: { type: 'disabled' } } : {}),
  };
}

// The provider's own safety system declined to answer. Never "fine" and never an outage: a screening caller must send it to a
// person; every other caller shows its usual "couldn't do that".
/** @param {any} data */
export const declined = (data) => data?.stop_reason === 'refusal';

/** The answer's text (the first TEXT piece, whatever comes before it), or null: refused, empty, an error. @param {any} data @returns {string | null} */
export function answerText(data) {
  if (declined(data) || !Array.isArray(data?.content)) return null;
  const text = data.content.find((/** @type {any} */ b) => b?.type === 'text' && typeof b.text === 'string' && b.text.trim())?.text;
  return text ? text.trim() : null;
}

/** JSON answers sometimes arrive inside a code fence. @param {string} text */
export const unfenced = (text) => text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');

export const DECLINED_REASON = 'The automatic checker declined to assess this, so a person needs to look at it.';
