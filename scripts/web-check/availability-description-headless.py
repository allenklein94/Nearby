# Availability description: does a long description fit everywhere the business website shows or edits it? (owner 2026-12-18:
# "availability description cut off"; reproduce in a browser at several widths before asking for a screenshot.)
# Supabase is fully mocked (no network). Run with the local Playwright venv:
#   SITE=<dir holding Nearby/business> OUT=<dir> /workspaces/.nearby-verify/pwvenv/bin/python scripts/web-check/availability-description-headless.py
# Checks at 320 / 390 / 768 / 1440 px, light: (1) the posted card shows the whole description, wrapped, nothing clipped;
# (2) the Post Availability sheet's description box shows everything typed (grows, or nothing hidden past its edge);
# (3) no horizontal page scroll, no page errors.
import json, os, subprocess, sys, time
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright

SITE = os.environ.get('SITE', '/site'); OUT = os.environ.get('OUT', '/out'); PORT = 8767
srv = subprocess.Popen([sys.executable, '-m', 'http.server', str(PORT), '--directory', SITE], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(1)
BASE = f'http://127.0.0.1:{PORT}/Nearby/business/'
REF = 'enmosvippabmuqslzrox'
UID = '11111111-1111-4111-8111-111111111111'
PARTNER = '22222222-2222-4222-8222-222222222222'
LONG = ('Four window tables free between 5 and 7 tonight. Includes a shared starter of the chef\'s choice, still or sparkling water, '
        'and a 15% discount on any bottle of wine from the list. Please arrive within 15 minutes of the time you choose; we hold '
        'the table for you. Dogs welcome on the terrace. END-OF-DESCRIPTION')
USER = {'id': UID, 'aud': 'authenticated', 'role': 'authenticated', 'phone': '15615550199', 'app_metadata': {'provider': 'phone'}, 'user_metadata': {}}
SESSION = {'access_token': 'mock.mock.mock', 'token_type': 'bearer', 'expires_in': 3600, 'expires_at': int(time.time()) + 3600,
           'refresh_token': 'mock-refresh', 'user': USER}
PROFILE = {'id': UID, 'display_name': 'Web Owner (test)', 'birthdate': '1990-01-01', 'photo_url': f'{UID}/p.jpg', 'is_admin': False,
           'managed_partner_id': PARTNER}
POSTING = {'id': '55555550-5555-4555-8555-555555555555', 'partner_id': PARTNER, 'title': 'Window tables tonight (mock)', 'description': LONG,
           'category': 'Coffee', 'capacity': 4, 'remaining_capacity': 4, 'price': None, 'status': 'active',
           'starts_at': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime(time.time() + 3600)),
           'ends_at': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime(time.time() + 3 * 3600))}
results = []
def check(name, ok, detail=''):
    results.append({'check': name, 'ok': bool(ok), 'detail': detail})
    print(('PASS ' if ok else 'FAIL ') + name + (f'  [{detail}]' if detail else ''), flush=True)

def page_for(browser, width, locale=None):
    ctx = browser.new_context(viewport={'width': width, 'height': 800}, **({'locale': locale} if locale else {}))
    page = ctx.new_page(); errors = []
    page.on('pageerror', lambda e: errors.append('pageerror: ' + str(e)[:200]))
    page.on('console', lambda m: errors.append('console: ' + m.text[:200]) if m.type == 'error' and 'ERR_INTERNET_DISCONNECTED' not in m.text else None)
    def handle(route):
        req = route.request; path = urlparse(req.url).path
        single = 'vnd.pgrst.object' in (req.headers.get('accept') or '')
        def body(rows):
            if single:
                if not rows: return route.fulfill(status=406, content_type='application/json', body=json.dumps({'code': 'PGRST116', 'message': 'no rows'}))
                return route.fulfill(status=200, content_type='application/json', body=json.dumps(rows[0]))
            return route.fulfill(status=200, content_type='application/json', body=json.dumps(rows))
        if '/auth/v1/user' in path: return route.fulfill(status=200, content_type='application/json', body=json.dumps(USER))
        if '/auth/v1/' in path: return route.fulfill(status=200, content_type='application/json', body='{}')
        if path.endswith('/rest/v1/profiles') or path.endswith('/rpc/get_my_profile'): return body([PROFILE])
        if path.endswith('/rpc/get_my_business_availability'): return body([POSTING])
        if path.endswith('/rest/v1/brand_partners'):
            return body([{'id': PARTNER, 'name': 'Test Cafe (mock)', 'category': 'food_drink', 'subcategory': 'Coffee', 'is_active': True}])
        return body([])
    page.route('**/*', lambda route: route.continue_() if route.request.url.startswith(f'http://127.0.0.1:{PORT}/') else route.abort('internetdisconnected'))
    page.route('**/*.supabase.co/**', handle)
    page.route_web_socket('**/*', lambda ws: None)  # answered here, never connected onward
    page.add_init_script(f"localStorage.setItem('sb-{REF}-auth-token', {json.dumps(json.dumps(SESSION))});")
    page.goto(BASE, wait_until='networkidle'); page.wait_for_timeout(2500)
    return ctx, page, errors

