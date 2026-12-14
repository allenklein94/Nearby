const fs = require('fs');
const os = require('os');
const path = require('path');
const { buildAddNumberPatch, buildRemoveNumberPatch, buildRenewalPatch, changedKeys, main } = require('./renew-test-otp');

const NOW = new Date('2026-12-02T12:00:00Z');
const CFG = { sms_test_otp: '15551234567=123456', sms_test_otp_valid_until: '2026-11-28T00:00:00Z', external_email_enabled: true, disable_signup: true };

describe('renew-test-otp: what it sends', () => {
  test('only the unchanged list + the new expiry', () => {
    expect(buildRenewalPatch(CFG, '2026-12-09', NOW)).toEqual({ sms_test_otp: CFG.sms_test_otp, sms_test_otp_valid_until: '2026-12-09T23:59:59.000Z' });
  });
  test('never creates a test number', () => {
    expect(() => buildRenewalPatch({ sms_test_otp: '' }, '2026-12-09', NOW)).toThrow(/nothing to renew/);
    expect(() => buildRenewalPatch({}, '2026-12-09', NOW)).toThrow(/nothing to renew/);
  });
  test('refuses past, malformed and too-far dates', () => {
    expect(() => buildRenewalPatch(CFG, '2026-12-01', NOW)).toThrow(/future/);
    expect(() => buildRenewalPatch(CFG, '12/09/2026', NOW)).toThrow(/YYYY-MM-DD/);
    expect(() => buildRenewalPatch(CFG, '2026-12-17', NOW)).toThrow(/14 days/);
  });
});

describe('renew-test-otp: other settings', () => {
  test('expiry alone = no change reported', () => {
    expect(changedKeys(CFG, { ...CFG, sms_test_otp_valid_until: 'x' })).toEqual([]);
  });
  test('any other difference is named', () => {
    expect(changedKeys(CFG, { ...CFG, disable_signup: false, new_key: 1 })).toEqual(['disable_signup', 'new_key']);
  });
});

describe('renew-test-otp: production and token gates', () => {
  let dir;
  const env = () => ({ NEARBY_STAGING_REF: 'hxsioiiulubavhogzipo', NEARBY_STAGING_AUTH_TOKEN_FILE: path.join(dir, 'staging-auth-token') });
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'otp-')); fs.writeFileSync(path.join(dir, 'staging-auth-token'), 'tok-auth\n'); });
  const fetcher = (prodStatus, calls) => async (url, opts) => {
    calls.push([url, opts.method]);
    if (url.includes('enmosvippabmuqslzrox')) return { status: prodStatus, text: async () => '{}' };
    return { status: 200, text: async () => JSON.stringify(CFG) };
  };

  test('production answering = nothing read or written on staging', async () => {
    const calls = [];
    await expect(main(['renew', '--until=2026-12-09', '--apply'], env(), fetcher(200, calls))).rejects.toThrow(/must be refused/);
    expect(calls).toHaveLength(1);
  });
  test('dry run never writes', async () => {
    const calls = [];
    jest.spyOn(console, 'log').mockImplementation(() => {});
    await main(['renew', `--until=${new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10)}`], env(), fetcher(403, calls)); // always 3 days ahead
    expect(calls.map((c) => c[1])).toEqual(['GET', 'GET']);
  });
  test('the ordinary staging token or the account token is refused', async () => {
    fs.writeFileSync(path.join(dir, 'staging-access-token'), 'tok-auth\n');
    await expect(main(['status'], env(), fetcher(403, []))).rejects.toThrow(/ordinary staging token/);
    fs.unlinkSync(path.join(dir, 'staging-access-token'));
    await expect(main(['status'], { ...env(), SUPABASE_ACCESS_TOKEN: 'tok-auth' }, fetcher(403, []))).rejects.toThrow(/account-wide/);
  });
  test('the combined token is allowed only with NEARBY_STAGING_COMBINED_TOKEN=1 (account token still refused)', async () => {
    fs.writeFileSync(path.join(dir, 'staging-access-token'), 'tok-auth\n');
    const calls = [];
    await expect(main(['status'], { ...env(), NEARBY_STAGING_COMBINED_TOKEN: 'yes' }, fetcher(403, []))).rejects.toThrow(/ordinary staging token/);
    await expect(main(['status'], { ...env(), NEARBY_STAGING_COMBINED_TOKEN: '1', SUPABASE_ACCESS_TOKEN: 'tok-auth' }, fetcher(403, []))).rejects.toThrow(/account-wide/);
    await main(['status'], { ...env(), NEARBY_STAGING_COMBINED_TOKEN: '1' }, fetcher(403, calls)).catch(() => {});
    expect(calls.length).toBeGreaterThan(0);
    fs.unlinkSync(path.join(dir, 'staging-access-token'));
  });
  test('production ref as staging = refused', async () => {
    await expect(main(['status'], { ...env(), NEARBY_STAGING_REF: 'enmosvippabmuqslzrox' }, fetcher(403, []))).rejects.toThrow(/PRODUCTION/);
  });
});

