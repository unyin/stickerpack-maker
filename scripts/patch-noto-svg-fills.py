# Patches the bundled Noto font's OT-SVG table (SPM-126).
#
# The table has a defect: 43 glyphs `<use fill=C>` a path that hard-codes its own
# fill F, so the use's colour is ignored (18 flags/icons draw visibly wrong: 🇫🇷 🇨🇵
# 🇲🇫 🇮🇨 🇲🇬 🇨🇮 🇰🇭 🇲🇱 🇲🇩 🇲🇽 🇬🇼 🇹🇩 🇺🇬 🇱🇸 🇰🇪 🇸🇸 🇿🇼 📠). Browsers hit the same
# defect; the COLR table is right. For each such use, this adds a fill-less clone
# of the shape (id X.nf) and points the use at it, so the use's fill applies.
# Only the SVG table changes (COLR/CPAL/glyf untouched); the SVG table is
# re-gzipped. Deterministic: head.modified is kept.
#
# Usage (needs fontTools; the pinned build is in public/fonts/README.md):
#   python scripts/patch-noto-svg-fills.py <Noto-COLRv1-SVG.ttf in> <patched out>
import sys, re
import xml.etree.ElementTree as ET
from fontTools.ttLib import TTFont
src, dst = sys.argv[1], sys.argv[2]
f = TTFont(src, recalcTimestamp=False)
NS = '{http://www.w3.org/2000/svg}'; XL = '{http://www.w3.org/1999/xlink}href'
SHAPES = {'path', 'rect', 'circle', 'ellipse', 'polygon', 'polyline', 'line'}
def own_fill(el):
    st = el.get('style') or ''
    m = re.search(r'(?:^|;)\s*fill\s*:\s*([^;]+)', st)
    return m.group(1).strip() if m else el.get('fill')
ndocs = nuses = 0; odd = []
for d in f['SVG '].docList:
    data = d.data if isinstance(d.data, str) else d.data.decode()
    root = ET.fromstring(data)
    ids = {e.get('id'): e for e in root.iter() if e.get('id')}
    targets = {}  # X -> F
    for u in root.iter(NS + 'use'):
        uf = own_fill(u); x = (u.get(XL) or '')[1:]; t = ids.get(x)
        if t is None: continue
        tf = own_fill(t)
        if uf is None or tf is None or uf.lower() == tf.lower(): continue
        if t.tag.replace(NS, '') not in SHAPES or (t.get('style') and 'fill' in t.get('style')): odd.append((d.startGlyphID, x)); continue
        targets[x] = tf
    if not targets: continue
    for x, tf in targets.items():
        m = re.search(r'<path\b[^>]*\bid="%s"[^>]*/>' % re.escape(x), data)
        assert m, x
        clone = re.sub(r'\sfill="[^"]*"', '', m.group(0)).replace('id="%s"' % x, 'id="%s.nf"' % x)
        data = data[:m.end()] + clone + data[m.end():]
    def fix(m):
        global nuses
        tag = m.group(0); h = re.search(r'xlink:href="#([^"]+)"', tag); fl = re.search(r'\sfill="([^"]*)"', tag)
        if h and fl and h.group(1) in targets and fl.group(1).lower() != targets[h.group(1)].lower():
            nuses += 1; return tag.replace('#%s"' % h.group(1), '#%s.nf"' % h.group(1))
        return tag
    data = re.sub(r'<use\b[^>]*>', fix, data)
    d.data = data; ndocs += 1
f['SVG '].compressed = True
for d in f['SVG '].docList:
    if hasattr(d, 'compressed'): d.compressed = True
f.save(dst)
print('docs patched', ndocs, 'uses retargeted', nuses, 'skipped (non-path/style targets)', odd)
