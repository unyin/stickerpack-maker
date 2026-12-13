# Bundled emoji fonts

Vendored font binaries and their licence texts, served by Vite (`public/` →
`dist/`, Tauri's frontendDist) and referenced by the `@font-face` rules in
`src/styles.css` with the internal family aliases `SPM Noto Color Emoji` and
`SPM Twemoji`. Never modify these binaries in place; replace with a fresh
build and pin the new provenance below (SPM-17). The Noto file is a documented
derived build (recipe below).

Why these builds (SPM-117, SPM-126): WebKit (WKWebView on macOS) fills COLRv1
clip boxes as solid rectangles, so the upstream COLRv1 files drew blocky in the
text-edit overlay. Twemoji therefore ships as COLRv0. Noto ships as an SVG-only
font: an OT-SVG table and no COLR or CPAL. WebKit draws that table in the
overlay, and the Rust canvas draws it with resvg (SPM-126). COLR is dropped on
purpose, for the variation-selector-16 fix (owner decision 2026-12-13, one font
for both): Noto's cmap has no U+FE0F, so WebKit hands any base + FE0F cluster
(🏳️‍🌈 ❤️ ☀️ 1️⃣) to Apple Color Emoji, and with both COLR and SVG present it also
blanks the base glyph of the first such cluster on a page. See "VS16 patch"
below. Cost: Chromium/WebView2 cannot draw OT-SVG, so Noto emoji are blank
there (accepted, Windows is out of scope; v3 Electron uses the upstream COLRv1
font). The 2026-12-13 note that WebKit "draws Noto from COLR, not SVG" was only
true while both tables were present.

| File | Source (upstream) | sha256 | Licence |
|---|---|---|---|
| `Noto-SVG.ttf` | Derived from upstream `googlefonts/noto-emoji` `2D/fonts/Noto-COLRv1.ttf` (branch `main`, Unicode 16.0 era artwork, sha256 `b8e25ea68db82f9e4d0aee921f4420be2be39887bd5c893a2ad98710531f9d0c`) in two steps. (1) nanoemoji 0.16.0: `maximum_color Noto-COLRv1.ttf --output_file Noto-max.ttf` (picosvg 0.23.0, fonttools 4.69.1, `ninja` on PATH), then the SVG table gzip-compressed with fontTools: `python -c "from fontTools.ttLib import TTFont; f=TTFont('Noto-max.ttf'); f['SVG '].compressed=True; f.save('Noto-nanoemoji.ttf')"` (sha256 `40c409fcd9b8dd41dae11b2fe466e5762c9226cc46ecac6b26ec800f2cc72813`; COLRv1 + CPAL + OT-SVG, same cmap and artwork, glyph names and order differ from upstream). (2) `python scripts/patch-noto-font.py Noto-nanoemoji.ttf Noto-SVG.ttf` (fontTools 4.60.2): the SVG fill fix and the VS16 patch, below. The shipped font carries OT-SVG and no COLR/CPAL (9,383,684 bytes) | `167194331796120f088fcfa2d8396836b4561a99d81a52701d9534fb1208869b` | SIL OFL 1.1 (`Noto-OFL.txt`) |
| `Twemoji_COLRv0.ttf` | `Nerixyz/twemoji-colr-font` release `v0.0.2` (2025-11-20), asset `Twemoji_GlyfColr0.ttf` — a COLRv0 build of the Twemoji artwork (`jdecked/twemoji`); same release as the `Twemoji_GlyfColr1.ttf` shipped before | `0a75e5744aba8ba9692bf814522d24f85b4846e9619d26bbacebc2af386d385a` (matches the release's published digest) | artwork CC-BY 4.0 (`Twemoji-LICENSE-GRAPHICS.txt`; credit line shown in Settings) |

Patch script (`scripts/patch-noto-font.py`, SPM-126), two steps in one run:

- SVG fill fix. The Rust canvas draws Noto from the font's OT-SVG table with
  resvg (`src-tauri/src/editor/emoji_svg.rs`). That table has a defect: 43
  glyphs `<use fill=X>` a path that hard-codes its own fill, so the use's
  colour is ignored (18 visibly wrong: 🇫🇷 🇨🇵 🇲🇫 🇮🇨 🇲🇬 🇨🇮 🇰🇭 🇲🇱 🇲🇩 🇲🇽 🇬🇼 🇹🇩 🇺🇬
  🇱🇸 🇰🇪 🇸🇸 🇿🇼 📠). The script retargets those 136 uses to fill-less clones of
  the shape (the SVG table is re-gzipped).
- VS16 patch. Drops COLR and CPAL; drops the cmap format-14 subtable (with it
  WebKit sends VS16 clusters to Apple Color Emoji); maps U+FE0F to an empty
  zero-advance glyph `uniFE0F`; adds GSUB ligature variants with `uniFE0F`
  after each FE0F-eligible component (the 1360 variants cover every base the
  format-14 subtable lists for FE0F), so qualified and unqualified sequences
  substitute to the same glyph. Measured in WebKit on 2026-12-13: of 3134
  cells, none fall to Apple Color Emoji and none draw blank (bar the two
  invisible tag characters), and qualified and unqualified draw the same
  pixels. rustybuzz glyph ids are unchanged for 🏳️‍🌈 1️⃣ 👁️‍🗨️ ❤️‍🔥 🏴‍☠️ 🏳️‍⚧️;
  ❤️ gains a hidden zero-width glyph, which the canvas skips.

The script is deterministic (head.modified kept, no timestamps): two runs from
the pinned input give the same sha256 (reproduced 2026-12-13). The patch step
pins fontTools 4.60.2 while the nanoemoji step used 4.69.1 because 4.69.1 does
not install on the Mac's system Python 3.9 (pip offers nothing past 4.60.2
there), whereas nanoemoji ran in a newer environment. The patch only rewrites
the SVG table text, re-gzips it and edits cmap/GSUB/glyph tables, and 4.60.2
reproduces the pinned sha256 from the pinned input; a 4.69.1 run was not
possible to compare, so keep 4.60.2 for this step.

Both files re-verified 2026-12-11 (SPM-117, fontTools cmap read): each covers
U+1FAF5 🫵 (Unicode 15, CMT-176), U+1FAF8 (15.1) and U+1FACE (16.0).

The custom-font option ships nothing: it stores the user's chosen path in the
app config and loads it at runtime with `FontFace` (SPM-17).