describe('renew-test-otp: add/remove an existing account number (owner 2026-12-14)', () => {
  const FUT = { ...CFG, sms_test_otp: '15615550177=111111', sms_test_otp_valid_until: '2099-01-01T00:00:00Z' };
  test('adds only that number, keeps the rest and the expiry', () => {
    expect(buildAddNumberPatch(FUT, '+15615550115', '222222')).toEqual({ sms_test_otp: '15615550177=111111,15615550115=222222', sms_test_otp_valid_until: FUT.sms_test_otp_valid_until });
  });
  test('refuses a real (non 555-01xx) number, a duplicate, a bad code, an expired list', () => {
    expect(() => buildAddNumberPatch(FUT, '15615551234', '222222')).toThrow(/fictional/);
    expect(() => buildAddNumberPatch(FUT, '15615550177', '222222')).toThrow(/already/);
    expect(() => buildAddNumberPatch(FUT, '15615550115', '12')).toThrow(/6 digits/);
    expect(() => buildAddNumberPatch({ ...FUT, sms_test_otp_valid_until: '2000-01-01T00:00:00Z' }, '15615550115', '222222')).toThrow(/renew first/);
  });
  test('remove takes out only that number and never empties the list', () => {
    const two = { ...FUT, sms_test_otp: '15615550177=111111,15615550115=222222' };
    expect(buildRemoveNumberPatch(two, '15615550115')).toEqual({ sms_test_otp: '15615550177=111111', sms_test_otp_valid_until: FUT.sms_test_otp_valid_until });
    expect(() => buildRemoveNumberPatch(FUT, '15615550177')).toThrow(/empty/);
    expect(() => buildRemoveNumberPatch(FUT, '15615550115')).toThrow(/nothing to remove/);
  });
});

describe('renew-test-otp: auto mode + Actions secret (owner 2026-12-14)', () => {
  const { autoRenewUntil, readToken: rt } = require('./renew-test-otp');
  const now = new Date('2026-12-21T14:00:00Z');
  test('renews only with 6 or fewer days left, to today + 13 (inside the 14-day cap)', () => {
    expect(autoRenewUntil({ sms_test_otp_valid_until: '2026-12-26T23:59:59Z' }, now)).toBe('2027-01-03');
    expect(autoRenewUntil({ sms_test_otp_valid_until: '2026-12-27T23:59:59Z' }, now)).toBe(null);
    expect(autoRenewUntil({ sms_test_otp_valid_until: '2027-01-03T23:59:59Z' }, now)).toBe(null);
    expect(autoRenewUntil({ sms_test_otp_valid_until: '2026-12-01T00:00:00Z' }, now)).toBe('2027-01-03');
    expect(() => autoRenewUntil({}, now)).toThrow(/no test code expiry/);
  });
  test('token from the Actions secret variable, account token still refused', () => {
    expect(rt({ NEARBY_STAGING_AUTH_TOKEN: ' sbp_x \n' })).toBe('sbp_x');
    expect(() => rt({ NEARBY_STAGING_AUTH_TOKEN: 'sbp_x', SUPABASE_ACCESS_TOKEN: 'sbp_x' })).toThrow(/account-wide/);
  });
});