# Is an element's text fully visible: nothing past its own box and no clipping ancestor cuts it off?
CLIP_JS = '''(el) => {
  const r = el.getBoundingClientRect();
  let n = el, clipped = null;
  while (n && n !== document.body) {
    const s = getComputedStyle(n);
    if (/(hidden|clip|scroll|auto)/.test(s.overflow + s.overflowY + s.overflowX) && n !== el) {
      const p = n.getBoundingClientRect();
      if (r.bottom > p.bottom + 1 || r.right > p.right + 1 || r.left < p.left - 1) { clipped = {tag: n.tagName, p: [p.left, p.right, p.bottom]}; if (!/(scroll|auto)/.test(s.overflowY)) break; clipped = null; }
    }
    n = n.parentElement;
  }
  const s = getComputedStyle(el);
  return { own: el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1, clamp: s.webkitLineClamp, textOverflow: s.textOverflow,
           clipped, box: [Math.round(r.left), Math.round(r.right), Math.round(r.height)] };
}'''

with sync_playwright() as p:
    # WebSockets bypass page.route: without these two, the mocked check opened real Realtime connections (found 2026-12-18).
    b = p.chromium.launch(args=['--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1'])
    for width in (320, 390, 768, 1440):
        tag = f'[{width}px]'
        ctx, pg, errors = page_for(b, width)
        try:
            av = pg.locator('[role=tab]').nth(3); av.scroll_into_view_if_needed(); av.click(); pg.wait_for_timeout(1500)
            pg.screenshot(path=f'{OUT}/avail_card_{width}.png', full_page=True)
            card_title = pg.get_by_text('Window tables tonight (mock)', exact=True)
            check(f'{tag} posting card renders', card_title.count() > 0)
            desc = pg.get_by_text('END-OF-DESCRIPTION', exact=False)
            check(f'{tag} card shows the description', desc.count() > 0, 'description not rendered on the card' if desc.count() == 0 else '')
            if desc.count():
                m = desc.first.evaluate(CLIP_JS)
                check(f'{tag} card description fully visible (wrapped, not clipped)', not m['own'] and not m['clipped'] and m['clamp'] in ('none', '', None), json.dumps(m))
            check(f'{tag} no horizontal page scroll (card)', pg.evaluate('document.documentElement.scrollWidth <= window.innerWidth + 1'))
            # Post Availability sheet: type the long description
            btn = pg.get_by_text('Post Availability', exact=False)
            btn.first.click(); pg.wait_for_timeout(1000)
            box = pg.locator('textarea').first
            box.fill(LONG); pg.wait_for_timeout(500)
            pg.screenshot(path=f'{OUT}/avail_sheet_{width}.png', full_page=False)
            m = box.evaluate('(el) => ({ scrollH: el.scrollHeight, clientH: el.clientHeight, w: el.getBoundingClientRect().width })')
            check(f'{tag} sheet description box shows everything typed (no hidden text inside it)', m['scrollH'] <= m['clientH'] + 2, json.dumps(m))
            check(f'{tag} sheet keeps the whole value', box.input_value() == LONG)
            check(f'{tag} no horizontal page scroll (sheet)', pg.evaluate('document.documentElement.scrollWidth <= window.innerWidth + 1'))
        except Exception as e:
            check(f'{tag} measured', False, str(e)[:200])
        check(f'{tag} no page errors', not errors, '; '.join(errors[:3]))
        ctx.close()
    # Section tabs on phone widths (found 2026-12-18 at 320 px: "Opportunities" drawn over "Bookings"): in several languages,
    # no label overlaps another, none is cut, the page never scrolls sideways, and the last tab can be reached and opened.
    TABS_JS = '''() => [...document.querySelectorAll('[role=tab]')].map((t) => { const l = t.querySelectorAll('div')[1] || t;
        const r = l.getBoundingClientRect(); return { x: r.left, r: r.right, h: r.height, cut: l.scrollWidth > l.clientWidth + 1 || l.scrollHeight > l.clientHeight + 1 || r.height < 8, text: l.textContent }; })'''
    for locale in ('en-US', 'de-DE', 'es-ES', 'fr-FR', 'tl-PH', 'ru-RU', 'zh-CN'):
        for width in (320, 375, 390, 430):
            tag = f'[tabs {locale} {width}px]'
            ctx, pg, errors = page_for(b, width, locale)
            try:
                tabs = pg.evaluate(TABS_JS)
                tabs.sort(key=lambda t: t['x'])
                overlap = [f"{a['text']}|{c['text']}" for a, c in zip(tabs, tabs[1:]) if a['r'] > c['x'] + 1]
                check(f'{tag} 5 tabs, no label overlaps another', len(tabs) == 5 and not overlap, ', '.join(overlap))
                check(f'{tag} every label drawn in full (not cut, not squeezed to nothing)', not [t for t in tabs if t['cut']], ', '.join(f"{t['text']}:{t['h']:.0f}px" for t in tabs if t['cut']))
                check(f'{tag} page never scrolls sideways', pg.evaluate('document.documentElement.scrollWidth <= window.innerWidth + 1'))
                last = pg.locator('[role=tab]').nth(4)
                last.scroll_into_view_if_needed(); last.click(); pg.wait_for_timeout(600)
                check(f'{tag} last tab reachable and selected', last.get_attribute('aria-selected') == 'true')
                if width == 320: pg.screenshot(path=f'{OUT}/tabs_{locale}_{width}.png', clip={'x': 0, 'y': 0, 'width': width, 'height': 280})
            except Exception as e:
                check(f'{tag} measured', False, str(e)[:200])
            check(f'{tag} no page errors', not errors, '; '.join(errors[:3]))
            ctx.close()
    b.close()
srv.terminate()
json.dump(results, open(f'{OUT}/availability-description.json', 'w'), indent=1)
fails = [r for r in results if not r['ok']]
print(f'{len(results) - len(fails)}/{len(results)} passed')
