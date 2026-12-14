const fs = require('fs');
const path = require('path');
const { evaluate } = require('./credential-expiry-check');

const reg = (expires, extra = {}) => ({ warn_days: 30, credentials: [{ id: 'x', rotate: 'r', expires, ...extra }] });
const now = new Date('2026-12-14T12:00:00Z');

describe('credential expiry check', () => {
  test('levels', () => {
    expect(evaluate(reg('2027-12-13'), now)[0].level).toBe('ok');
    expect(evaluate(reg('2027-01-13'), now)[0].level).toBe('soon');
    expect(evaluate(reg('2026-12-14'), now)[0].level).toBe('soon');
    expect(evaluate(reg('2026-12-13'), now)[0].level).toBe('expired');
    expect(evaluate(reg(null), now)[0].level).toBe('unknown');
    expect(evaluate(reg('never'), now)[0].level).toBe('ok');
  });
  test('per-entry warn_days overrides the default', () => {
    expect(evaluate(reg('2026-12-27', { warn_days: 3 }), now)[0].level).toBe('ok');
    expect(evaluate(reg('2026-12-16', { warn_days: 3 }), now)[0].level).toBe('soon');
  });
  test('bad date refused', () => {
    expect(() => evaluate(reg('13/12/2027'), now)).toThrow(/YYYY-MM-DD/);
  });
  test('the registry holds dates only, never a credential value', () => {
    const raw = fs.readFileSync(path.join(__dirname, 'credential-expiry.json'), 'utf8');
    expect(raw).not.toMatch(/sbp_|ghp_|github_pat_|re_[A-Za-z0-9]{10}|-----BEGIN|AKIA[0-9A-Z]{12}/);
    const r = JSON.parse(raw);
    for (const c of r.credentials) {
      expect(Object.keys(c).sort()).toEqual(expect.arrayContaining(['expires', 'id', 'rotate', 'where']));
      expect(c.expires === null || c.expires === 'never' || c.expires === 'revoked' || /^\d{4}-\d{2}-\d{2}$/.test(c.expires)).toBe(true);
    }
    expect(() => evaluate(r)).not.toThrow();
  });
});

test('a revoked credential is reported, never warned', () => {
  const { evaluate } = require('./credential-expiry-check');
  const [r] = evaluate({ credentials: [{ id: 'x', expires: 'revoked' }] });
  expect(r.level).toBe('ok'); expect(r.text).toMatch(/^revoked/);
});
