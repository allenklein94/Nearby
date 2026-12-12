import fs from 'fs';
import path from 'path';
import { subscriptionKeepsCharging, providerDeletionNotice } from './deletionSubscriptionNotice';

describe('account deletion never implies a store subscription is cancelled (Round 6)', () => {
  test('active + renewing (or unknown renewal) = warn', () => {
    expect(subscriptionKeepsCharging({ unavailable: false, active: true, willRenew: true })).toBe(true);
    expect(subscriptionKeepsCharging({ unavailable: false, active: true, willRenew: null })).toBe(true);
  });
  test('cancelled, inactive, unreadable = no line', () => {
    expect(subscriptionKeepsCharging({ unavailable: false, active: true, willRenew: false })).toBe(false);
    expect(subscriptionKeepsCharging({ unavailable: false, active: false })).toBe(false);
    expect(subscriptionKeepsCharging({ unavailable: true, active: false })).toBe(false);
    expect(subscriptionKeepsCharging(null)).toBe(false);
  });
  test('a provider deletion that failed is told as pending, never as done', () => {
    expect(providerDeletionNotice({ providerDeletion: 'pending' })).toBe('pending');
    expect(providerDeletionNotice({ providerDeletion: 'done' })).toBe(null);
    expect(providerDeletionNotice({ providerDeletion: 'not_configured' })).toBe(null);
  });
  test('Settings wires the warning, the store link and the pending notice', () => {
    const s = fs.readFileSync(path.join(__dirname, '../screens/SettingsScreen.js'), 'utf8');
    expect(s).toMatch(/subscriptionKeepsCharging\(subscription\)/);
    expect(s).toMatch(/openSubscriptionManagement\(subscription\?\.managementURL/);
    expect(s).toMatch(/providerDeletionNotice\(result\) === 'pending'/);
    const a = fs.readFileSync(path.join(__dirname, '../services/account.js'), 'utf8');
    expect(a).toMatch(/providerDeletion: result\.providerDeletion/);
  });
  test('delete-account records a failed provider deletion and never returns done for it', () => {
    const f = fs.readFileSync(path.join(__dirname, '../../supabase/functions/delete-account/index.ts'), 'utf8');
    expect(f).toMatch(/note_provider_deletion/);
    expect(f).toMatch(/const confirmed = status === 404;/);
    expect(f).toMatch(/return confirmed \? 'done' : accepted \? 'requested' : 'pending'/);
    expect(f).not.toMatch(/retry by hand/);
  });
});
