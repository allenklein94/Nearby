#!/usr/bin/env python3
"""Bundled cover photos with all outside networking refused (owner, 2026-12-18).

  python covers_offline.py <export dir> <out dir>

1. Covers page: the 24 images decode (real pixels, not a broken image) with every request except the local page refused.
2. The real GatheringDetail + Discover screens: capture.py's invented fixtures answer Supabase, everything else is refused;
   a cover is on screen and no image host (Unsplash, placehold.co) is ever asked for.
react-native-web, not a phone: proves the files, the mapping and the screens' use of them, not iOS's own decoder.
"""
import json, os, re, sys
from urllib.parse import urlparse
HERE = os.path.dirname(os.path.abspath(__file__))
SITE, OUT = sys.argv[1], sys.argv[2]
src = open(os.path.join(HERE, 'capture.py')).read().split("SCREENS = ONLY")[0]
exec(compile(src, 'capture.py', 'exec'))
fails = 0
def check(name, ok, detail=''):
    global fails
    fails += 0 if ok else 1
    print(('PASS ' if ok else 'FAIL ') + name + ('' if ok else f'  {detail}'), flush=True)
IMGS = """() => [...document.querySelectorAll('img')].map(i => ({src: i.currentSrc || i.src, w: i.naturalWidth, h: i.naturalHeight, box: i.getBoundingClientRect().width}))"""
try:
    with sync_playwright() as p:
        b = p.chromium.launch(args=['--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1'])
        for step, name in (('covers', 'Covers'), ('screen', 'GatheringDetail'), ('screen', 'Discover')):
            ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2, locale='en-US', timezone_id='America/New_York',
                                geolocation={'latitude': 26.59, 'longitude': -80.04}, permissions=['geolocation'])  # Discover needs one
            page = ctx.new_page(); outside = []; errors = []
            page.route_web_socket('**/*', lambda ws: None)
            def handle(route):  # one argument only: Playwright fills a second one with the request
                host = urlparse(route.request.url).hostname
                if host == '127.0.0.1': return route.continue_()
                if step == 'screen' and host == f'{REF}.supabase.co': return respond(route)
                outside.append(host); return route.abort()
            page.route('**/*', handle)
            page.on('pageerror', lambda e: errors.append(str(e)))
            if step == 'screen':
                page.add_init_script(f"localStorage.setItem('sb-{REF}-auth-token', JSON.stringify({json.dumps(SESSION)}))")
            page.goto(f'{BASE}#{name}')
            want = 24 if step == 'covers' else 1  # wait for the covers themselves, not the loader's own mark
            try: page.wait_for_function("n => [...document.querySelectorAll('img')].filter(i => /covers\\//.test(i.src) && i.naturalWidth).length >= n", arg=want, timeout=25000)
            except Exception: pass  # reported by the checks below, with what was on screen
            imgs = page.evaluate(IMGS)
            page.screenshot(path=f'{OUT}/covers-{name}.png', full_page=(step == 'covers'))
            covers = [i for i in imgs if re.search(r'/assets/.*covers/', i['src'])]
            if step == 'covers':
                check('24 covers on the page', len(covers) == 24, len(covers))
                bad = [i for i in covers if i['w'] != 1080 or i['h'] < 400]
                check('every cover decoded at 1080 px', not bad, bad)
                check('24 different files', len({i['src'] for i in covers}) == 24)
                check('nothing outside the page was even asked for', outside == [], sorted(set(outside)))
            else:
                check(f'{name}: a bundled cover is on screen', any(i['w'] == 1080 and i['box'] > 0 for i in covers), imgs)
                check(f'{name}: no image host asked for', not [h for h in outside if h and re.search('unsplash|placehold', h)], sorted(set(outside)))
                print('     other refused hosts:', sorted(set(outside)))
            crash = page.evaluate("document.getElementById('preview-error')?.innerText ?? null")
            check(f'{name}: no page errors', errors == [] and not crash, crash or errors[:2])
            ctx.close()
        b.close()
finally:
    srv.terminate()
print('ALL PASS' if not fails else f'{fails} FAILED'); sys.exit(1 if fails else 0)
