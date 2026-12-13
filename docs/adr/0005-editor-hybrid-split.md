# Editor: hybrid split — Konva in the webview for interaction, Rust for pixel work

The Editor (SPEC §6) does two different kinds of work:

- **Interactive editing:** moving, scaling and rotating pasted cutouts and text; selection handles; z-order; pan/zoom; and the two live brushes, the refine brush (background removal) and the warp/bulge brush.
- **One-shot pixel work:** decoding the five import extensions (.jpg/.jpeg/.jfif/.png/.webp — three underlying formats), the 2000×2000 scale-to-fit, destructive crop, outline and fuzzy glow, merging layers, rasterising text, background removal, and the final flatten plus PNG/WEBP encode under the 512 KB cap.

Every operation needs undo/redo. The owner values the editing feel above all (ADR-0001), and wants as little home-grown tooling and webview dependence as practical (owner decision 2026-11-20).

## Decision

**Interaction runs in the webview on Konva (MIT, v10). One-shot pixel work runs in Rust on maintained crates. The document model and history are ours, so neither side owns the state.**

- **Document model and history (TypeScript, in the webview, no Konva types).**
  - A `Doc` has a size and an ordered list of layers. A **raster layer** is a pixel buffer plus a transform (position, scale, rotation). A **text layer** is text, a font, a size, a colour and a transform, and stays editable until it is merged, crossed by a Crop or hit by Glow (SPEC §6); saving never converts it.
  - Z-order and the "unsaved changes" flag live in the model too. Selection lives beside it in the session, and is **not an undo step**: clicking between layers never fills the history, and undo/redo drops selected layers that no longer exist.
  - **History records whole document states with structural sharing.** Layers are immutable values, so a step only allocates what changed. A transform or z-order change makes a new layer list that reuses every pixel buffer; a pixel operation produces one new buffer for one layer. Undo restores the previous state, and "unsaved changes" means the current state is not the one last saved.
  - The history is capped by a **memory budget**, not a step count. The budget counts each pixel buffer only the current state does not use, once each, and is enforced on commit; the oldest steps drop first. It bounds what undo/redo retains, not the Editor's total memory — the present state and buffers held outside the history entries are not counted. The default is 32 full repaints of a square layer at the import cap (512,000,000 bytes).
