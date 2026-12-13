"""Patch the bundled Noto font's OT-SVG table (SPM-126).

The table has a defect: 43 glyphs `<use fill=C>` a path that hard-codes its own
fill F, so the use's colour is ignored (18 flags/icons draw visibly wrong:
🇫🇷 🇨🇵 🇲🇫 🇮🇨 🇲🇬 🇨🇮 🇰🇭 🇲🇱 🇲🇩 🇲🇽 🇬🇼 🇹🇩 🇺🇬 🇱🇸 🇰🇪 🇸🇸 🇿🇼 📠). Browsers hit the
same defect; the COLR table is right. For each such use this adds a fill-less
clone of the shape (id X.nf) and points the use at it, so the use's fill
applies. Only the SVG table changes (COLR/CPAL/glyf untouched); it is
re-gzipped. Deterministic: head.modified is kept.

Usage (needs fontTools; the pinned build is in public/fonts/README.md):
    python scripts/patch-noto-svg-fills.py <Noto-COLRv1-SVG.ttf in> <patched out>
"""
import re
import sys
import xml.etree.ElementTree as ET

from fontTools.ttLib import TTFont

SVG_NS = "{http://www.w3.org/2000/svg}"
XLINK_HREF = "{http://www.w3.org/1999/xlink}href"


def own_fill(element):
    """The element's fill: its style's `fill:` if any, else its attribute."""
    style = element.get("style") or ""
    match = re.search(r"(?:^|;)\s*fill\s*:\s*([^;]+)", style)
    return match.group(1).strip() if match else element.get("fill")


def fills_to_fix(root):
    """Map target id -> its own fill, for each shape a `<use>` colours in vain.

    Returns (targets, skipped): `skipped` lists the ids of targets that are
    not a `<path>` or that set fill through `style`; the patch leaves those
    alone (the clone step only knows `<path>` markup).
    """
    by_id = {e.get("id"): e for e in root.iter() if e.get("id")}
    targets, skipped = {}, []
    for use in root.iter(SVG_NS + "use"):
        use_fill = own_fill(use)
        target_id = (use.get(XLINK_HREF) or "")[1:]
        target = by_id.get(target_id)
        if target is None:
            continue
        target_fill = own_fill(target)
        if use_fill is None or target_fill is None or use_fill.lower() == target_fill.lower():
            continue
        is_path = target.tag == SVG_NS + "path"
        if not is_path or "fill" in (target.get("style") or ""):
            skipped.append(target_id)
            continue
        targets[target_id] = target_fill
    return targets, skipped


def add_fillless_clones(data, targets):
    """Insert `<path id="X.nf">` (no fill) after each target path's markup.

    Returns (new data, targets actually cloned).
    """
    cloned = {}
    for target_id in targets:
        pattern = r'<path\b[^>]*\bid="%s"[^>]*/>' % re.escape(target_id)
        match = re.search(pattern, data)
        if not match:
            print("note: no <path> markup found for", target_id, "- left unpatched")
            continue
        cloned[target_id] = targets[target_id]
        clone = re.sub(r'\sfill="[^"]*"', "", match.group(0))
        clone = clone.replace('id="%s"' % target_id, 'id="%s.nf"' % target_id)
        data = data[: match.end()] + clone + data[match.end():]
    return data, cloned


def retarget_uses(data, targets):
    """Point each `<use>` whose fill differs from its target's at the clone.

    Returns (new data, number of uses changed). Done with regexes, not
    ElementTree, because re-serialising the document would rewrite all of it
    and change the output bytes.
    """
    changed = 0

    def retarget(match):
        nonlocal changed
        tag = match.group(0)
        href = re.search(r'xlink:href="#([^"]+)"', tag)
        fill = re.search(r'\sfill="([^"]*)"', tag)
        if href and fill and href.group(1) in targets and fill.group(1).lower() != targets[href.group(1)].lower():
            changed += 1
            return tag.replace('#%s"' % href.group(1), '#%s.nf"' % href.group(1))
        return tag

    return re.sub(r"<use\b[^>]*>", retarget, data), changed


def main(src, dst):
    font = TTFont(src, recalcTimestamp=False)
    docs_patched = uses_retargeted = 0
    skipped = []
    for doc in font["SVG "].docList:
        data = doc.data if isinstance(doc.data, str) else doc.data.decode()
        # ElementTree only reads the document to find what to fix; the edit
        # itself is textual, so every other byte stays as it was.
        targets, odd = fills_to_fix(ET.fromstring(data))
        skipped += [(doc.startGlyphID, target_id) for target_id in odd]
        if not targets:
            continue
        data, cloned = add_fillless_clones(data, targets)
        doc.data, changed = retarget_uses(data, cloned)
        uses_retargeted += changed
        docs_patched += 1
    font["SVG "].compressed = True
    for doc in font["SVG "].docList:
        if hasattr(doc, "compressed"):
            doc.compressed = True
    font.save(dst)
    print("docs patched", docs_patched, "uses retargeted", uses_retargeted,
          "skipped (non-<path> or style-filled targets)", skipped)


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
