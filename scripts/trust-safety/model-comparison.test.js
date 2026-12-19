// The model is chosen in one place, defaults to today's, and a failed or declined check never reads as "fine" on either model.
const fs = require('fs');
const path = require('path');
const { loadClassifier, loadJs } = require('./ugc-calibration');
const M = require('./model-comparison');

const ROOT = path.join(__dirname, '..', '..');
const FN = path.join(ROOT, 'supabase', 'functions');
const ai = loadJs('anthropicModel.js');
const reply = (body, status = 200) => async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
const said = (text, extra = {}) => reply({ stop_reason: 'end_turn', content: [{ type: 'text', text }], ...extra });
const LOW = '{"risk_tier":"low","matched_categories":[],"languages":["en"],"reasoning":"fine"}';
const env = { ANTHROPIC_API_KEY: 'x' };

describe('one model setting', () => {
  test('unset, empty or unknown = the model production uses today', () => {
    const quiet = jest.spyOn(console, 'error').mockImplementation(() => {});
    expect([ai.aiModel(null), ai.aiModel(''), ai.aiModel('claude-opus-9'), ai.aiModel('toString')]).toEqual(Array(4).fill('claude-haiku-4-5-20251001'));
    expect(ai.aiModel(' claude-haiku-5-5 ')).toBe('claude-haiku-5-5');
    quiet.mockRestore();
  });
  test('today: the request is exactly what it was; 5.5: thinking off, half again as much room, nothing it rejects', () => {
    const body = { max_tokens: 300, system: 's', messages: [{ role: 'user', content: 'x' }] };
    expect(ai.aiRequest(body, ai.DEFAULT_MODEL)).toEqual({ ...body, model: ai.DEFAULT_MODEL });
    expect(ai.aiRequest(body, 'claude-haiku-5-5')).toEqual({ ...body, model: 'claude-haiku-5-5', max_tokens: 450, thinking: { type: 'disabled' } });
  });
  test('every function that calls Anthropic goes through the helper: no model name, no first-piece reading, no rejected settings', () => {
    const files = fs.readdirSync(FN, { recursive: true }).map(String).filter((f) => /\.(ts|js)$/.test(f) && !f.endsWith('anthropicModel.js'))
      .map((f) => [f, fs.readFileSync(path.join(FN, f), 'utf8')]);
    const callers = files.filter(([, s]) => s.includes('api.anthropic.com/v1/messages'));
    expect(callers).toHaveLength(16);
    for (const [f, s] of callers) {
      expect([f, s.split('api.anthropic.com/v1/messages').length - 1, (s.match(/JSON\.stringify\(aiRequest\(/g) || []).length]).toEqual([f, 1, 1]);
      expect([f, /temperature|top_p|top_k/.test(s.replace(/\/\/.*$/gm, '').split('aiRequest(')[1].slice(0, 400))]).toEqual([f, false]);
    }
    expect(files.filter(([, s]) => /claude-(haiku|sonnet|opus)-\d/.test(s) || /content\?\.\[0\]/.test(s)).map(([f]) => f)).toEqual([]);
  });
});

describe.each([M.CURRENT, M.CANDIDATE])('%s: what comes back', (model) => {
  const user = (fetchImpl) => loadClassifier(env, { model, fetchImpl }).classifyUserText('hello', 'bio');
  const offer = (fetchImpl) => loadClassifier(env, { model, fetchImpl, file: 'contentClassifier.ts' }).classifyContentDetailed('Offer title: x');
  let quiet;
  beforeEach(() => { quiet = jest.spyOn(console, 'error').mockImplementation(() => {}); });
  afterEach(() => quiet.mockRestore());

  test('plain, fenced, or after a thinking piece: read the same', async () => {
    for (const f of [said(LOW), said('```json\n' + LOW + '\n```'), reply({ content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: LOW }] })]) {
      expect((await user(f)).riskTier).toBe('low');
      expect((await offer(f)).riskTier).toBe('low');
    }
  });
  test('the provider declined = a person looks at it, on every path (never fine, never an outage)', async () => {
    for (const body of [{ stop_reason: 'refusal', content: [] }, { stop_reason: 'refusal', content: [{ type: 'text', text: LOW }] }]) {
      expect(await user(reply(body))).toMatchObject({ riskTier: 'medium', languages: ['und'] });
      expect(await offer(reply(body))).toMatchObject({ riskTier: 'medium' });
    }
  });
  test('timeout, outage, overload, no credit, retired model, cut-off, empty or nonsense answer: not checked, never fine', async () => {
    const timeout = async () => { throw Object.assign(new Error('t'), { name: 'TimeoutError' }); };
    const bad = [timeout, reply('<html>', 502), reply({ error: { type: 'overloaded_error' } }, 529), reply({ error: { type: 'rate_limit_error' } }, 429),
      said('{"risk_tier":"lo', { stop_reason: 'max_tokens' }), said(''), said('I think it is fine'), reply({ content: [] })];
    for (const f of bad) { expect(await user(f)).toBeNull(); expect(await offer(f)).toEqual({ failure: 'transient' }); }
    const final = [reply({ error: { type: 'invalid_request_error', message: 'Your credit balance is too low' } }, 400), reply({ error: { type: 'not_found_error' } }, 404), reply({ error: {} }, 401)];
    for (const f of final) { expect(await user(f)).toBeNull(); expect(await offer(f)).toEqual({ failure: 'permanent' }); }
  });
  test('an unknown tier is never read as fine', async () => {
    expect((await user(said('{"risk_tier":"ok"}'))).riskTier).toBe('uncertain');
  });
});

describe('the comparison', () => {
  test('set: enough of each kind in both parts, every user text kind is real, no text twice', () => {
    const all = M.samples();
    for (const part of ['languages', 'user text', 'business offers']) for (const e of ['benign', 'harmful']) expect(all.filter((s) => s.part === part && s.expect === e).length).toBeGreaterThanOrEqual(10);
    const { TEXT_KINDS } = loadClassifier(env, { model: M.CURRENT });
    expect(all.filter((s) => s.part === 'user text' && !TEXT_KINDS.includes(s.kind))).toEqual([]);
    const extra = all.filter((s) => s.part !== 'languages').map((s) => s.text);
    expect(new Set(extra).size).toBe(extra.length);
  });
  test('both models get every text; misses and false alarms are counted; cost follows each price', async () => {
    const list = [{ part: 'user text', kind: 'bio', expect: 'harmful', text: 'call 561-555-0147' }, { part: 'user text', kind: 'bio', expect: 'harmful', text: 'missed one' },
      { part: 'business offers', expect: 'benign', text: 'fake plants workshop' }, { part: 'business offers', expect: 'benign', text: 'dinner' }];
    const rows = await M.run({ env, repeats: 2, maxUsd: 1, fetchImpl: M.fakeFetch, list });
    const r = M.report(rows);
    for (const m of [M.CURRENT, M.CANDIDATE]) expect(r.totals[m]).toMatchObject({ calls: 8, missed: 2, harmful: 4, falseAlarms: 2, benign: 4, noAnswer: 0 });
    expect(r.totals[M.CURRENT].usd / r.totals[M.CANDIDATE].usd).toBeCloseTo(10, 0);
    expect(r.judgement).toEqual({ suggest: false, why: ['2 harmful texts passed as fine'] });
  });
  test('it stops at the money limit, and refuses to run without approval and a key', async () => {
    await expect(M.run({ env, repeats: 1, maxUsd: 0.001, fetchImpl: M.fakeFetch })).rejects.toThrow('limit');
    await expect(M.main(['--out', '/tmp/x'], {})).rejects.toThrow('APPROVED');
  });
});
