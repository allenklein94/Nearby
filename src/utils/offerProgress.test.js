import fs from 'fs';
import path from 'path';
import { offerProgress, offersToAnimate, progressKey, rememberShown, PROGRESS_STEPS, businessCardStatus } from './offerProgress';
import { isPipelineOffered } from './businessPipeline';
import { consumerOfferAction } from './primaryAction';
import { presentOffer } from './offerPresentationEngine';
import { SEQUENCES, settleMs, MOTION_BUDGET } from '../motion/motionBudget';
import { notificationDestination } from '../navigation/notificationDestinations';

const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
// 'completed' here = the business confirmed the visit (visit_confirmed_at, 20270430); a customer's own mark is tested apart.
const CONFIRMED_AT = '2026-10-18T12:00:00Z';
const offer = (id, status, request_id = `r-${id}`) => ({ id, status, request_id, business_requests: { status: 'open', expires_at: null }, ...(status === 'completed' ? { visit_confirmed_at: CONFIRMED_AT } : {}) });

describe('owner item 13: Offer sent -> Accepted -> Redeemed from the stored status only', () => {
  it('maps the three path statuses and nothing else', () => {
    expect(PROGRESS_STEPS).toEqual(['sent', 'accepted', 'redeemed']);
    expect(offerProgress(offer('a', 'offered'))).toEqual({ current: 0 });
    expect(offerProgress(offer('a', 'accepted'))).toEqual({ current: 1 });
    // acceptance is not redemption: only `completed` (business-confirmed) lights Redeemed
    expect(offerProgress(offer('a', 'completed'))).toEqual({ current: 2 });
    // 20270430: the customer's own "Mark as done" also stores 'completed', but it is never a redemption
    expect(offerProgress({ ...offer('a', 'accepted'), status: 'completed', customer_done_at: CONFIRMED_AT })).toEqual({ current: 1 });
    for (const s of ['pending', 'declined', 'expired', 'cancelled', 'withdrawn', 'not_chosen', undefined]) {
      expect(offerProgress(offer('a', s))).toBeNull();
    }
    expect(offerProgress(null)).toBeNull();
  });
});

describe('when a step plays its one-time animation', () => {
  it('a plain load (first read or reopen) plays nothing', () => {
    expect(offersToAnimate([offer('a', 'accepted'), offer('b', 'completed')])).toEqual([]);
    const previous = new Map([['a', 'offered']]);
    expect(offersToAnimate([offer('a', 'accepted')], { previous, live: false })).toEqual([]);
  });

  it('live: plays only a forward move seen while open', () => {
    const previous = new Map([['a', 'offered'], ['b', 'accepted'], ['c', 'accepted']]);
    const got = offersToAnimate([offer('a', 'accepted'), offer('b', 'completed'), offer('c', 'accepted'), offer('d', 'accepted')], { previous, live: true });
    expect(got.map((o) => o.id)).toEqual(['a', 'b']); // c unchanged, d never seen before = baseline
  });

  it('live: a move off the path or backwards never plays', () => {
    const previous = new Map([['a', 'offered'], ['b', 'accepted']]);
    expect(offersToAnimate([offer('a', 'withdrawn'), offer('b', 'cancelled')], { previous, live: true })).toEqual([]);
    expect(offersToAnimate([offer('a', 'offered')], { previous: new Map([['a', 'pending']]), live: true })).toEqual([]);
  });

  it('push tap: the named request plays its current Accepted/Redeemed state once', () => {
    const offers = [offer('a', 'accepted', 'R1'), offer('b', 'accepted', 'R2'), offer('c', 'offered', 'R3')];
    expect(offersToAnimate(offers, { focusRequestId: 'R1' }).map((o) => o.id)).toEqual(['a']);
    expect(offersToAnimate(offers, { focusRequestId: 'R3' })).toEqual([]);
  });

  it('never replays what was already shown', () => {
    const o = offer('a', 'accepted', 'R1');
    const shown = new Set([progressKey(o)]);
    expect(offersToAnimate([o], { focusRequestId: 'R1', shown })).toEqual([]);
    expect(offersToAnimate([o], { previous: new Map([['a', 'offered']]), live: true, shown })).toEqual([]);
    // Redeemed is a new transition, so it can still play
    expect(offersToAnimate([offer('a', 'completed', 'R1')], { focusRequestId: 'R1', shown })).toHaveLength(1);
  });

  it('the remembered list stays bounded and deduped', () => {
    expect(rememberShown(['x', 'y'], ['y', 'z'])).toEqual(['x', 'y', 'z']);
    expect(rememberShown(['a', 'b', 'c'], ['d'], 3)).toEqual(['b', 'c', 'd']);
  });
});

describe('motion', () => {
  it('fits the small tier', () => {
    expect(SEQUENCES.offerProgress.tier).toBe('small');
    const ms = settleMs('offerProgress');
    expect(ms).toBeGreaterThanOrEqual(MOTION_BUDGET.small.min);
    expect(ms).toBeLessThanOrEqual(MOTION_BUDGET.small.max);
  });
  it('is arrival-driven: no haptic, Reduce Motion respected', () => {
    const src = read('motion/OfferProgressSteps.js');
    expect(src).not.toMatch(/playHaptic|expo-haptics/);
    expect(src).toMatch(/useReduceMotion/);
  });
});

