// 20270447 guard: the guest pages print only screened or template text; the migration's allow-lists = the app's templates.
import fs from 'fs';
import path from 'path';
import { GUEST_PAGE_TEMPLATES, isTemplateNightTitle } from '../utils/guestPageText';

const root = path.join(__dirname, '..', '..');
const sql = fs.readFileSync(path.join(root, 'supabase/migrations/20270447_public_guest_text.sql'), 'utf8');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

function sqlArray(fn) {
  const body = sql.split(`function private.${fn}()`)[1].split('$function$;')[0].split('array[')[1];
  return [...body.matchAll(/'((?:[^']|'')*)'/g)].map((m) => m[1].replace(/''/g, "'")).sort();
}

describe('guest pages show only screened or template text (20270447)', () => {
  test('the allow-lists are exactly the app templates (regenerate the migration lists when templates change)', () => {
    expect(sqlArray('public_guest_template_titles')).toEqual(GUEST_PAGE_TEMPLATES.titles);
    expect(sqlArray('public_guest_template_labels')).toEqual(GUEST_PAGE_TEMPLATES.labels);
    expect(GUEST_PAGE_TEMPLATES.titles.length).toBeGreaterThan(10);
    expect(isTemplateNightTitle('Your Date Night')).toBe(true);
    expect(isTemplateNightTitle('Click here to verify your account')).toBe(false);
  });

  test('every creator-typed field the two guest readers print goes through the one rule', () => {
    const occ = sql.split('function public.get_public_occasion_group_plan_guest_view')[1].split('$function$;')[0];
    expect(occ).toMatch(/'title', private\.public_guest_text_or_null\('occasion_group_plans'/);
    expect(occ).toMatch(/private\.public_guest_text_or_null\('occasion_group_plan_options', o\.id, 'label'/);
    const night = sql.split('function public.get_public_shared_night')[1].split('$function$;')[0];
    expect(night).toMatch(/'title', private\.public_guest_text_or_null\('plans'/);
    const stops = sql.split('function public._night_stops_json')[1].split('$function$;')[0];
    expect(stops).toMatch(/component_label = any\(private\.public_guest_template_labels\(\)\)/);
    expect((stops.match(/moderation_state = 'visible'/g) || []).length).toBe(2);
  });

  test('the pages fall back to their neutral line when a text is withheld', () => {
    expect(read('docs/occasion-invite.html')).toMatch(/preview\.title \? "You're invited to " \+ preview\.title : "You're invited!"/);
    expect(read('docs/shared-night.html')).toMatch(/n\.title \|\| 'A night out'/);
  });

  test('the app screens these texts before saving, best-effort (never blocks the save)', () => {
    expect(read('src/services/occasionGroupPlans.js')).toMatch(/await screenForGuestPage\(\[title\]\);[^\n]*\n\s*const \{ data, error \} = await supabase\.rpc\('create_occasion_group_plan'/);
    expect(read('src/services/occasionGroupPlans.js')).toMatch(/await screenForGuestPage\(\[label\]\);[^\n]*\n\s*const \{ data, error \} = await supabase\.rpc\('propose_occasion_option'/);
    expect(read('src/services/plans.js')).toMatch(/if \(!isTemplateNightTitle\(title\)\) await screenForGuestPage\(\[title\]\);/);
  });
});

describe('screenForGuestPage', () => {
  beforeEach(() => jest.resetModules());

  test('never throws and gives up after its limit', async () => {
    jest.useFakeTimers();
    jest.doMock('../services/supabase', () => ({
      supabase: { auth: { getSession: () => new Promise(() => {}) } }, functionUrl: (n) => n,
    }));
    const { screenForGuestPage } = require('../services/userContentScreening');
    const p = screenForGuestPage(['My plan'], 50);
    jest.advanceTimersByTime(60);
    await expect(p).resolves.toBe('unavailable');
    jest.useRealTimers();
  });

  test('nothing to screen = none, no call', async () => {
    const getSession = jest.fn();
    jest.doMock('../services/supabase', () => ({ supabase: { auth: { getSession } }, functionUrl: (n) => n }));
    const { screenForGuestPage } = require('../services/userContentScreening');
    await expect(screenForGuestPage(['  ', null])).resolves.toBe('none');
    expect(getSession).not.toHaveBeenCalled();
  });
});
