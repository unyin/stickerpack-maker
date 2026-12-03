# Owner checklist — what is automated, what the sheet shows, and what only the real platform can answer

Source: PR #60 (S08-S10, 22 items), #61 (S11), #62 (S12: S08 + S11 lists verbatim, text-heavy session,
hot-swap). SPM-96 (2026-12-02) added the Pack Manager and Settings coverage, the honest mock of the Rust
IPC contract, and the screenshot sheet, and re-cut this file into the three sections below.

**History.** The Editor items 1–43 keep their numbers: the existing tests name them (`[#7] Esc cascade …`),
so the numbers are part of the suite, not a reading aid. Items marked PART mean "the page's half is
automated, the real-platform half is the owner's"; those halves are listed under **Owner-only on the real
platform** as `O-NN` lines, while the item itself stays in **Automated** where its test lives.

## The id scheme

Every e2e test's name starts with its checklist id, so a failure names the item it covers. The one exception is a regression test outside the checklist, which starts with its Trekker task id (`[SPM-NN]`) instead; those are listed under **Regression tests** below. The suite is
`bun run e2e`; one file is `bun test --preload ./tests/e2e/harness/preload.ts ./tests/e2e/<file>`.

| Prefix | Area | File | Ids |
| --- | --- | --- | --- |
| `#N` | Editor (the original 43 items plus 44–45 from SPM-95; sub-letters where one item has several tests, e.g. `#8a`–`#8d`) | `canvas`, `drop`, `text`, `toolbar`, `rightpanel`, `saves`, `session`, `hmr`, `panel-scroll`, `owner-only` `.e2e.ts` | `#1`–`#45` |
| `PL-NN` | Pack Manager — the pack list | `pack-list.e2e.ts` | `PL-01`–`PL-11` |
| `PV-NN` | Pack Manager — one pack's view | `pack-view.e2e.ts` | `PV-01`–`PV-16` |
| `UL-NN` | The Upload list dialog | `upload-list.e2e.ts` | `UL-01`–`UL-11` |
| `ST-NN` | Settings (and the first-run screen it shares state with) | `settings.e2e.ts` | `ST-01`–`ST-11` |
| `S-NN` | The Sheet-reviewed items' measurable halves (WCAG contrast, bounds, columns, copy) | `sheet-review.e2e.ts` | `S-01`–`S-11` |
| `O-NN` | The Owner-only items' automatable halves (the recorded commands' arguments, the app's wiring, the DOM state that follows) | `owner-only.e2e.ts` | `O-01`, `O-05`, `O-06`, `O-08`–`O-13`, `O-15`, `O-17` |
| `SPM-NN` | Regression tests outside the checklist, named by Trekker task | `title-wrap.e2e.ts`, `picker.e2e.ts`, `panel-jump.e2e.ts`, `disabled-hover.e2e.ts`, `pack-view.e2e.ts` | `SPM-94`, `SPM-98`, `SPM-102`, `SPM-103` |

The three buckets are: **Automated** (a running test asserts it), **Sheet-reviewed** (judged by looking at
`bun run e2e:sheet`), and **Owner-only on the real platform** (a Windows/WebView2/Rust fact no headless
Chromium run can answer).

---

## Automated

### Editor (items 1–45; the original checklist, verbatim)