describe('push + live wiring', () => {
  it('the accepted push opens the dashboard on that card', async () => {
    const d = await notificationDestination({ type: 'business_offer_accepted', request_id: 'R1', offer_id: 'O1' });
    expect(d.name).toBe('BusinessDashboard');
    expect(d.params).toMatchObject({ initialSection: 'requests', focusRequestId: 'R1' });
  });

  it('push wording: "A customer accepted your offer", body = the business-safe summary', () => {
    const sql = read('../supabase/migrations/20270291_offer_accepted_push_wording.sql');
    expect(sql).toMatch(/'A customer accepted your offer',\s*\n\s*coalesce\(public\.business_safe_request_summary\(r\.id\)/);
    expect(sql).not.toMatch(/New customer/);
  });

  it('realtime is scoped to the business, only triggers a re-read, and is removed on blur', () => {
    const src = read('screens/BusinessDashboardScreen.js');
    expect(src).toMatch(/filter: `partner_id=eq\.\$\{partnerId\}`/);
    expect(src).toMatch(/loadOpportunities\(partnerId, \{ live: true \}\)/);
    expect(src).toMatch(/supabase\.removeChannel\(channel\)/);
    expect(src).not.toMatch(/biz_offer_progress[\s\S]{0,400}payload\.new/);
  });

  it('the pipeline tile keeps its wording: "Completed this month" (owner screenshot finding 1, 2026-12-05; was "Completed", item 147)', () => {
    const strings = JSON.parse(read('../scripts/i18n/strings/bizDash2.json'));
    expect(strings.en['pipeline.completed']).toBe('Completed this month');
    expect(strings.en['progress.redeemed']).toBe('Redeemed');
  });
});

// Owner, 2026-10-17 (idea "151"): the business card follows the shared open rule at the exact expiry instant, before the hourly
// sweep stores 'expired'. Customer card, business card and pipeline agree at -1 ms / 0 / +1 ms.
describe('expiry boundary: customer card, business card and pipeline agree (frozen instants)', () => {
  const END = Date.parse('2026-10-17T20:00:00.000-04:00'); // 8:00:00.000 PM, valid_until
  const DEADLINE = Date.parse('2026-10-17T21:00:00.000-04:00');
  const stored = (over = {}) => ({ id: 'o', status: 'offered', request_id: 'r', valid_until: new Date(END).toISOString(),
    business_requests: { status: 'open', expires_at: new Date(DEADLINE).toISOString() }, ...over });
  const views = (o, ms) => {
    const now = new Date(ms);
    return {
      businessSteps: offerProgress(o, now),
      businessStatus: businessCardStatus(o, now),
      pipelineOffered: isPipelineOffered(o, now),
      customerAction: consumerOfferAction(o, { request: o.business_requests, now }).kind,
      customerCard: presentOffer(o, { context: { now } }).card,
    };
  };

  it('1 ms before valid_until: open everywhere ("Offer sent", Offered, accept, open card)', () => {
    expect(views(stored(), END - 1)).toEqual({ businessSteps: { current: 0 }, businessStatus: 'offered', pipelineOffered: true, customerAction: 'accept_offer', customerCard: 'open' });
  });
  it.each([['exactly at', 0], ['1 ms after', 1]])('%s valid_until: closed everywhere ("No longer open", not Offered, no accept, closed card)', (_l, d) => {
    expect(views(stored(), END + d)).toEqual({ businessSteps: null, businessStatus: 'expired', pipelineOffered: false, customerAction: 'view', customerCard: 'closed' });
  });
  it('the request deadline closes it the same way at its exact instant (no valid_until)', () => {
    const o = stored({ valid_until: null });
    expect(views(o, DEADLINE - 1)).toMatchObject({ businessSteps: { current: 0 }, businessStatus: 'offered', pipelineOffered: true, customerAction: 'accept_offer' });
    for (const d of [0, 1]) {
      expect(views(o, DEADLINE + d)).toMatchObject({ businessSteps: null, businessStatus: 'expired', pipelineOffered: false, customerAction: 'view' });
    }
  });
  it('the same instant written in another offset decides the same', () => {
    const o = stored({ valid_until: '2026-10-18T05:45:00.000+05:45' }); // = 8:00 PM -04:00
    expect(views(o, END - 1).businessStatus).toBe('offered');
    expect(views(o, END).businessStatus).toBe('expired');
  });
  it('accepted / redeemed steps and the stored-expired line are unchanged by the clock', () => {
    for (const ms of [END - 1, END, END + 1]) {
      expect(offerProgress(stored({ status: 'accepted' }), new Date(ms))).toEqual({ current: 1 });
      expect(offerProgress(stored({ status: 'completed', visit_confirmed_at: CONFIRMED_AT }), new Date(ms))).toEqual({ current: 2 });
      expect(businessCardStatus(stored({ status: 'expired' }), new Date(ms))).toBe('expired');
      expect(businessCardStatus(stored({ status: 'accepted' }), new Date(ms))).toBe('accepted');
    }
  });
  it('the dashboard status line reads businessCardStatus, and the label stays "No longer open"', () => {
    const src = read('screens/BusinessDashboardScreen.js');
    expect(src).toMatch(/\[businessCardStatus\(o\)\]/);
    expect(src).toMatch(/expired: t\('ui\.bizDash2\.noLongerOpen'\)/);
    expect(src).not.toMatch(/\}\[o\.status\] \?\? o\.status\}/);
  });
});
