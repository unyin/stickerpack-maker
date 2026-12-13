"""Patch the bundled Noto font for the app (SPM-126). Two steps, one output.

1. SVG fill fix. The OT-SVG table has a defect: 43 glyphs `<use fill=C>` a path
that hard-codes its own fill F, so the use's colour is ignored (18 flags/icons
draw visibly wrong: 🇫🇷 🇨🇵 🇲🇫 🇮🇨 🇲🇬 🇨🇮 🇰🇭 🇲🇱 🇲🇩 🇲🇽 🇬🇼 🇹🇩 🇺🇬 🇱🇸 🇰🇪 🇸🇸 🇿🇼 📠).
For each such use this adds a fill-less clone of the shape (id X.nf) and points
the use at it, so the use's fill applies. The SVG table is re-gzipped.

2. VS16 fix (WebKit). Noto's cmap has no U+FE0F, and WebKit hands any
base + FE0F cluster (🏳️‍🌈 ❤️ ☀️ 1️⃣) to Apple Color Emoji. So this
  - drops COLR and CPAL (with both COLR and SVG present WebKit blanks the base
    glyph of the first base + FE0F cluster on a page; the app draws Noto from
    the SVG table only, both in WebKit and in the Rust canvas),
  - drops the cmap format-14 (variation selector) subtable (with it WebKit
    sends VS16 clusters to Apple Color Emoji),
  - maps U+FE0F to an empty zero-advance glyph `uniFE0F`,
  - adds GSUB ligature variants with `uniFE0F` after each FE0F-eligible
    component (the bases the format-14 subtable lists for FE0F), so
    qualified sequences substitute to the same glyph as unqualified ones.
Chromium/WebView2 cannot draw OT-SVG, so Noto emoji are blank there (accepted,
owner 2026-12-13).

Deterministic: head.modified is kept, no timestamps or randomness.

Usage (needs fontTools; the pinned build is in public/fonts/README.md):
    python scripts/patch-noto-font.py <nanoemoji output in> <Noto-SVG.ttf out>
"""
import itertools
import re
import sys
import xml.etree.ElementTree as ET

from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.ttLib import TTFont
from fontTools.ttLib.tables import otTables as ot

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


def patch_svg_fills(font):
    """Step 1: the SVG fill fix, in place on `font`."""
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
    print("docs patched", docs_patched, "uses retargeted", uses_retargeted,
          "skipped (non-<path> or style-filled targets)", skipped)


def fe0f_variants(ligature, sequence, bases):
    """Copies of `ligature` with U+FE0F after each non-empty subset of the
    components of `sequence` (glyph names, first included) that are in `bases`."""
    eligible = [i for i, g in enumerate(sequence) if g in bases]
    variants = []
    for count in range(1, len(eligible) + 1):
        for chosen in itertools.combinations(eligible, count):
            with_fe0f = []
            for i, glyph in enumerate(sequence):
                with_fe0f.append(glyph)
                if i in chosen:
                    with_fe0f.append("uniFE0F")
            variant = ot.Ligature()
            variant.LigGlyph = ligature.LigGlyph
            variant.Component = with_fe0f[1:]
            variant.CompCount = len(with_fe0f)
            variants.append(variant)
    return variants


def patch_vs16(font):
    """Step 2: the VS16 fix, in place on `font`. See the module docstring."""
    cmap = font.getBestCmap()
    format14 = next((t for t in font["cmap"].tables if t.format == 14), None)
    if format14 is None:
        sys.exit("no format-14 cmap subtable: the font is already VS16-patched")
    bases = {cmap[u] for u, _ in format14.uvsDict[0xFE0F] if u in cmap}
    for tag in ("COLR", "CPAL"):
        if tag in font:
            del font[tag]
    font["cmap"].tables = [t for t in font["cmap"].tables if t.format != 14]
    font["glyf"]["uniFE0F"] = TTGlyphPen(None).glyph()
    font["hmtx"]["uniFE0F"] = (0, 0)
    for table in font["cmap"].tables:
        if table.format in (4, 12):
            table.cmap[0xFE0F] = "uniFE0F"
    added = 0
    for lookup in font["GSUB"].table.LookupList.Lookup:
        for subtable in lookup.SubTable:
            if not hasattr(subtable, "ligatures"):
                continue
            for first in sorted(subtable.ligatures):
                ligatures = subtable.ligatures[first]
                variants = []
                for ligature in ligatures:
                    variants += fe0f_variants(ligature, [first] + list(ligature.Component), bases)
                # Longest first: the shaper takes the first match.
                subtable.ligatures[first] = sorted(
                    ligatures + variants, key=lambda l: (-len(l.Component), l.Component))
                added += len(variants)
    print("VS16: ligature variants added", added)


def main(src, dst):
    font = TTFont(src, recalcTimestamp=False)
    patch_svg_fills(font)
    patch_vs16(font)
    font.save(dst)


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