- **Konva is the view, plus the live brushes.**
  - One stage renders the model: a `Konva.Image` per raster layer (drawn from that layer's canvas), a `Konva.Text` per text layer, and a `Konva.Transformer` for the handles. Drag, wheel zoom and pan come from the stage.
  - Konva events become model commands. Between gestures Konva holds no state the model lacks — mid-gesture a node carries its uncommitted transform, read back as one command at gesture end — so undo/redo and save never read from it.
  - Text is edited in a temporary `<textarea>` laid over the text node (Konva's documented pattern).
  - The refine and warp brushes paint into the layer's canvas in the webview while the stroke happens, because round-tripping every stroke to Rust would add visible lag. A finished stroke is one command.
- **Rust does the one-shot pixel work** behind typed Tauri commands. Pixels cross the boundary as raw RGBA bytes over Tauri's binary IPC, not JSON. The crates:
  - **`image`:** decodes .jpg/.jpeg/.jfif/.png/.webp, and encodes PNG.
  - **`fast_image_resize`:** Lanczos3 resampling: the oversized-import scale-to-fit to the 2000 cap, shrinking a layer drawn below 1:1 to its drawn size before compositing, and sizing an image to and from the background-removal model's input. The sizing tools themselves only change document geometry (layer transforms and, where applicable, the canvas size) and keep every pixel buffer; Rust resamples when it renders those transforms during pixel operations and export.
  - **`imageproc`:** the Euclidean distance transform and the box-filter passes of the soft glow (ADR-0008 records the three box blurs that stand in for a Gaussian; there is no separate morphology step) — the building blocks of outline and fuzzy glow (SPM-8).
  - **`webp` (libwebp):** WEBP encoding within the cap (512 KB stickers, 128 KB thumbnails, SPM-10): lossless first, then a lossy quality search; a save where neither fits is refused.
  - **`ab_glyph` / `tiny-skia`:** rasterise text layers when they are merged or saved, so the output does not depend on the webview's text renderer.
  - **`ort`:** the natural home for background removal (SPM-7). Its own ADR-0006 confirms where it runs and which model.
- **The Rust pixel code lives in `src-tauri/src/editor/`** and is Tauri-free, like the Library core. It is unit-tested with `cargo test` on synthetic images. The TypeScript model and history are unit-tested with `bun test`.

## Rejected alternatives

- **Webview only (Konva plus our own TypeScript pixel functions).** No IPC cost, but outline, glow, resizing and the encoders become our code. WEBP encoding would depend on each webview's `toBlob`: WebView2 and WebKitGTK differ, which is exactly the risk ADR-0001 flags.
- **A ready-made editor.** TOAST UI Image Editor has been frozen at 3.15.x since 2022 on an old Fabric. Filerobot v5 is a long-running React beta. Pintura is paid. Photopea is online and closed. None has mergeable layers, an alpha refine brush or warp, and each would have to be forked to meet SPEC §6's hard rules (fixed 512 box, hard-blocked save, merge selected layers).
- **Fabric.js as the canvas library.** It has inline text editing built in, but its objects *are* the state, and its undo serialises the whole canvas (raster data URLs included). That is heavy at 2000×2000, and it is ~10× Konva's size.
- **A native GUI for the editor (egui, Slint, Iced).** It would remove the webview entirely, but contradicts ADR-0001's Tauri decision and splits the app into two UI stacks.

## Consequences

- **Dependencies:** one runtime JS dependency (`konva`) and a handful of Rust crates. `webp` and `ort` bundle native libraries (libwebp, ONNX Runtime), so the Windows build is the place to check their packaging.
- **Each one-shot operation pays an IPC round trip.** A 2000×2000 RGBA buffer is 16 MB, so that is tens of milliseconds: invisible for one-click actions. Live interaction never pays it, except the live effect previews (ADR-0008) and the Wand's tolerance refills, which do call Rust.
- **Saved output is produced by Rust,** so files are identical regardless of the webview. The save pipeline (SPM-10) validates size and dimensions on the bytes it actually writes, and the core writes them into packs (SPM-2's `add_stickers` / `replace_sticker_file`).
- **Background removal (SPM-7) plugs in as a pixel operation.** The model runs offline as ONNX: a U²-Net/ISNet-class model, the same families rembg uses, but without rembg's Python dependency (rejected in ADR-0001). It produces an alpha mask that a command applies to a raster layer; the refine brush then edits that alpha live. ADR-0006 decides the model and confirms `ort`.
- **Text layers stay vector data** in the document. A merge, a Crop that crosses them or Glow on text rasterises them there; the save rasterises text only into its output file — the layers stay editable after saving (no project files, SPEC §6).
- **The history's memory budget is a tunable constant.** The owner feels it only as "very old steps can't be undone" in very long sessions.
- **Swapping Konva later only means rewriting the view layer** (`src/editor/view/`), because the model and the Rust pixel code never depend on it.

## Amendment (SPM-9, 2026-11-20; owner confirmed 2026-11-21)

**Text layers are drawn on the canvas from their Rust rendering, not by `Konva.Text`.**

- When a text layer is created or its text, font, size or colour changes, Rust lays it out and
  rasterises it at scale 1 (`editor_render_text`; `ab_glyph` outlines filled by `tiny-skia`, system
  fonts found with `fontdb`). The model keeps that rendering beside the text, and the stage shows it
  as a `Konva.Image`, transformed like any layer.
- Why: the sizing tools measure the whole image, text included (CMT-61), and the save and merge
  rasterise text in Rust. Measuring with Konva's font metrics while Rust draws the pixels would let
  "longest side exactly 512" drift; a webview font and a Rust font can differ in metrics, hinting and
  kerning. With one rasteriser the view, the measurement, merge, Crop and the save all agree.
- Merge, Crop and the save rasterise text again from its outlines at the layer's transform, so a
  scaled-up text is sharp in the output; the canvas preview of a scaled-up text is the scale-1
  rendering enlarged, so it can look softer than the result.
- Editing still uses the `<textarea>` overlay, styled with the same family and the Rust line metrics;
  each committed edit costs one small IPC round trip.

## Amendment (SPM-20, 2026-11-24)

**The text-editing overlay is styled with the layer's family followed by the emoji style stack.**

- The overlay's `font-family` is the chosen family first, then `var(--font-emoji)`, the style stack the
  rest of the DOM draws emoji with (SPM-17). Chosen font first keeps covered glyphs, text-presentation
  included, in the layer's own font; the emoji style stack next makes `Emoji_Presentation` emoji preview
  in the same font the canvas commits, because the Rust chain routes those emoji through the same style
  stack per character (owner report 2026-11-24). This supersedes "styled with the same family" above.
  It is an approximation: Rust resolves an eligible emoji run by colour coverage through the style
  chain and never offers the chosen family for it, while CSS does — so a chosen family with its own
  emoji glyphs can win in the overlay while the canvas commits the style chain's font.
- A glyph the chosen family lacks may fall to the style stack before the webview's system fallback, so
  the preview can show it in the emoji font while Rust keeps it with the text font. That is an accepted
  approximation of the fallback, not a mismatch the overlay can avoid.
- Amended 2026-12-11 (SPM-117): "the same font the canvas commits" holds for Noto as one file carrying
  the same artwork twice: WebKit draws its OT-SVG table and the canvas its COLRv1, because WebKit draws
  COLRv1 as clip-box rectangles. The canvas half of this is superseded by the SPM-126 amendment below.
  The WebKit half stands (WebKit draws the SVG table), after the 2026-12-13 amendment below corrected
  a wrong measurement of it.

## Amendment (SPM-126, owner decision 2026-12-12)

**The canvas draws the bundled Noto from its OT-SVG table with resvg; the COLRv1 painter is the fallback (superseded 2026-12-13, see below).**

- Per glyph, the Rust text path slices the glyph's SVG out of the font's table and renders it with resvg (`emoji_svg.rs`). When a glyph has no SVG or the slice fails to parse, the existing COLR painter drew it (superseded 2026-12-13: Noto has no COLR now, see the amendment below). Twemoji, custom emoji fonts and the system font are unchanged (`EmojiSource::Noto` marks the bundled font; custom fonts stay on COLR).
- Why: the hand-written COLRv1 painter mis-drew transforms and gradients (the fire emoji came out blank, among others). This revises the earlier rejection of SVG-in-OpenType on the canvas, for the bundled Noto only; the SPM-117 amendment's "the canvas draws its COLRv1" no longer holds.
- The font's SVG table also has a fill defect (43 glyphs, 136 uses), fixed by `scripts/patch-noto-font.py` (named `patch-noto-svg-fills.py` at the time).
- Measured 2026-12-13: WKWebView drew this font's glyphs from COLR, not from the SVG table, while both were present (a CPAL-recolouring test had 95.8-99.5 % of the ink follow the palette across 8 tested glyphs). Superseded by the SPM-126 amendment of 2026-12-13 below, which drops COLR and CPAL so WebKit draws the SVG table.

## Amendment (SPM-126, 2026-12-13): Noto is SVG-only; WebKit draws the SVG table

**The bundled Noto ships as one SVG-only font (`Noto-SVG.ttf`): the OT-SVG table, no COLR or CPAL, no cmap format-14 subtable.** Owner decision 2026-12-13 (option a, one font).

- Correction: the 2026-12-13 note above, "WKWebView draws this font from COLR, not the SVG table", was wrong as a rule. The Mac test found base + U+FE0F clusters (🏳️‍🌈 ❤️ ☀️ 1️⃣) drawn from Apple Color Emoji, because Noto's cmap lacks U+FE0F. With the COLR and CPAL tables dropped, WebKit draws Noto's SVG table (the earlier CPAL recolouring measurement saw COLR only because COLR was present, and with both tables WebKit blanks the base glyph of the first base + FE0F cluster on a page).
- The VS16 fix, built into the font by `scripts/patch-noto-font.py`: COLR and CPAL dropped; the format-14 subtable dropped (with it WebKit hands VS16 clusters to Apple Color Emoji); U+FE0F mapped to an empty zero-advance glyph; GSUB ligature variants with that glyph after each FE0F-eligible component (1360), so qualified and unqualified sequences draw identical pixels. Measured on 3134 WebKit cells: none fall to Apple, none blank.
- The canvas draws Noto from the SVG table only. There is no COLR painter fallback for it: a Noto glyph counts as colour exactly when it has a usable SVG tree, and one without (never the case for the shipped font, a test pins it) is not colour-covered. The COLR painter stays for Twemoji (COLRv0) and custom fonts.
- Accepted cost: Chromium and WebView2 (the Windows build, the Playwright e2e) cannot draw OT-SVG, so the bundled Noto emoji draw blank in the DOM there. Windows is out of scope; v3 (Electron) will use the upstream COLRv1 font.
- The script rename: `scripts/patch-noto-svg-fills.py` became `scripts/patch-noto-font.py` (fill fix plus VS16 fix, one pipeline).

## Amendment (SPM-23, 2026-11-24)

**The selection has its own undo trail beside the document history — it still never enters it.**

- Ctrl+Z/Ctrl+Y step the selection back and forward while selection steps exist (one step per committed selection change; a tolerance drag is one step), then fall through to document undo/redo exactly as before; the toolbar Undo/Redo buttons follow the same route. The core stands: the document's history records document states only, and "unsaved changes" never moves when a selection is edited.
- Why the trail is safe: each Ctrl+Z drains the selection's remaining steps before document undo ever runs, and a document edit clears the trail outright. Both histories may hold steps at once (a plain region surviving an edit can carry fresh ones beside live document history), and a document undo that leaves a plain selection alone can sit between its steps (the owner's undo clause) — but each keypress resolves to exactly one history, so they never race.
- Every step-back keeps the redo trail. What clears it, by the owner's clause (2026-11-24: "Esc should clear it all, as should document edits, but undo shouldn't clear the step history unless it completely removes the selection"): Esc — currently only while a region is drawn; with the region undone away but redo steps left, Esc takes the effect-discard or deselect branch instead and a redo-only trail can survive — a document edit (even when a plain selection survives it), a Cut/Delete that consumes the selection, an undo/redo that removes the selection, and committing or amending a new selection step.
- The stored selection also stays visible under every draft while it draws, and bare Alt is marked handled so the Windows system menu never engages (owner re-test rulings, same date; SPEC §6 carries the behavior).

## Amendment (bitmap emoji, the custom-font cap and a font library, 2026-12-02)

**The Rust text renderer paints bitmap emoji strikes (SPM-69, PR #44), the custom-font cap is the engine's 128 MiB (SPM-70, PR #40), and a picked custom emoji font will be copied into an app-owned `fonts/` folder (SPM-71, still todo, after the shadcn pass).**

- Since the SPM-20 amendment, emoji-presentation characters route through the Emoji Style's font chain in Rust; a run no source colour-covers falls back to the text chain. The renderer now paints bitmap strikes too: CBDT/CBLC bitmaps (PNG formats 17-19, the format of the owner's converted `AppleColorEmoji-Windows.ttf`; the raw Apple `.ttc` instead carries sbix) and PNG sbix both come back from ttf-parser 0.25 as PNG payloads, decoded with `image` and composited through
tiny-skia. There is no sbix-specific painting branch (SPM-69, CMT-706). The requested ppem is the rounded text font size, at least 1; the parser chooses the nearest strike at or above that request (the largest when none is), and COLR is preferred when the glyph has both.
- This qualifies the SPM-9 amendment's sharpness promise. Transformed output is sharp because text is re-rasterised from outlines — and bitmap emoji are not: above the font's biggest strike (96 px for the owner's font) they upscale and soften, in the DOM as on the canvas. ADR-0008's preview-equals-Apply guarantee is about effect previews, not this.
- The custom-font cap is 128 MiB (`CUSTOM_EMOJI_FONT_MAX_BYTES`), pinned to Blink/WebView2's web-font limit, so an over-limit font is refused up front with a message naming that limit instead of the engine's opaque "Invalid font data" (SPM-70, CMT-698). The guard reads the file's on-disk size — exact for .ttf/.otf; a smaller compressed .woff2 can still expand past the engine's decompressed limit and land on its opaque refusal. The same guard serves the font library's copies when SPM-71 lands.
- The planned app-owned `fonts/` folder sits in the app-config directory, separate from the pack Library: a picked custom font is copied in through the guard and listed in the Settings Emoji font dropdown; today's stored custom path moves into it once. This reverses SPM-17's "store the path, not a copy" decision — parked 2026-11-24 (CMT-340), retained by the owner's 2026-11-27 triage.
- Rejected (owner, 2026-11-27): `.ttc` emoji fonts (Apple's ligatures live in AAT `morx`, which WebView2's sanitiser drops and the canvas does not apply) and SVG-in-OpenType on the canvas (COLR builds of the same artwork cover it; revised for the bundled Noto by the SPM-126 amendment, 2026-12-12). woff2 decoding and auto-slim at import are deferred to v3.

## Amendment (the image clipboard runs in Rust on arboard, 2026-12-02)

**Two Rust commands on `arboard` (3.7) hold the image clipboard — `clipboard_set_image` and `clipboard_get_image` — registered but not yet called by the UI; Ctrl+V keeps the webview `paste` event (SPM-67, completed, PR #43; wiring the controls is SPM-68, todo).**

- v1 had no system-clipboard Copy or Cut: Ctrl+X lifted the selection to a new layer and there was no Ctrl+C (owner decision, 2026-11-21); the Paste button worked only where the webview allowed reading the clipboard. The owner ruled the real clipboard into v2 (owner, 2026-11-27).
- The commands are `clipboard_set_image` and `clipboard_get_image`. On Windows, set writes the registered "PNG" format first and an alpha-carrying `CF_DIBV5` second (arboard's own encoder); the research reports PNG-first reading for Chromium/WebView2 and DIBV5-first for Qt, and did not verify Telegram Desktop beyond Qt — cross-app alpha fidelity stays a hand-test requirement before SPM-68 ships. The SPM-67 owner Windows check passed (CMT-715). Pixels cross the boundary as the binary frame every pixel command shares, never JSON.
- Ctrl+V stays a webview paste event because it also takes image files copied in Explorer (CF_HDROP), which arboard's image API does not decode. Until SPM-68 lands, no control calls the Rust commands: the Paste button still reads `navigator.clipboard.read()` where the webview allows it, and Ctrl+X still runs the Cut tool, lifting the selection to a "Cutout" layer without writing the clipboard.
- The v2 semantics (owner verdicts, 2026-11-27): Ctrl+C copies the pixels inside a drawn selection from the one selected layer it touches (Cut's source rule; text layers rasterised without changing them), or with no selection the selected layers flattened as they look on the canvas; Ctrl+X becomes a standard cut to the clipboard, leaving a transparent hole; the Cut button becomes "Lift to new layer" — today's one-step, clipboard-untouched behaviour, named apart from standard cut-and-paste; when the clipboard still holds the app's own last copy, Ctrl+V lands in place; "Copy image" reaches the Pack Manager's detail panel and right-click menu. This extends ADR-0009's target-at-press rule to Ctrl+C but widens its image-layer-only scope: copying text layers is allowed, though how a standard Ctrl+X leaves a hole in an editable text layer is not yet settled. The v1 behaviour is superseded only when SPM-68 lands.
- Rejected: the webview's async Clipboard API (premultiplied 8-bit re-encoding rounds low-alpha colour; reads prompt unless the window is rebuilt in Rust with `enable_clipboard_access()`), tauri-plugin-clipboard-manager (a plugin where a single crate would do, with pixels round-tripping Rust → JS → Rust), and clipboard-win directly (hand-written BITMAPV5HEADER code for what arboard already does).

## Amendment (runtime JS dependencies, 2026-12-04)

The Consequences' "one runtime JS dependency (`konva`)" held at this decision; the React/shadcn view layer (ADR-0010) later added its own runtime dependencies.

## Amendment (SPM-79: system emoji on the Mac, rustybuzz for emoji runs, the re-measured cap, 2026-12-08)

**The owner now works only on an Apple Silicon Mac; the Windows re-check is dropped, and Windows only has to keep compiling in CI.**

- The emoji style stored as `"windows"` is the platform's system emoji font: Apple Color Emoji on a Mac (Settings label "macOS (system Apple Color Emoji)"), Segoe UI Emoji on Windows. The stored value is unchanged so existing configs load; the label and the Rust system tail (`emoji_fonts`) pick the font by platform.
- Apple Color Emoji (`/System/Library/Fonts/Apple Color Emoji.ttc`, 192 MB) has NO GSUB: its ZWJ sequences, flags, keycaps and skin tones are AAT `morx`, which the hand-rolled plain-GSUB ligature reduction could not apply. Emoji runs are now shaped with rustybuzz 0.20 (the release on the repo's ttf-parser 0.25, so no second copy), replacing that reduction, and only emoji runs: ordinary text layout stays unshaped (SPM-9's line; full shaping is parked as SPM-116). The contract is unchanged: a run resolves in the first chain font where every content character is covered and every surviving glyph is a colour glyph (COLR or a bitmap strike); a joiner or selector nothing consumes draws nothing. fontdb memory-maps the .ttc, so resolving does not read the file per call.
- The custom-font cap is no longer Blink's 128 MiB. WKWebView accepted padded valid fonts of 16 MiB up to 1 GiB through `new FontFace(name, arrayBuffer).load()`, so the cap (`CUSTOM_EMOJI_FONT_MAX_BYTES`) is now 512 MiB and the app's own: it bounds what is read whole into memory and passed over IPC. The message no longer names WebView2.
- The 2026-11-27 rejection of custom `.ttc` emoji fonts loses its "canvas does not apply `morx`" reason, since the canvas now shapes `morx`; the WebView2-sanitiser reason was Windows-only and the rejection itself stands and is not reopened here.
- Accepted residuals, owner's Mac test 2026-12-08 (follow-ups SPM-120 and SPM-121):
  - Placement: CoreText draws the installed Apple Color Emoji 1/8 em lower than its sbix data says (measured at 24/64/100/200 px for every glyph kind; the same `.ttc` loaded from bytes is not dropped). The canvas follows the data, so these emoji sit 1/8 em higher on the canvas than in the editing overlay.
  - Softness: bitmap strikes are chosen by the layout font size, not the size they end up at in the sticker. A text layer scaled up in the sticker therefore upscales a small strike when it is saved, merged or cropped (measured: a 64 px layer at about 2.75x used the 64 ppem strike, not the 160). On the canvas, the scale-1 text raster is enlarged anyway (the SPM-9 amendment above). The editing overlay draws at device resolution, so emoji look sharper while editing.
  - Both fixes (a 1/8 em drop for the installed face, and bitmap origins snapped to whole pixels) were built and then reverted in SPM-79 at the owner's choice. They come back in SPM-121 together with choosing the strike by real size and drawing the canvas preview at on-screen resolution.
  - Spacing: below about 29 px, the installed Apple Color Emoji advances about 1 px wider per emoji in the DOM than on the canvas. This is likely its `trak` table (tight track, stops 0/9/16/22/29 pt), which the canvas doesn't apply. Measured 25 vs 24 px at 24 px, with no difference seen at ≥64 px (SPM-120).
