# The public live-location page (docs/track.html) in a real browser, fully mocked: no outside name resolves, the clock is faked.
#   /workspaces/.nearby-verify/pwvenv/bin/python scripts/web-check/track-page-headless.py
import json, os, subprocess, sys
from datetime import datetime, timedelta, timezone
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright, expect

DOCS = os.path.join(os.path.dirname(os.path.abspath(__file__)), '../../docs'); PORT = 8774
srv = subprocess.Popen([sys.executable, '-m', 'http.server', str(PORT), '--directory', DOCS], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
BASE = f'http://127.0.0.1:{PORT}/track.html'
PNG = bytes.fromhex('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360606060000000050001a5f645400000000049454e44ae426082')
iso = lambda mins: (datetime.now(timezone.utc) + timedelta(minutes=mins)).isoformat()
LIVE = [{'active': True, 'expires_at': iso(60), 'updated_at': iso(0), 'current_lat': 26.59, 'current_lng': -80.04}]
failed = 0
def check(name, ok, detail=''):
    global failed; failed += 0 if ok else 1
    print(('PASS ' if ok else 'FAIL ') + name + (f'  [{detail}]' if detail and not ok else ''), flush=True)

with sync_playwright() as p:
    b = p.chromium.launch(args=['--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1'])
    def opened(state, query='?session=11111111-1111-4111-8111-111111111111'):
        ctx = b.new_context(viewport={'width': 390, 'height': 800}); pg = ctx.new_page(); pg.hosts = set(); pg.errs = []; pg.calls = 0
        pg.on('pageerror', lambda e: pg.errs.append(str(e)[:200]))
        pg.on('console', lambda m: pg.errs.append(m.text[:200]) if 'Content Security Policy' in m.text else None)
        def handle(route):
            h = urlparse(route.request.url).hostname
            if h == '127.0.0.1': return route.continue_()
            pg.hosts.add(h)
            if h.endswith('.supabase.co'):
                pg.calls += 1; a = state['answer']
                if a == 'offline': return route.abort('internetdisconnected')
                if a == 500: return route.fulfill(status=500, body='{"message":"secret server detail"}', headers={'access-control-allow-origin': '*'})
                return route.fulfill(status=200, content_type='application/json', body=json.dumps(a), headers={'access-control-allow-origin': '*', 'access-control-allow-headers': '*'})
            if h.endswith('.tile.openstreetmap.org'): return route.fulfill(status=200, content_type='image/png', body=PNG)
            return route.abort()
        pg.route('**/*', handle); pg.route_web_socket('**/*', lambda ws: None)
        pg.clock.install(); pg.goto(BASE + query); return pg
    status = lambda pg: pg.locator('#status')

    st = {'answer': LIVE}; pg = opened(st)
    expect(status(pg)).to_contain_text('Live — last updated')
    expect(pg.locator('.leaflet-marker-icon')).to_be_visible()
    check('live share: map and marker shown', True)
    check('marker picture loads from our own files', pg.evaluate("document.querySelector('.leaflet-marker-icon').naturalWidth") > 0)
    check('only our server and OpenStreetMap tiles are contacted', all(h.endswith('.supabase.co') or h.endswith('.tile.openstreetmap.org') for h in pg.hosts), str(pg.hosts))
    for bad in (500, 'offline'):
        st['answer'] = bad; pg.clock.run_for(15000)
        expect(status(pg)).to_contain_text('last known position')
        check(f'failed refresh ({bad}): map stays, no server text shown', pg.locator('#map').is_visible() and 'secret' not in pg.inner_text('body') and 'DEBUG' not in pg.inner_text('body'))
        st['answer'] = LIVE; pg.clock.run_for(15000)
        expect(status(pg)).to_contain_text('Live — last updated')
        check(f'recovers by itself after {bad}', True)
    st['answer'] = [dict(LIVE[0], active=False)]; pg.clock.run_for(15000)
    expect(pg.locator('#error')).to_contain_text('This location share has ended')
    check('ended: the last position leaves the screen', not pg.locator('#map').is_visible())
    n = pg.calls; pg.clock.run_for(60000); check('ended: no more requests', pg.calls == n, f'{n} -> {pg.calls}')
    check('no page errors, nothing blocked by the page policy', not pg.errs, str(pg.errs))

    st = {'answer': 500}; pg = opened(st); expect(status(pg)).to_contain_text("Couldn't load the location yet")
    st['answer'] = LIVE; pg.clock.run_for(15000); expect(status(pg)).to_contain_text('Live — last updated'); check('first load fails, then recovers', True)
    pg = opened({'answer': []}); expect(pg.locator('#error')).to_contain_text('ended or the link is invalid'); check('unknown link: says so', True)
    pg = opened({'answer': LIVE}, ''); expect(pg.locator('#error')).to_contain_text('No tracking session'); check('no session in the link: says so, nothing requested', pg.calls == 0)
    b.close()
srv.terminate()
print('FAILED' if failed else 'ALL PASS'); sys.exit(1 if failed else 0)
