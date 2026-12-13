# Bundled emoji fonts

Vendored font binaries and their licence texts, served by Vite (`public/` →
`dist/`, Tauri's frontendDist) and referenced by the `@font-face` rules in
`src/styles.css` with the internal family aliases `SPM Noto Color Emoji` and
`SPM Twemoji`. Never modify these binaries in place; replace with a fresh
build and pin the new provenance below (SPM-17). The Noto file is a documented
derived build (recipe below).

Why these builds (SPM-117): WebKit (WKWebView on macOS) fills COLRv1 clip boxes
as solid rectangles, so the upstream COLRv1 files drew blocky in the text-edit
overlay. Twemoji therefore ships as COLRv0, and Noto as COLRv1 + CPAL (read by
the Rust canvas) plus an OT-SVG table (the Rust canvas draws the SVG table since SPM-126). WebKit
was measured on 2026-12-13 to draw this font from COLR, not from the SVG table
(recolouring CPAL moved 95.8-99.5 % of the ink for 8 glyphs; the cause is not
fully explained), so the earlier "WebKit uses SVG when both exist" was wrong.

| File | Source (upstream) | sha256 | Licence |
|---|---|---|---|
| `Noto-COLRv1-SVG.ttf` | Derived from upstream `googlefonts/noto-emoji` `2D/fonts/Noto-COLRv1.ttf` (branch `main`, Unicode 16.0 era artwork, sha256 `b8e25ea68db82f9e4d0aee921f4420be2be39887bd5c893a2ad98710531f9d0c`) with nanoemoji 0.16.0: `maximum_color Noto-COLRv1.ttf --output_file Noto-max.ttf` (picosvg 0.23.0, fonttools 4.69.1, `ninja` on PATH), then the SVG table gzip-compressed with fontTools: `python -c "from fontTools.ttLib import TTFont; f=TTFont('Noto-max.ttf'); f['SVG '].compressed=True; f.save('Noto-COLRv1-SVG.ttf')"`. Carries COLRv1 + CPAL + OT-SVG; same cmap, same artwork, glyph names and order differ from upstream. Then patched (SPM-126) with `scripts/patch-noto-svg-fills.py` (see below): `python scripts/patch-noto-svg-fills.py <the nanoemoji output above, sha256 40c409fcd9b8dd41dae11b2fe466e5762c9226cc46ecac6b26ec800f2cc72813> Noto-COLRv1-SVG.ttf` (fontTools 4.60.2) | `0b33889e476e22d305d4f1b61c33d5741be4ba4504d740eab3ade67a99a04144` | SIL OFL 1.1 (`Noto-OFL.txt`) |
| `Twemoji_COLRv0.ttf` | `Nerixyz/twemoji-colr-font` release `v0.0.2` (2025-11-20), asset `Twemoji_GlyfColr0.ttf` — a COLRv0 build of the Twemoji artwork (`jdecked/twemoji`); same release as the `Twemoji_GlyfColr1.ttf` shipped before | `0a75e5744aba8ba9692bf814522d24f85b4846e9619d26bbacebc2af386d385a` (matches the release's published digest) | artwork CC-BY 4.0 (`Twemoji-LICENSE-GRAPHICS.txt`; credit line shown in Settings) |

SVG fill patch (SPM-126): the Rust canvas draws Noto from the font's OT-SVG
table with resvg (`src-tauri/src/editor/emoji_svg.rs`), because its COLRv1
painter mis-draws Noto's transforms and gradients. That table has a defect:
43 glyphs `<use fill=X>` a path that hard-codes its own fill, so the use's
colour is ignored (18 visibly wrong: 🇫🇷 🇨🇵 🇲🇫 🇮🇨 🇲🇬 🇨🇮 🇰🇭 🇲🇱 🇲🇩 🇲🇽 🇬🇼 🇹🇩 🇺🇬
🇱🇸 🇰🇪 🇸🇸 🇿🇼 📠). The script retargets those 136 uses to fill-less clones of the
shape (+392 bytes in the compressed table). COLR, CPAL and the outlines are
untouched, so the WebKit overlay (which draws COLR) is unaffected. The script
is deterministic (head.modified kept): the same input gives the same sha256 (reproduced 2026-12-13).
The patch step pins fontTools 4.60.2 while the nanoemoji step used 4.69.1 because
4.69.1 does not install on the Mac's system Python 3.9 (pip offers nothing past
4.60.2 there), whereas nanoemoji ran in a newer environment. The patch only
rewrites the SVG table text and re-gzips it, and 4.60.2 reproduces the pinned
sha256 from the pinned input; a 4.69.1 run was not possible to compare, so keep 4.60.2
for this step.

Both files re-verified 2026-12-11 (SPM-117, fontTools cmap read): each covers
U+1FAF5 🫵 (Unicode 15, CMT-176), U+1FAF8 (15.1) and U+1FACE (16.0).

The custom-font option ships nothing: it stores the user's chosen path in the
app config and loads it at runtime with `FontFace` (SPM-17).
