# Shared writer for the two Python-sourced ui namespaces (gen-gathering-form.py, gen-gathering-options.py). Owner 2026-12-06:
# one authoritative translation source per namespace, and regeneration never silently deletes a string.
#   python3 scripts/i18n/<gen>.py            -> writes src/i18n/ui/<ns>.js (refuses if an existing string would disappear)
#   python3 scripts/i18n/<gen>.py --stdout   -> prints the file instead (src/i18n/translationSources.test.js compares it)
#   --remove=<key>,<key>                     -> a deliberate removal (dotted key, e.g. edit.timeBooked)
import json, os, sys

def _flat(o, pre=''):
    out = {}
    for k, v in o.items():
        key = f'{pre}.{k}' if pre else k
        if isinstance(v, dict): out.update(_flat(v, key))
        else: out[key] = v
    return out

def write_ui(ns, src, new_obj):
    if '--stdout' in sys.argv:
        sys.stdout.write(src); return
    path = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'src', 'i18n', 'ui', f'{ns}.js')
    allow = set()
    for a in sys.argv[1:]:
        if a.startswith('--remove='): allow |= set(filter(None, a[len('--remove='):].split(',')))
    if os.path.exists(path):
        cur = open(path).read()
        cur_obj = json.loads(cur[cur.index('export default ') + 15:].rstrip().rstrip(';'))
        lost = [f'{l}.{k}' for l, d in cur_obj.items() for k in _flat(d) if k not in _flat(new_obj.get(l, {})) and k not in allow]
        if lost:
            sys.exit(f'refusing to rebuild {ns}: it would delete {len(lost)} existing string(s): {" ".join(lost[:20])}\n'
                     'Add them to the generator, or name deliberate removals with --remove=<key>,<key>.')
    open(path, 'w').write(src)
