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
the Rust canvas) plus an OT-SVG table (WebKit uses SVG when both exist).

| File | Source (upstream) | sha256 | Licence |
|---|---|---|---|
| `Noto-COLRv1-SVG.ttf` | Derived from upstream `googlefonts/noto-emoji` `2D/fonts/Noto-COLRv1.ttf` (branch `main`, Unicode 16.0 era artwork, sha256 `b8e25ea68db82f9e4d0aee921f4420be2be39887bd5c893a2ad98710531f9d0c`) with nanoemoji 0.16.0: `maximum_color Noto-COLRv1.ttf --output_file Noto-max.ttf` (picosvg 0.23.0, fonttools 4.69.1, `ninja` on PATH), then the SVG table gzip-compressed with fontTools: `python -c "from fontTools.ttLib import TTFont; f=TTFont('Noto-max.ttf'); f['SVG '].compressed=True; f.save('Noto-COLRv1-SVG.ttf')"`. Carries COLRv1 + CPAL + OT-SVG; same cmap, same artwork, glyph names and order differ from upstream | `40c409fcd9b8dd41dae11b2fe466e5762c9226cc46ecac6b26ec800f2cc72813` | SIL OFL 1.1 (`Noto-OFL.txt`) |
| `Twemoji_COLRv0.ttf` | `Nerixyz/twemoji-colr-font` release `v0.0.2` (2025-11-20), asset `Twemoji_GlyfColr0.ttf` — a COLRv0 build of the Twemoji artwork (`jdecked/twemoji`); same release as the `Twemoji_GlyfColr1.ttf` shipped before | `0a75e5744aba8ba9692bf814522d24f85b4846e9619d26bbacebc2af386d385a` (matches the release's published digest) | artwork CC-BY 4.0 (`Twemoji-LICENSE-GRAPHICS.txt`; credit line shown in Settings) |

Both files re-verified 2026-12-11 (SPM-117, fontTools cmap read): each covers
U+1FAF5 🫵 (Unicode 15, CMT-176), U+1FAF8 (15.1) and U+1FACE (16.0).

The custom-font option ships nothing: it stores the user's chosen path in the
app config and loads it at runtime with `FontFace` (SPM-17).