1. [#1] All tool gestures usable and undoable: Move, Rectangle, Lasso, Wand (incl. Shift-drag and Alt-drag), Warp drag, Erase, Restore.
2. [#2] Zoom/pan persists across an app-tab switch and back; a newly opened image still fits.
3. [#3] After opening an image and after an app-tab round trip, the crop box shows and Fit / Cover / Long side / Resize show their real state (never "There is nothing to resize.").
4. [#4] Mid-drag Warp / Wand / Erase, switch app tab away and back: session intact, undo trail intact, pan/zoom restored. (Owner 2026-12-02: a stroke held across an app-tab switch is dropped; accepted.)
6. [#6] Ctrl+S mid-stroke is refused with the reason; Ctrl+V pastes an image as a new layer (synthetic paste event only; the real clipboard's Paste is `O-02`); Ctrl+X is the Cut tool, not a clipboard operation: with nothing selected it says why, and with a Rectangle on one image layer it lifts the selected pixels into a new "Cutout" layer (selected, directly above the source; the source is transparent where they were) as one undo step, and writes nothing to the system clipboard.
7. [#7] Esc cascade in order: effect (the layer selection stays, SPM-92), then text, then selection.
8. [#8a]–[#8d] Drag an image from Explorer onto the empty Editor and onto an open session: drop outline; refused while a dialog is open; after several app-tab switches it opens once, not several times. (Simulated Tauri drag-drop event; the real Explorer drag is `O-03`.)
9. [#9] Type in a text box while panning; switch app tab mid-typing: the text commits.
10. [#10], [#10b], [#10c] Hover disabled controls (hit-tested by `disabled-hover.e2e.ts`, SPM-102: the pointer reaches the control itself, so its title can show) (Undo/Redo on a fresh session, sizing tools, Crop, Cut, Remove background, Save while busy): each has its reason in the title, never empty. An enabled control shows its SPEC §2 tooltip in the styled Tooltip, not the native title; the popup takes the pointer and a click dismisses it.
11. [#11] Fit / Cover / Long side / Resize at odd image sizes: each enabled exactly when its blocker passes.
12. [#12] Type in the side-length field: Resize follows the typed value; the typed value is never rewritten.
13. [#13] Effect sliders (Outline, Glow, Warp): commit by drag, wheel, typing; invalid value reverts on Enter/blur; Esc reverts and blurs. Brush and Tolerance fields commit on Enter/blur (native change), not per keystroke; a refused entry reverts to the current value (SPM-91).
14. [#14] Apply / Cancel on a raster layer and on a text layer: Outline on text keeps it a text layer; Glow on text bakes it to raster.
15. [#15] Switch tools (incl. T and the tool hotkeys): the left panel shows the right category.
16. [#16] App-tab switch and back: same left-panel category, a half-typed side length still in its field, the Long/Short choice kept.
17. [#17] Type in Tolerance, then wand-drag: the focused field isn't overwritten; with focus elsewhere it shows the dragged value.
18. [#18] Zoom label follows zoom/pan; Reset view works and is disabled while busy.
19. [#19] Select a layer far down the stack: the list scrolls to reveal it without moving rows already in view.
20. [#20] Add, Delete, Move up/down, Merge enable/disable as before; disabled ones carry their reason; hint line unchanged.
21. [#21] Actions: the current badge follows undo/redo (undo x3, redo).
22. [#22] Long Actions list, app-tab away and back: the current row is in view.
23. [#23], [#23b] Emoji box: Enter commits and hands focus back; Shift+Enter adds a line; >20 characters warns without blocking; a blocked box shows its reason; Ctrl+Z, Delete and tool letters typed in the box act on the box only.
24. [#24] Right panel left on Actions survives a trip to the Pack Manager and back.
25. [#25] Thumbnail session: Emoji tab hidden and panel on Layers; a sticker session brings Emoji back.
26. [#26] Thumbnail session on Actions, Close, open another Thumbnail: still on Actions.
27. [#27] No text selected: set font size, colour, outline: a new text starts with them (no outline by default, SPM-18). (The native colour dialog is `O-04`.)
28. [#28] Both eyedroppers pick; the font picker opens and selects.
29. [#29] Size and Outline width fields commit on Enter / leaving the field, not per keystroke; a refused entry (e.g. Size 5000) reverts to the current value (SPM-91).
30. [#30], [#30b] Change font, size, colour, outline colour, outline width, use both eyedroppers (SPM-90): the edit stays open and restyles live; focus returns to the textarea, the caret kept. (The native colour dialog is `O-04`.)
31. [#31] Press blank space in the Text tab, a caption, the Size / Outline label rows (caption, " px", padding): edit stays open, caret stays.
32. [#32] Enter, or a press on the canvas, a tool button, another tab, the layer list, a layer-action button, an empty spot of the right panel, Add text, Edit text: ends the edit as ONE undo step (text + style).
33. [#33] Esc cancels everything; style changes don't reach the next text's style (only a committed non-blank edit carries them).
34. [#34], [#34b] Tab out of a style control to another button: commits. Middle-button pan while typing: edit stays open. Right-click: on the canvas it ends the edit (owner 2026-12-02: accepted); on the edit field itself it keeps it open.
35. [#35] Ending an edit leaves the left panel on Text.
36. [#36] With an edit open, click a layer row: the edit commits AND the row is selected.
37. [#37a]–[#37f] Save paths: save as new (pack picker), replace origin, save thumbnail, decline, gone-origin save: wording and outcome as before (the Rust side is mocked; the real write is `O-05`).
38. [#38a]–[#38c] PNG over the import cap offers WEBP; exhausted inference shows the give-up question (mocked size results; the real encoder is `O-05`).
39. [#39] Saved-note links open the Pack Manager (sticker and thumbnail). (The real sticker it lands on is `O-06`.)
40. [#40a], [#40b] After a Settings re-point the links report gone, with the Editor on screen AND after re-pointing while it is off screen then switching to it (Emoji box disabled, Replace refused at once). (A real moved Library is `O-06`.)
41. [#41] Save as WEBP once: the next save dialog starts on WEBP. (The real encoding is `O-05`.)
42. [#42] Text-heavy session: open image, add text, type, pick a font in the Picker, change colour via eyedropper, move the text layer, undo through each step, save. The page half is scripted, each step asserted; "feels exactly as before" is the owner's (`O-07`).
43. [#43] Fast Refresh: in a running dev session with an Editor session open, edit a .tsx under `src/views/editor/` (change a label): it hot-swaps without losing the session.
44. [#44] Select tools panel at the 1100x600 window floor (SPM-95, owner rule 2026-12-02: a shrunk window may not clip a panel's contents): the body spills into scroll mode; the last control (Paste) sits below the visible bottom, scrolls into view, and its click runs the real handler (the headless no-image-on-clipboard message); the top row keeps its one line and its spacer keeps slack.
45. [#45] Right panel: at the 1100x600 floor nothing spills (the Layers/Actions boxes give way, the scroll mode stays off); shrunk to 1100x360, the Layers action grid's bottom row and the Emoji box are clipped and scroll into view; the bottom-most control (the Emoji box) takes its click (the Layers cells are disabled in the harness, so reachability is what is checked).

Item 5's page half is automated as `[#5 bonus]` in `owner-only.e2e.ts` (the Editor marks a bare Alt
keydown/keyup as handled while a session is open, and leaves it alone in a text field); the item itself
stays under **Owner-only on the real platform**, because no headless run can press a real Alt key or open
the Windows system menu.

### Pack list (`PL-…`, against the fake Library)

- [PL-01] Search filters by Title or Short Name, counts the matches ("N of M packs"), and hides the grips while it filters; a blank query shows everything again; no match names the query.
- [PL-02] The search text and its filter survive leaving the Pack Manager and coming back.
- [PL-03] New pack… derives the Short Name from the Title, opens the new Draft pack, and puts it at the top of the list.
- [PL-04] New pack… refuses a taken Short Name with the core's message; an edited Short Name is never derived again; a derived duplicate is made unique.
- [PL-05] Delete asks first: Cancel is the safe default (focused), Esc keeps the pack, nothing is deleted.
- [PL-06] Deleting a pack removes its row and says so; a folder that cannot be removed is reported with the path to delete.
- [PL-07] A row's badge is the most severe issue plus "+N" for the others, each issue as a tooltip line.
- [PL-08] The status badge: a clean Draft reads "Ready to upload", a clean Live pack reads nothing.
- [PL-09] A grip drag reorders the list (`reorder_pack`); Esc mid-drag cancels it.
- [PL-10] A row click opens its pack; the tab names it and the back button returns to the list.
- [PL-11] A pack whose full open check fails says so in its row, and opening it reports the reason.

### Pack view (`PV-…`)

- [PV-01] Title: Enter commits it; an empty or over-long Title is refused with the reason and the field reverts; `aria-invalid` follows the keystroke.
- [PV-02] Short Name: editable in Draft (it renames the pack folder), refused with the core's slug rules.
- [PV-03] Go Live asks first ("Go Live" / "Keep Draft", Keep Draft focused; Esc keeps the Draft) and locks the Short Name.
- [PV-04] Revert to Draft asks first ("Make Draft" / "Keep Live", Keep Live focused) and unlocks the Short Name.
- [PV-05] A Missing sticker: the tile flag, the count's warn state and its reason, the panel banner, disabled Edit and Send with the reason as the tooltip, and Refresh finds the file that vanished.
- [PV-06] Add images… imports the valid files, reports the rejected ones ("Not added" with each reason) and the empty-emoji flag on what arrived.
- [PV-07] Reorder mode: the toggle and its label, a drag that moves a sticker (`reorder_sticker`, files renamed), Esc exits, selection is off in the mode.
- [PV-08] Selection: click, Ctrl+click, Shift+click and Esc pick the detail or the aggregate panel.
- [PV-09] The Emoji String box: the live count, both warnings (empty and >20), warn-only rather than blocking, and what is stored.
- [PV-10] Send to pack… duplicates to another pack: the picker's gate, the source pack excluded, the append order and the copied Emoji String.
- [PV-11] Send to pack… with "Delete originals after sending" (Move): the source loses them and is renumbered.
- [PV-12] Send to pack… that cannot copy reports every file and changes nothing.
- [PV-13] Deleting one sticker and several: the confirmation (Cancel the safe default), the renumbering and the notice.
- [PV-14] Over 120 stickers: the count warns with the reason and the pack is not ready to go live.
- [PV-15] The thumbnail slot: empty, present, deleted (with its confirmation) and Missing.
- [PV-16] The panel's copy button copies the Emoji String, flashes green ("Copied") and restores.

### Upload list (`UL-…`)

- [UL-01] Upload… opens the list in pack order and keeps every sticker in order; Close and Esc close it, and the focus returns to the button that opened it.
- [UL-02] The lines above the list: the Draft note on a Draft pack, the over-120 warning, both at once, and no Draft note on a Live pack.
- [UL-03] A sticker's row: #N, its preview, the icon-only Open in explorer (named "Open #N in explorer", the contract tooltip, and it reveals that file), the copy button (named for its row) and the Emoji String box.
- [UL-04] A Missing sticker's row: the Missing art, Open in explorer disabled with the Missing reason, no row flag, and copy and the emoji box still working.
- [UL-05] The thumbnail entry: last, unnumbered, no copy button, the "Thumbnail — no emoji" note; Missing shows the thumbnail's own reason; no thumbnail means no entry.
- [UL-06] The focus starts on the first enabled Open in explorer (Close when none is enabled); opening the list ends Reorder first.
- [UL-07] Ready to go live: the green Upload… button and its "Ready to go live" tooltip, recomputed as the Emoji Strings are edited inside the list.
- [UL-08] Ready is recomputed on Refresh, on an added sticker (no emoji yet), on delete, on Go Live (never green) and on Revert to Draft.
- [UL-09] Not ready: no stickers disables the button with its reason; a Missing sticker or a Missing thumbnail takes the tone away while the list stays available.
- [UL-10] The row's copy button copies that row's emoji and flashes (green, the check icon, the live region's "Copied", then back).
- [UL-11] The row's Emoji String box saves through the same command: non-emoji stripped, an empty string stored (warn only), Enter commits, and the pack view's tiles, panel and count follow.

### Settings (`ST-…`)

- [ST-01] Appearance: Light and Dark flip `data-theme`; the choice survives a reload; Follow system tracks the OS setting live and removes the override.
- [ST-02] Emoji font: all four styles change the drawing stack; Custom asks for a file through the picker, reads it, names it in the "Using:" row, offers "Choose another file…", and switching away and back reuses the remembered file with no picker.
- [ST-03] Emoji font: a wrong suffix is refused with the core's message and nothing sticks; a file the web engine refuses is reported as `<file name> looks like a font, but the app's embedded web engine refused to load it. (<the engine's raw error>)` (file name only, no directory, no further sentence) and the earlier style keeps rendering.
- [ST-04] Library path: re-pointing at a picked library.db switches the Library (the file's folder is what is passed), says "Status: Ready", and lands back on Settings.
- [ST-05] Library path: a picked file that is not library.db is refused with Settings' own wording; Cancel keeps the Library and says nothing.
- [ST-06] Library path: a folder without an intact Library is refused with the core's message and the old path stays.
- [ST-07] Library path: Create fresh Library… confirms the folder first (Esc creates nothing), then creates it and shows the new path.
- [ST-08] Credits: Open licence texts says nothing on success and shows the core's message on failure.
- [ST-11] Library path: Create fresh Library… on a folder that already holds files is refused with the core's "is not empty" message and the old path stays.
- [ST-09] An unusable Library boots on Settings with the shell's banner and the card's "Not usable: …" status.
- [ST-10] First run: the default Library path is suggested, another folder can be chosen, and creating it lands on the Editor.

### Regression tests outside the checklist (`SPM-…`)

`title-wrap.e2e.ts` (SPM-94, the Pack view Title field; SPEC §5 carries the numbers):

- [SPM-94] A 64-character Title shows whole at the 1100x600 floor: the field wraps and the header row keeps Short Name and the status buttons.
- [SPM-94] A Title that fits keeps the header on one line at the 1100x600 floor (the field is one 38px row and the other header controls sit on its line).

`picker.e2e.ts` (SPM-98, the shared Picker's arrow-key navigation and highlight; SPM-102, its rows' flushness):

- [SPM-98] The save dialog's pack picker: ArrowDown/ArrowUp/Home/End and PageDown/PageUp move the single highlight.
- [SPM-98] The pack picker keeps one highlight: hovering then ArrowDown moves that same highlight.
- [SPM-98] Enter picks the highlighted pack: the field shows its Title, the list closes, Save enables.
- [SPM-98] One line per pack in the four old columns, a long Title ellipsizes, the list is the field's width.
- [SPM-98] The font picker (the same Picker): arrow keys move its one highlight, its entries are one line.
- [SPM-102] The pack picker's rows are flush with the dropdown's sides (SPEC §2): row edges equal the list's inner edges, which equal the popup's inner frame; every row's computed border-radius is 0; the popup clips to its own rounded corners; the highlighted row keeps its inset accent bar.
- [SPM-102] The font picker (the same Picker) has the same flush, square rows.

`panel-jump.e2e.ts` (SPM-102, the side panels' tab switching; SPEC §6 Layout; runs in a Chromium that draws classic scrollbars, as WebView2 does):

- [SPM-102] Left tools panel, at 1350x1000 and at the 1100x600 floor: switching Select / Paint / Effects / Text (forward, then back) leaves the panel, tab strip and body boxes, every leaf's x and width, the body's content width and the first content element unchanged.
- [SPM-102] Right panel, at both window sizes: the same for Layers / Actions / Emoji.
- [SPM-102] Right panel in a Thumbnail session at a 400px-high window: the hidden Emoji tab's taller section does not turn the scroll mode on (a sticker session at the same size does).
- [SPM-102] Both panels, in both themes: the body's four computed corner radii are equal and above 0 (the top-left corner was square), and the pixel at the top-left corner falls through the rounded curve to a transparent or equally rounded element, never the body or a square painter.

`disabled-hover.e2e.ts` (SPM-102, disabled controls keep hover hit-testing so their title shows; SPEC §2):

- [SPM-102] Editor: disabled Undo, Redo and Crop receive the pointer at their centre and carry a title.
- [SPM-102] Editor, busy: disabled Save and the Long/Short side select receive the pointer at their centre and carry a title.
- [SPM-102] Pack Manager: a disabled Upload… (empty pack) and a Missing sticker's Open in explorer receive the pointer at their centre and carry a title.

`pack-view.e2e.ts` (SPM-103/SPM-104, the shared emoji-count fixture through the real page):

- [SPM-103] The pack view's live "N / 20" counter agrees with every case in `src/shared/emoji-count-cases.json` — the same fixture the Rust core (`library/stickers.rs`) and the model layer (`tests/emoji-count.test.ts`) run — so the browser's grapheme segmentation (U+FEFF, U+0085, ZWJ families, flags, skin tones included) cannot drift from either.

### Native core and command contract (unit tests)

- `library/files.rs`: when a final name is occupied during recovery, the outside file and pending sticker temp survive; recovery completes after the conflict is removed.
- `library/files.rs`: an empty copy succeeds; verification rejects changed bytes of the same length on the next copy, removes the corrupt copy, and leaves the source intact.
- `library/files.rs`: removing names skips absent ones, reports the first removal error, and still removes a later staged file.
- `library/files.rs` (SPM-100): interrupting recovery after a partial or complete placement still reaches the committed sticker order and file bytes on the next recovery.
- `library/packs.rs` (O-16 core case): opening an externally renamed pack recreates the expected folder empty, reports the stickers Missing, and leaves the files in the moved folder intact.
- `commands.rs` (O-06 core case): two real temp Libraries with colliding pack and sticker ids; one is moved on disk and re-pointed at, then restored and re-pointed at again, both times through the real `repoint_library` — the new rows load, the moved file's facts are served from its new path, and the state memo's Missing flag never leaks across a re-point on either leg (the memo is primed with Missing again between the two re-points).
- `editor/encode.rs`: WEBP at the exact byte cap stays lossless and decodes to the original pixels.
- `commands.rs`: create writes the Library database and saves the path in app config; a nonempty folder is refused without disturbing its contents or selection. Re-point refuses a directory without a valid Library, persists the intact Library's path without changing its emoji style, and loads the new sticker's file facts despite matching ids in the old Library.
- `save_commands.rs`: after an Editor sticker or same-format thumbnail replacement, a plain Pack Manager view load shows the new file facts from disk.
- `commands.rs` (O-14 command case): the default path joins the operating system's resolved Documents folder and `Stickerpack Library`; the Linux case redirects Documents through XDG.
- `library/desync.rs`: a plain view load keeps the last explicit thumbnail check across external creation and deletion. A directory named `001.png` counts as a Missing sticker, with no file facts.
- `limits.test.ts` and `library/stickers.rs`: the shared limits match SPEC §7; PNG bytes under a `.webp` name are rejected; a 100×100 PNG thumbnail at 128 KiB is accepted and one byte over is refused.
- `emoji-count.test.ts`, `editor-emoji.test.ts`, and `library/stickers.rs` (SPM-104): both counters ignore U+0085 and U+FEFF; both characters are removed from the Editor append payload and from a persisted Emoji String.
- `command-contract.test.ts`: every Tauri command invoked by the TypeScript source is registered in Rust, including the Editor's raw IPC calls. The only Rust-only registrations are the two clipboard handlers awaiting SPM-68.
- `api.test.ts`, `pack-manager-api.test.ts`, and `commands.rs`: app state, default path, create, re-point, and the 21 tested Pack Manager wrappers send the expected commands and argument objects. Rust serializes the actual app-state DTO as camelCase and produces the default Library path.

---

## Sheet-reviewed (visual)

Run `bun run e2e:sheet` (about 2 minutes, 35 PNGs per theme) and open
`tests/e2e/sheet-output/index.html` — a plain contact sheet
that opens from the file system, every screen and dialog in **both themes** at 1280×860, plus the Editor at
its 1100 px floor. The data on screen is the e2e fake's (ADR-0011): judge looks, composition and taste,
never behaviour. The run checks itself: it declares its whole schedule up front, writes `manifest.json` of
the EXPECTED shots independently of what the tour captured, and exits non-zero on any page error, console
error, failed step or missing shot. The measurable halves of the `S-…` lines below — WCAG contrast, bounds,
overlap, columns, copy — are asserted with numbers by `sheet-review.e2e.ts` (`S-01`–`S-11`); the sheet is
where the eye judges what numbers cannot.

- [S-01] Editor empty (`light/editor-empty.png`, `dark/editor-empty.png`): the empty state's copy, its Open image button, the toolbar's resting look, the panel's empty tabs.
- [S-02] Editor with an open image session: the stage, the layers list, the status strip, and that nothing overlaps or clips at 1280 — and the stage's painted pixels match a recorded reference in each theme, within a rounding tolerance (a pinched or shifted stage that stays in bounds fails).
- [S-03] The Editor at the 1100 px floor (both themes, empty and with a session): the top row's ten buttons stay on one line, the right panel keeps its columns without clipping, and the left panel stays in bounds, off the stage and out of its shrunk-window scroll mode (its font popup may overlay the canvas by design).
- [S-04] Pack list with mixed states, in both themes: the issue badge ("121 / 120", "1 Missing", "Thumbnail Missing", "1 emoji issue" and their "+N" forms), the "Ready to upload" badge, the silent Live row, the row thumbnails, the header's count, and every badge's text contrast on its tone fill.
- [S-05] Pack view with a Missing sticker and both emoji issues, in both themes: the tiles' flags, the Missing art's dashed warning boundary, the warn count, the detail panel's banner and its disabled actions, the notice line (Refresh's "Checked the pack folder: 1 Missing."), and the banner's and notice's text contrast.
- [S-06] Pack view in Reorder mode, in both themes: the tiles' grab cursors and success-tint fill, the drag ghost that follows the pointer, the instructions that replace the details, and the "Done reordering" button.
- [S-07] The Upload list dialog over the 121-sticker Draft, in both themes: the Draft note and the warning line, the fixed columns (#N, preview, Open in explorer, copy, the emoji box) and the copy button fully visible on EVERY row, ten emoji fitting their box, the thumbnail row's "Thumbnail — no emoji" note, all of it measured again against the dialog as it is at the 1100 px floor (not the 1280 box).
- [S-08] Settings: the four cards, the Library path in mono, the "Using:" row, the Credits text and the message lines.
- [S-09] The first-run screen: the welcome copy, the default path, the two buttons and the muted note.
- [S-10] The in-app dialogs (New pack, Delete this pack?, Delete sticker #N?, Delete N stickers?, Go Live?, Revert to Draft?, Send to pack, Not added, Edit sticker #N?, Create fresh Library, the Editor's Save sticker and Save thumbnail dialogs, Too large as PNG, Too large even as WEBP, Not a valid sticker, Dropped image, the thumbnail source question (Replace/Create a thumbnail?), Copy which sticker?, Delete thumbnail?): title, body, button order, the safe choice's prominence, and that every one is legible over the page in both themes — every dialog in the list, through one parametrised loop over a dialog-opening table.
- [S-11] The ready-to-go-live **Upload…** button (`light/pack-view-ready.png`, `dark/pack-view-ready.png`): its green fill, its boundary and label contrast against the painted header behind it (the ancestor walk, not a guessed container), and that the colour is never the only signal — the tooltip says it in words, and its own text contrast is measured, in both themes.
- [S-12] The overall theme pairing: every screen above exists in light and dark, the dark surfaces do not crush the borders, and the accent tones stay distinguishable. The manifest half is automated: the sheet's run fails on any shot missing from its declared schedule, so the pairing count cannot silently drift. The palette harmony stays with the owner's eye.
- [S-13] Item 42's "feels exactly as before": the Editor's session screen is the closest the sheet gets to it; the real judgement is on Windows (`O-07`).

---

## Owner-only on the real platform

No headless Chromium run can answer these: they are WebView2/Windows facts, native dialogs, or the real
Rust backend writing to a real disk. Each line says what to check.

- [O-01] (item 5) Alt press/release doesn't flip zoom or open the system menu; AltGr still types its characters. (The in-page halves are `[#5 bonus]` — Alt keydown/keyup marked handled — and `[O-01]` — a wheel notch with Alt held still zooms the stage around the pointer, the anchor staying put.)
- [O-02] (item 6) Ctrl+V with an image file copied in Explorer puts that image on the canvas as a new layer; with only text on the clipboard, Ctrl+V is refused and the message line says why ("The clipboard holds no image to paste."). (Ctrl+X is not part of this item: Cut never writes the system clipboard, it lifts the selected pixels into a new "Cutout" layer, SPEC §6, and item 6 covers it in the app.)
- [O-03] (item 8) Drag an image file from Windows Explorer onto the window (empty Editor and an open session): the drop outline follows the pointer, and the drop opens it once. Drag a file onto the window while a dialog is open: nothing happens.
- [O-04] (items 27 / 30) The colour swatch opens the Windows colour dialog; a picked colour reaches the text and the next text.
- [O-05] (items 37 / 38 / 41) Save writes a real file: PNG and WEBP encodings, the 512 KB and 512 px sticker rules, the 128 KB and 100 px thumbnail rules, the "too large" give-up flow on a real encoder, and the next dialog's remembered format. (The encoder and write paths are Rust-tested — see the unit-test section; the webview's wiring — the file on disk decodes to the saved PNG and the note's KB matches it — is `[O-05]` in `owner-only.e2e.ts`.)
- [O-06] (items 39 / 40) The saved note's "Show in Pack Manager" link lands on the real sticker; re-point at a real moved/restored Library, on screen and from an off-screen Editor session, and the links report the sticker gone with the Emoji box disabled and Replace refused at once. (The fake-Library colliding-id case — the note reports the sticker gone rather than landing on the new Library's reused id, and the off-screen Edit session comes back refused at once — is `[O-06]`; the real moved-then-restored Library through the real `repoint_library` path — two temp databases with colliding ids — is Rust-tested in `commands.rs`. What stays with the owner is the one re-point on a real Windows disk.)
- [O-07] (item 42) The text-heavy session "feels exactly as before": open an image, add text, pick a font, eyedrop a colour, move the text layer, undo through each step, save, and compare by hand with the last release.
- [O-08] The native file dialogs: Add images…, Replace…, the emoji font picker (its .ttf/.otf/.woff2 filter), the thumbnail's image picker and the library.db picker (the .db filter, the default path, and that a folder picker is never used for re-pointing) — check they open, filter, and start where they should. (What the app asks the dialog plugin for — every picker's filters, multiplicity, folder mode and start path, the first-run folder picker starting at the suggested default included — from the recorded call log, is `[O-08]`; the native filtering itself is the owner's.)
- [O-09] The real system clipboard behind the copy buttons (the pack view's panel and every Upload list row): copy an Emoji String, paste it into Notepad — the exact string arrives, and the button flashes green. A clipboard the OS refuses fails red. (A stubbed refusal turning the button red, saying so and resetting is `[O-09]`; the real Notepad paste is the owner's.)
- [O-10] Drag out: press a preview in the Upload list (sticker and thumbnail) and drag it into Telegram Desktop's @Stickers chat — a real file drag with the app's own cursor image (Windows OLE; other platforms do not drag). (The drag threshold and the dragged ids — sticker and thumbnail — are `[O-10]`; the real cursor image and the Telegram drop are the owner's.)
- [O-11] "Open in explorer" on each row: Explorer opens with that file selected; a Missing file leaves the button disabled with its reason. (The reveal commands' ids — each row's own sticker, the thumbnail its own — and the Missing row's disabled button are `[O-11]`; the real Explorer selection is the owner's.)
- [O-12] The real emoji font engine (WebView2/Blink): pick a custom .woff2, a font over 128 MiB (the message must name the limit before the engine's opaque refusal), and a font Windows renders but Blink refuses (the app must fall back to Android with the message in Settings). Check the emoji in the app follow the choice without a restart. (The refusal messages and the kept style — a bad or over-cap pick keeps the live style — are `[O-12]` as far as headless allows, and so is the boot fallback: a stored custom font whose bytes the engine refuses makes app start fall back to the Android stack with the message in Settings (`[O-12]`, garbage font bytes served by the fake); the real WebView2 font acceptance is the owner's.)
- [O-13] The window chrome: the Windows title bar follows the Light/Dark choice (Follow system hands it back to the OS). (The recorded `set_theme` calls — light, dark and null back — are `[O-13]`; the title-bar pixels are the owner's.)
- [O-14] In the real first-run screen: the suggested `Documents\Stickerpack Library` on this machine, refusing a folder that already holds files, and creating the folder and database on a drive letter with no space. The Rust path and create commands are covered in `commands.rs` above.
- [O-15] The real Rust Library: a sticker file renamed or deleted outside the app is Missing after Refresh; Replace fills the slot and keeps position and emoji; Send to pack's two-phase transaction leaves nothing half-copied when a copy fails; a Live pack's Short Name is locked; the 120-sticker cap and the Emoji String's 1–20 count agree with the real core on ZWJ families, flags and skin tones. (Every rule is Rust-tested — see the unit-test section — and every rule's UI wiring is driven from the real page: Missing-after-Refresh is `PV-05`, Replace-through-the-button is `[O-15]`, the failed Send is `PV-12`, the Live lock is `PV-03`/`PV-04`, the cap is `PV-14`, and the count agreement is `[SPM-103]`. A real Rust Library on a real disk stays the owner's.)
- [O-16] In the real app: a pack folder locked by another program (delete reports the leftover path), and restart after a locked or externally renamed folder. The core's pack-open behavior after an outside rename is covered in `library/packs.rs` above.
- [O-17] The native `<select>` popup in both themes (SPM-97): open Appearance and Emoji font in Settings, in Light and in Dark, and check by eye the highlighted option inside the popup (its text against its highlight). Only WebView2 on Windows can show it; headless Chromium draws no popup. (The page's `color-scheme` following the app's theme — dark, light, and the OS while on Follow system — is `[O-17]`; the popup pixels are the owner's.)
