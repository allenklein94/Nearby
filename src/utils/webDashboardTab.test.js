// F2: a refresh of the business website keeps the dashboard tab (utils/webDashboardTab.js).
import fs from 'fs';
import path from 'path';
import { clearDashboardTab, initialDashboardTab, readDashboardTab, writeDashboardTab } from './webDashboardTab';
import { signOutOfWebsite } from '../services/webSignOut';

jest.mock('../services/supabase', () => ({ supabase: { auth: {} } }));
jest.mock('../services/formDrafts', () => ({ formDrafts: { clearUser: async () => 0 } }));

function fakeWindow(search = '', hash = '') {
  const w = {
    location: { pathname: '/business/', search, hash },
    history: {
      state: { k: 1 },
      calls: [],
      replaceState(state, _t, url) {
        this.calls.push({ state, url });
        const u = new URL(url, 'https://x.example');
        w.location.search = u.search;
        w.location.hash = u.hash;
      },
      pushState() { throw new Error('a tab switch must never add history'); },
    },
    sessionStorage: { removeItem() {} },
  };
  return w;
}

test('every tab round-trips through the address; Home leaves no parameter', () => {
  for (const tab of ['opportunities', 'bookings', 'offers', 'profile']) {
    const w = fakeWindow();
    writeDashboardTab(tab, w);
    expect(w.location.search).toBe(`?tab=${tab}`);
    expect(readDashboardTab(w)).toBe(tab);
  }
  const w = fakeWindow('?tab=profile');
  writeDashboardTab('home', w);
  expect(w.location.search).toBe('');
  expect(readDashboardTab(w)).toBeNull();
});

test('replaceState only (no history entries), keeps its state, other parameters and the hash', () => {
  const w = fakeWindow('?n=business_opportunity_received&r=abc', '#x');
  writeDashboardTab('offers', w);
  expect(w.history.calls).toHaveLength(1);
  expect(w.history.calls[0].state).toEqual({ k: 1 });
  expect(w.location.search).toBe('?n=business_opportunity_received&r=abc&tab=offers');
  expect(w.location.hash).toBe('#x');
  writeDashboardTab('offers', w); // unchanged = no call
  expect(w.history.calls).toHaveLength(1);
});

test('unknown, injected or missing values are ignored', () => {
  expect(readDashboardTab(fakeWindow('?tab=admin'))).toBeNull();
  expect(readDashboardTab(fakeWindow('?tab=<script>'))).toBeNull();
  expect(readDashboardTab(null)).toBeNull();
  const w = fakeWindow('?tab=bookings');
  writeDashboardTab('inbox_modal', w);
  expect(w.location.search).toBe('');
  expect(() => writeDashboardTab('profile', { location: null })).not.toThrow();
});

test('an explicit destination (push, email link) wins over the remembered tab', () => {
  expect(initialDashboardTab('opportunities', 'profile')).toBe('opportunities');
  expect(initialDashboardTab(undefined, 'profile')).toBe('profile');
  expect(initialDashboardTab(undefined, null)).toBe('home');
});

test('sign-out removes the remembered tab', async () => {
  const w = fakeWindow('?tab=profile');
  await signOutOfWebsite({ auth: { getSession: async () => ({ data: { session: null } }), signOut: async () => ({}) }, win: w });
  expect(w.location.search).toBe('');
  clearDashboardTab(w);
  expect(w.location.search).toBe('');
});

test('the dashboard reads it on the website only, and writes it whenever the tab changes', () => {
  const src = fs.readFileSync(path.join(__dirname, '../screens/BusinessDashboardScreen.js'), 'utf8');
  expect(src).toMatch(/initialDashboardTab\(route\?\.params\?\.initialSection, Platform\.OS === 'web' \? readDashboardTab\(\) : null\)/);
  expect(src).toMatch(/if \(Platform\.OS === 'web'\) writeDashboardTab\(section\);\n  \}, \[section\]\);/);
});
