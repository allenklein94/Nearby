// Owner F4 (2026-12-19): the real PostHog SDK, with storage in memory and fetch captured; nothing leaves the machine.
import fs from 'fs';
import path from 'path';
import PostHog, { PostHogPersistedProperty } from 'posthog-react-native';
import { KEPT_ACROSS_RESET, ANALYTICS_OPTIONS, ANALYTICS_EVENT_PROPERTIES, resetAnalyticsIdentity, scrubAnalyticsEvent } from './analytics';

jest.mock('react-native', () => ({
  Platform: { OS: 'ios', select: (o) => o.ios ?? o.default, Version: '26.0' }, NativeModules: {}, TurboModuleRegistry: { get: () => null },
  AppState: { currentState: 'active', addEventListener: () => ({ remove() {} }) }, Linking: { getInitialURL: async () => null },
  Dimensions: { get: () => ({ width: 1, height: 1 }) }, StyleSheet: { create: (s) => s }, View: 'View', Text: 'Text',
}));

const UID = '3b241101-e2bb-4255-8caf-4136c566a962';
let sent;
const client = () => {
  const c = new PostHog('phc_test', { ...ANALYTICS_OPTIONS, persistence: 'memory', captureAppLifecycleEvents: false, flushAt: 1000, flushInterval: 0, disableCompression: true, fetchRetryCount: 0 });
  c.fetch = async (url, o) => { sent.push({ url, body: JSON.parse(o.body) }); return { status: 200, text: async () => '{}', json: async () => ({}), headers: { get: () => null } }; };
  return c;
};
const events = () => sent.flatMap((s) => s.body.batch || []);
beforeEach(() => { sent = []; });

test('what is sent: allowed properties only, no account, object, link or phone details, no person profile', async () => {
  const c = client();
  await c.ready();
  c.capture('gathering_interest_expressed', { source: 'detail_screen', status: UID, gatheringId: UID, section: 'breakup', url: `nearby://gathering/${UID}` });
  await c.flush();
  const [e] = events();
  expect(e.properties.source).toBe('detail_screen');
  for (const k of ['gatheringId', 'section', 'url', 'status', '$timezone', '$locale', '$device_name', '$device_manufacturer', '$os_version', '$set', '$set_once', '$ip']) expect(e.properties).not.toHaveProperty(k);
  expect(e.$set).toBeUndefined();
  expect(e.properties.$process_person_profile).toBe(false);
  expect(e.properties.$geoip_disable).toBe(true);
  expect(sent.every((s) => /\/batch/.test(s.url))).toBe(true); // no feature-flag, survey or config request carries the id
  expect(JSON.stringify(sent).split(UID)).toHaveLength(1);
});

test('sign-out: distinct, device and session ids are all new', async () => {
  const c = client();
  await c.ready();
  c.capture('a');
  expect(resetAnalyticsIdentity(c)).toBe(true);
  c.capture('b');
  await c.flush();
  const [a, b] = events();
  expect(a.distinct_id || a.properties.distinct_id).toBeTruthy();
  const ids = (e) => [e.distinct_id, e.properties.distinct_id, e.properties.$device_id, e.properties.$session_id].filter(Boolean);
  expect(ids(a).length).toBeGreaterThanOrEqual(2);
  expect(ids(b).some((i) => ids(a).includes(i))).toBe(false);
});

test('the kept keys are the SDK\'s version markers', () => {
  expect(KEPT_ACROSS_RESET).toEqual([PostHogPersistedProperty.InstalledAppBuild, PostHogPersistedProperty.InstalledAppVersion]);
});

test('never throws; a missing client is fine', () => {
  expect(resetAnalyticsIdentity(undefined)).toBe(false);
  expect(resetAnalyticsIdentity({ reset() { throw new Error('x'); } })).toBe(false);
  expect(scrubAnalyticsEvent(null)).toBeNull();
});

test('no screen names a person or an object to analytics, and only this file configures it', () => {
  const SRC = path.join(__dirname, '..');
  const files = [];
  (function walk(d) { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) walk(p); else if (/\.js$/.test(f.name) && !/\.test\.js$/.test(f.name)) files.push(p); } }(SRC));
  for (const f of files) {
    const s = fs.readFileSync(f, 'utf8');
    expect([f, /posthog\??\.(identify|alias|group|register|setPersonProperties|screen)\(/i.test(s)]).toEqual([f, false]);
    expect([f, /posthog\??\.capture\([^)]*\b(\w*Id|email|phone|name)\b/i.test(s)]).toEqual([f, false]);
  }
  expect(fs.readFileSync(path.join(SRC, '../App.js'), 'utf8')).toMatch(/options: ANALYTICS_OPTIONS/);
  expect(fs.readFileSync(path.join(SRC, 'context/AuthContext.js'), 'utf8')).toMatch(/resetAnalytics: \(\) => resetAnalyticsIdentity/);
  expect(ANALYTICS_EVENT_PROPERTIES).toEqual(['source', 'status', 'service']);
});
