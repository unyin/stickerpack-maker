# Owner checklist — what is automated, what the sheet shows, and what only the real platform can answer

Source: PR #60 (S08-S10, 22 items), #61 (S11), #62 (S12: S08 + S11 lists verbatim, text-heavy session,
hot-swap). SPM-96 (2026-12-02) added the Pack Manager and Settings coverage, the honest mock of the Rust
IPC contract, and the screenshot sheet, and re-cut this file into the three sections below.

**History.** The Editor items 1–45 keep their numbers: the existing tests name them (`[#7] Esc cascade …`),
so the numbers are part of the suite, not a reading aid. Every line says exactly what its test asserts —
where a test proves only part of an item, the line says which part. The parts a Windows/WebView2/Rust fact
owns are listed under **Owner-only on the real platform** as `O-NN` lines; where a page half exists it is
automated and the `O-NN` line names its test.

## The id scheme

Every e2e test's name starts with its checklist id, so a failure names the item it covers. The one exception is a regression test outside the checklist, which starts with its Trekker task id (`[SPM-NN]`) instead; those are listed under **Regression tests** below. The suite is
`bun run e2e`; one file is `bun test --preload ./tests/e2e/harness/preload.ts ./tests/e2e/<file>`.
`tests/checklist-ids.test.ts` keeps this table honest: every id a test runs must be claimed by the table (a sub-letter test like `#8b` is claimed by its number's range), every id claimed as automated — in the Automated section or this table — must have a test (a claimed number is backed by its sub-letter tests; the only ids allowed to go untested are the ones a manual section owns and nothing claims), and every id-bearing file must be listed in the table, under a name that is a real file.

| Prefix | Area | File | Ids |
| --- | --- | --- | --- |
| `#N` | Editor (the original 43 items plus 44–45 from SPM-95; sub-letters where one item has several tests, e.g. `#8a`–`#8d`) | `canvas`, `drop`, `text`, `toolbar`, `rightpanel`, `saves`, `save-dialog`, `save-errors`, `import`, `session`, `hmr`, `panel-scroll`, `owner-only` | `#1`–`#45` |
| `PL-NN` | Pack Manager — the pack list | `pack-list.e2e.ts` | `PL-01`–`PL-11` |
| `PV-NN` | Pack Manager — one pack's view | `pack-view.e2e.ts` | `PV-01`–`PV-19` |
| `UL-NN` | The Upload list dialog | `upload-list.e2e.ts` | `UL-01`–`UL-13` |
| `ST-NN` | Settings (and the first-run screen it shares state with) | `settings.e2e.ts` | `ST-01`–`ST-11` |
| `S-NN` | The Sheet-reviewed items' measurable halves (WCAG contrast, bounds, columns, copy) | `sheet-review.e2e.ts` | `S-01`–`S-11` |
| `O-NN` | The Owner-only items' automatable halves (the recorded commands' arguments, the app's wiring, the DOM state that follows) | `owner-only.e2e.ts` | `O-01`, `O-05`, `O-06`, `O-08`–`O-13`, `O-15`, `O-17` |
| `SPM-NN` | Regression tests outside the checklist, named by Trekker task | `title-wrap.e2e.ts`, `picker.e2e.ts`, `panel-jump.e2e.ts`, `disabled-hover.e2e.ts`, `window.e2e.ts` + `tests/window-config.test.ts`, `pack-view.e2e.ts`, `pack-list.e2e.ts`, `toolbar.e2e.ts`, `scroll.e2e.ts`, `quit-guard.e2e.ts` | `SPM-93`, `SPM-94`, `SPM-98`, `SPM-102`, `SPM-103`, `SPM-108`, `SPM-112`, `SPM-114`, `SPM-115` |

The three buckets are: **Automated** (a running test asserts it), **Sheet-reviewed** (the screenshot
sheet shows it and a running test measures its numbers), and **Owner-only on the real platform** (the
half a Windows/WebView2/Rust fact owns). "Owner-only" does not mean "unautomatable": most `O-NN` lines
have an automated page half in `owner-only.e2e.ts` and Rust tests for the core half — each line below
names them and says what stays manual and why.

---

## Automated

### Editor (items 1–45; the original numbers, each line worded to what its test asserts)

1. [#1] Move records a step; Rectangle and Lasso draw polygons; Wand click, Shift-click and Alt-click change the masks and outlines. Ctrl+Z/Ctrl+Y step back and forward before Esc clears the selection, and Esc takes the selection's Select row and its steps out of the Actions list. Erase, Restore and Warp change pixels, and undo restores the pre-Warp pixels and can return the document to its opened state.
   - [#1b] Lasso: Shift+Enter adds the drawn loop, and Alt pressed only at release on the start point subtracts the loop. Each closure adds one selection step.
   - [#1c] A wand tolerance drag is one undo step even though it refills several times; its final mask matches a click at the final tolerance.
   - [#1d] A corner drag keeps aspect ratio about the opposite corner; Alt resizes about the centre, and Shift-dragging the rotation handle snaps to 15°.
2. [#2] Zoom/pan persists across an app-tab switch and back; a newly opened image still fits.
3. [#3] On opening a 300×200 image and after an app-tab round trip, the crop guide is visible at (0,0), 512×512. Fit, Cover and Long side are enabled; Resize and Crop are blocked with their reasons, and Crop's button names the actual box.
4. [#4] Switching tabs during Erase, Warp or Wand keeps the view and undo trail. The interrupted paint strokes don't change the committed pixels. The Wand press leaves the red-quadrant mask, which Ctrl+Z removes and Ctrl+Y restores before Esc clears it.
6. [#6] Ctrl+S mid-stroke is refused with the reason; Ctrl+V pastes an image as a new layer (synthetic paste event only; the real clipboard's Paste is `O-02`); Ctrl+X is the Cut tool: with nothing selected it says why, and with a Rectangle on one image layer it lifts the selected pixels into a new "Cutout" layer (selected, directly above the source; the source is transparent where they were) as one undo step. Cut leaves browser clipboard text intact and sends no native clipboard command.
   - [#6c] The Paste button reads a stubbed browser clipboard: an image becomes a selected "Pasted image" layer at native size, centred, in one undo step. If the read is refused, the message says to use Ctrl+V and nothing is added.
7. [#7] Esc cascade, innermost first: the drawn region, then the effect preview (the layer selection stays, SPM-92), then the layer selection; an open text edit takes Esc alone, leaving the selection and the tool alone.
8. [#8a]–[#8d] Drag an image from Explorer onto the empty Editor and onto an open session: drop outline; refused while a dialog is open; after several app-tab switches it opens once, not several times. (Simulated Tauri drag-drop event; the real Explorer drag is `O-03`.)
9. [#9] Middle-button panning while typing moves the view by the drag without zooming, and typing continues in the open text box. Switching app tabs commits the text.
10. [#10], [#10b], [#10c] Hover disabled controls (hit-tested by `disabled-hover.e2e.ts`, SPM-102: the pointer reaches the control itself, so its title can show) (Undo/Redo on a fresh session, sizing tools, Crop, Cut, Remove background, Save and the Add cell while busy): each starts with the control's own name, and the fresh session's titles name a reason after the dash; the Cut, Remove background (text layer), busy Save, busy Add image as layer… (its idle copy), Reset view and Undo titles are pinned word for word, and the Add cell is enabled again once the work ends. [#10b] Fit in 512, Restore and Move show their exact SPEC §2 text in the styled Tooltip and carry no native title; a disabled Undo keeps "Undo (Ctrl+Z) — Nothing to step back to yet" as its title. [#10c] The popup takes the pointer and a click dismisses it.
   - [#10d] The Cut button, with a Rectangle drawn on the one image layer: a selected "Cutout" layer holds the opaque lifted pixels, the source is transparent inside the rectangle and untouched outside, one "Cut" step, Move comes back, and Cut is blocked again with its reason; Undo restores the pixels.
   - [#10e] Crop to 512×512 on a 1000×800 image: the layer becomes 512×512 at (0,0), the canvas stays 512 and the view does not move, one "Crop" step, then Crop is blocked ("Everything is already inside the 512×512 box."); Undo brings the 1000 px layer back.
   - [#10f] Guide hides and shows the crop box and its outline on the canvas; it adds no step and leaves Undo disabled.
   - [#10g] Feather (on by default): the wand mask has a half-covered boundary (coverage 0/128/255) and the request says feather; unchecked, the same click is hard-edged (0/255); checked again, soft again.
   - [#10h] Remove background on the base image: the background corner turns transparent, another quadrant stays opaque, one "Remove background" step, Rust is sent the layer's own 300×200 size, the progress note clears; Undo restores the pixels.
   - [#10i] With the model not cached: the first use asks "Download the background removal model?" with "179 MB"; Cancel starts nothing. Download shows the 0% progress note (also as the disabled Save's title) and Cancel download; cancelling says "The model download was cancelled.", caches nothing and edits nothing. A retry downloads, then removes the background as one step. A flat one-colour layer gets the model's no-subject sentence in the error tone, no step and unchanged pixels.
   - [#10j] The fake's model download mirrors Rust's one-at-a-time lock (ml/mod.rs): a second download sent while the first copies gets no progress report and no outcome until the first ends, then answers "done" with no report of its own; the app's removal still lands.
11. [#11] Fit / Cover / Long side / Resize at odd image sizes: each enabled exactly when its blocker passes. Fit pressed on a 333×177 image scales the layer (not its pixels) so its width fills 512, centred, as one "Fit in 512" step; Fit is then disabled ("The image already fills 512×512."), and Undo enables it again.
12. [#12] Type in the side-length field: Resize follows the typed value; the typed value is never rewritten.
13. [#13] Effect sliders (Outline, Glow, Warp): commit by drag, wheel, typing; invalid value reverts on Enter/blur; Esc reverts and blurs. Brush and Tolerance fields commit on Enter/blur (native change), not per keystroke; a refused entry reverts to the current value (SPM-91).
   - [#13b] Outline's colour row: the swatch starts at #ffffff; a typed #00ff00 reaches the live preview's request and the swatch gives up the focus; Apply bakes a ring that averages to exactly #00ff00, the picture's own red is intact, one "Outline" step, back to Move.
   - [#13c] Outline's and Glow's eyedroppers: a fully transparent spot refuses with its reason and the pick stays; a sample (#43a047, #1e88e5) goes into the swatch and the request, and Apply bakes that colour.
   - [#13d] While the Editor is busy (an Add image as layer… import held), Outline's and Glow's swatches and eyedroppers are all disabled; when the import ends they are all enabled again.
14. [#14] Apply / Cancel on a raster layer and on a text layer: Outline on text keeps it a text layer; Glow on text bakes it to raster. The Glow preview draws a halo above the photo's edge on the canvas, and Cancel leaves every canvas pixel as it was before the preview.
15. [#15] Switch tools (incl. T and the tool hotkeys): the left panel shows the right category.
16. [#16] App-tab switch and back: same left-panel category, a half-typed side length still in its field, the Long/Short choice kept.
17. [#17] Type in Tolerance, then wand-drag: the focused field isn't overwritten; with focus elsewhere it shows the dragged value.
18. [#18] Zoom label follows zoom/pan; a pan moves the view by the drag's delta without zooming; Reset view works and is disabled while busy.
19. [#19] Select a layer far down the stack: the list scrolls to reveal it without moving rows already in view.
20. [#20] Delete, Move up/down and Merge follow the layer selection and stack order; blocked Delete/Move/Merge show their reasons, and the layer hint follows the selection. Pressing Add image as layer… puts the picked image on top at its native size, centred and selected, in one undo step.
21. [#21] Actions: the current badge follows undo/redo (undo x3, redo).
22. [#22] Long Actions list, app-tab away and back: the current row is in view.
23. [#23], [#23b] Emoji box: Enter commits and hands focus back; Shift+Enter adds a line; 21 emoji shows “21 emoji: Telegram allows at most 20.” without blocking, and 20 shows no warning; a deleted origin blocks the box with its reason; Ctrl+Z, Delete and tool letters typed in the box act on the box only.
24. [#24] Right panel left on Actions survives a trip to the Pack Manager and back.
25. [#25] Thumbnail session: Emoji tab hidden and panel on Layers. Edit it, then Close requires “Unsaved changes”; Discard empties the Editor, and a sticker session brings Emoji back.
   - [#25b] Close with unsaved edits requires “Unsaved changes”. Keep editing preserves the layers, selection, undo trail and dirty state; Esc closes the question and keeps the session, its layers, trail and dirty state the same way (SPEC §2: Esc chooses the safe option); Discard empties the Editor and clears undo and dirty state.
26. [#26] Edit a Thumbnail session on Actions. Close requires “Unsaved changes”; Discard empties the Editor. Open another Thumbnail: still on Actions.
27. [#27] No text selected: set font size, colour, outline: a new text starts with them (no outline by default, SPM-18). (The native colour dialog is `O-04`.)
   - [#27b] At the 1100×600 window floor, with the panel body in its scroll mode (`data-scroll="1"`), the Text tab's open font list keeps its 300 px width past the panel's edge, ends inside the window, no ancestor covers its edges, and its last option takes the click.
   - [#27c] At a height where the Text body has room to scroll (1100×580 on every platform; the 600 floor leaves Text no scroll range on macOS), with the panel body in its scroll mode, a mouse wheel on the panel body scrolls it (the font field moves) and closes the open font list.
   - [#27d] At the 1100×600 window floor, with the panel body in its scroll mode and more installed fonts than the list shows, the picker lists families in case-insensitive name order. A mouse wheel inside scrolls the list, the font field does not move, and the list stays open with its options showing.
28. [#28] Both eyedroppers pick; the font picker opens and selects.
29. [#29] Size and Outline width fields commit on Enter / leaving the field, not per keystroke; a refused entry (e.g. Size 5000) reverts to the current value (SPM-91).
30. [#30] With an edit open, the font, font size, text colour, outline width and outline colour restyle it live (a refused entry reverts to the pending value); the edit stays open, focus returns to the textarea, and nothing reaches the document until the edit ends. [#30b] Both eyedroppers (SPM-90): a fully transparent spot refuses and the pick stays; a sample restyles the live edit with the textarea focused and the caret kept, and the picks land with the typed text when the edit commits. (The native colour dialog is `O-04`.)
31. [#31] Press blank space in the Text tab, a caption, the Size / Outline label rows (caption, " px", padding): edit stays open, caret stays.
32. [#32] Enter, or a press on the canvas, the toolbar's Fit in 512 button (no tool-panel button can be pressed mid-edit; Fit stands in, adding its own document row, undone first), another tab, the layer list, a layer-action button, an empty spot of the right panel, Add text, Edit text: ends the edit as ONE undo step (text + style).
33. [#33] Esc cancels everything; style changes don't reach the next text's style (only a committed non-blank edit carries them).
34. [#34], [#34b] Tab out of a style control to another button: commits. Middle-button pan while typing: edit stays open. Right-click: on the canvas it ends the edit (owner 2026-12-02: accepted); on the edit field itself it keeps it open.
35. [#35] Ending an edit leaves the left panel on Text.
36. [#36] With an edit open, click a layer row: the edit commits AND the row is selected.
37. [#37a]–[#37f] Save paths: save as new (pack picker), replace origin, save thumbnail, decline, gone-origin save: wording and outcome as before (the Rust side is mocked; the real write is `O-05`). [#37a] starts with an unsaved change, writes a 512×512 PNG into the pack's folder, the note names that file and its size, and the change is saved. [#37d] writes a 100×100 PNG thumbnail into the pack's folder and the pack points at it. [#37e] after declining WEBP the PNG radio is still the selected one.
   - [#37g] No remembered pack: the empty pack field has the focus, and Save is disabled with "Choose a pack to save into".
   - [#37h] A pack open in the Pack Manager: the field starts on it, Save has the focus, and Enter alone saves a PNG into that pack's folder.
   - [#37i] New pack… opens an inline form in the same dialog (Title focused, Short Name derived as sea_lions); Create and select chooses the new Draft pack, Esc closes the list and keeps it, and a WEBP save writes the pack's first sticker into its folder.
   - [#37j] The pack picker narrows by Title (prefix matches first) and by Short Name, says "No pack matches." when nothing matches, and Esc or leaving the field closes the list and puts the chosen pack back; Save then writes into that pack.
   - [#37k] The pack list fails: the core's message shows, Save stays disabled, Cancel closes, nothing is saved.
   - [#37l] Replacing a sticker whose pack cannot be read: Replace is disabled with the gone line, "Save as a new sticker" is selected, and the new save goes through.
   - [#37m], [#37n] A thumbnail whose pack cannot be read, or was deleted after the session opened: Save is disabled with the pack-gone line, and even a forced click writes no file.
   - [#37o] The write fails: the reason shows in the dialog, the format and pack are kept, the session stays unsaved and no file exists; a second Save writes the file and clears the unsaved change.
38. [#38a], [#38b] A PNG over the 512 KB sticker cap is offered Save as WEBP and saves as WEBP; a WEBP that still exceeds the cap — the encoding exhausted — shows the give-up question, whose two ways out both work (mocked size results; the real encoder is `O-05`).
   - [#38c] The import cap: an image over 2000 px is asked Scale to fit or Cancel (`Image too large`); Cancel adds nothing and Scale to fit loads a 2000×286 layer. [#38d] Add image as layer… and the Paste button both prompt at 2100×300 the same way.
39. [#39] Saved-note links open the Pack Manager (sticker and thumbnail). (The real sticker it lands on is `O-06`.)
40. [#40a], [#40b] Both re-point from Settings while the Editor is off screen. [#40a]: switching back, the saved note's link — a sticker's, and a thumbnail's — says the sticker (the pack, for a thumbnail) no longer exists, having been saved into the Library used before. [#40b]: an open Edit session comes back with the Emoji box disabled and Replace refused at once. (A real moved Library is `O-06`.)
41. [#41] Save as WEBP once: the next save dialog starts on WEBP. (The real encoding is `O-05`.)
42. [#42] Text-heavy session: open image, add text, type, pick a font in the Picker, change colour via eyedropper, move the text layer, undo through each step, save. The page half is scripted, each step asserted; "feels exactly as before" is the owner's (`O-07`).
43. [#43] Fast Refresh: in a running dev session with an Editor session open, edit a .tsx under `src/views/editor/` (change a label): it hot-swaps without losing the session.
44. [#44] Select tools panel at a height where Paste is clipped (1100x580 on every platform: on macOS Chromium the 600 floor no longer clips Paste, measured as a 12px spill at 600 with Paste visible, Linux not re-measured after SPM-112) (SPM-95, owner rule 2026-12-02: a shrunk window may not clip a panel's contents): the body spills into scroll mode; the last control (Paste) sits below the visible bottom (strictly: macOS 522 against 503 at 580), scrolls into view, and its click runs the real handler (the headless no-image-on-clipboard message); the top row keeps its one line and its spacer keeps slack; at the real 1100x600 floor (every platform) each of Select/Text/Paint/Effects, scrolled to its end, shows its lowest control fully inside the body.
45. [#45] Right panel: at the 1100x600 floor nothing spills (the Layers/Actions boxes give way, the scroll mode stays off); shrunk to 1100x360, the Layers action grid's bottom row and the Emoji box are clipped and scroll into view; the bottom-most control (the Emoji box) takes its click (the Layers cells are disabled in the harness, so reachability is what is checked).

Item 5's page half is automated as `[#5 bonus]` in `owner-only.e2e.ts` (the Editor marks a bare Alt
keydown/keyup as handled while a session is open, and leaves it alone in a text field); the item itself
stays under **Owner-only on the real platform**, because no headless run can press a real Alt key or open
the Windows system menu.

### Pack list (`PL-…`, against the fake Library)

- [PL-01] Search filters by Title or Short Name, counts the matches ("N of M packs"), and hides the grip of the matching row while it filters; a blank query shows everything again; no match names the query.
- [PL-02] The search text and its filter survive leaving the Pack Manager and coming back.
- [PL-03] New pack… derives the Short Name from the Title, opens the new Draft pack, and puts it at the top of the list; a create the Library cannot save shows the core's reason in the dialog and creates nothing.
- [PL-04] New pack… refuses a taken Short Name with the core's message; an edited Short Name is not derived again while it holds a value — clearing it re-derives it from the Title; a derived duplicate is made unique; a folder holding someone else's files counts as taken (refused when typed, skipped when derived, its files untouched).
- [PL-05] Delete asks first: Cancel is the safe default (focused), Esc keeps the pack, nothing is deleted.
- [PL-06] Delete removes the row and its files, or reports the blocked folder path and keeps its files (the OLD folder for a pending rename). An already-absent folder deletes cleanly without a warning. The test-only remove-dir fault seam reports a blocked parent even when the pack folder is already gone.
- [PL-06b] Deleting a Live pack: the dialog "Delete this Live pack locally?" says the folder and files go from this computer only and the pack stays on Telegram, plus the warning line; "Delete locally" / "Cancel" with Cancel focused; Esc keeps the pack and its files; confirming deletes the local folder and files.
- [PL-07] A row's badge is the most severe issue plus "+N" for the others (Missing over emoji, a Missing thumbnail over emoji); hovering it opens the styled tooltip with each issue on a line of its own.
- [PL-08] The status badge: a clean Draft reads "Ready to upload", a clean Live pack reads nothing.
- [PL-09] A grip drag reorders the list (`reorder_pack`); Esc mid-drag cancels a drop that would have changed the order.
- [PL-09b] A drop the Library cannot store shows the core's "cannot reorder packs: …" in the list's message line, the list and the Library keep the old order, and the next drop works and clears the line.
- [PL-10] A row click opens its pack; the tab names it and the back button returns to the list.
- [PL-11] A pack whose full open check fails says so in its row, and opening it reports the reason.

### Pack view (`PV-…`)

- [PV-01] Title: Enter commits it; an empty or over-long Title is refused with the reason and the field reverts; `aria-invalid` follows the keystroke; a Title the Library cannot save shows the core's reason and the field reverts.
- [PV-02] Short Name: editable in Draft (the pack folder and its files move on disk), refused with the core's slug rules or when a folder of that name holds other files; a blocked folder rename keeps the new name, says so, and Refresh finishes the move.
- [PV-03] Go Live asks first ("Go Live" / "Keep Draft", Keep Draft focused; Esc keeps the Draft) and locks the Short Name; a Go Live the Library cannot save shows the core's reason and the pack stays a Draft.
- [PV-04] Revert to Draft asks first ("Make Draft" / "Keep Live", Keep Live focused); a failed write reports the reason, keeps Live and leaves the Short Name locked. A successful retry unlocks it.
- [PV-05] A Missing sticker: a write (deleting another sticker) reloads the view without re-scanning, so the vanished file is not flagged yet; Refresh finds it; then the tile flag, the count's warn state and its reason, the panel banner, disabled Edit and Send with the reason as the tooltip.
- [PV-06] Add images… appends the valid file (the new file on disk matches the picked file's fingerprint), flags it as having no emoji, and lists both rejected files with their distinct reasons under "Not added".
- [PV-06b] Add images… offers the Editor's formats ("Images": jpg, jpeg, jfif, png, webp) in the native picker; a picked JPEG adds nothing and is listed under "Not added" as `photo.jpg has an unsupported extension "jpg"; expected .png or .webp.` with Open in editor (SPM-113).
- [PV-07] Reorder mode: the toggle and its label, a drag that moves a sticker (`reorder_sticker`), the files on disk renamed to match with their bytes intact and nothing else left, Esc exits, selection is off in the mode.
- [PV-08] Selection: click, Ctrl+click, Shift+click and Esc pick the detail or the aggregate panel.
- [PV-09] The Emoji String box: the live count, both warnings (empty and >20), warn-only rather than blocking, and what is stored.
- [PV-10] Send to pack… duplicates to another pack: the picker's gate, the source pack excluded, and the visible copy count. Fake contract checks: two stickers picked last-first append in source order with their Emoji Strings, the target gets the next file names with the copied bytes, and source files stay untouched.
- [PV-11] Send to pack… with "Delete originals after sending" (Move): the target gains the row and the file at its end, the source loses them and is renumbered on disk.
- [PV-12] Send to pack… of three stickers where two copies fail reports both `cannot copy …` reasons with Rust-shaped staging names, and changes nothing: both packs' files and the target's rows as before, no staged copy left.
- [PV-12b] Send to pack… (Move) whose delete phase cannot finish: the notice reports the move and the core's "Not finished" reason, the reload's error shows beside it, the copy is at the target's end, and showing the Pack list (its recovery) finishes the deletion (files renumbered).
- [PV-12c] Send to pack… whose append cannot be saved reports the core's reason ("…; nothing was changed") in the dialog, and the target is unchanged.
- [PV-12d] Move whose source deletion cannot commit reports that originals were kept, with the original rows and files in place and the copy at the target's end.
- [PV-12e] Move whose target append commits but cannot place a copy reports saved copies and kept originals. The target holds the staged bytes until the Pack list recovers it; opening the target then shows the new sticker and the final filename.
- [PV-13] Deleting one sticker and several: the confirmation (Cancel the safe default for both, Esc deletes nothing), the renumbering of the rows and of the files on disk, and the notice; the confirmations show previews and positions, never a sticker's Emoji String (SPM-112, owner 2026-12-04; the stickers have one, read from the panel's field).
- [PV-14] Over 120 stickers: the count warns with the reason and the pack is not ready to go live.
- [PV-15] The thumbnail slot: empty, present, deleted (with its confirmation) and Missing.
- [PV-16] The panel's copy button copies the Emoji String, flashes green ("Copied") and restores.
- [PV-17] Edit asks "Edit sticker #N?" with Edit / Replace… / Cancel (Cancel focused; Esc and Cancel change nothing and stay in the Pack Manager); Replace… puts a valid picked file in the slot (its bytes on disk, the position and Emoji String kept, the other files untouched); Edit opens the sticker in the Editor, whose save offers "Replace #N in <pack>".
- [PV-18] Replace… with a file that is not a valid sticker is hard-blocked: "Not a valid sticker" names the file and the core's reason, Open in editor / Cancel with Cancel focused; Cancel replaces nothing; Open in editor opens the picked file in the Editor with the slot as its origin (the save offers "Replace #N in <pack>").
- [PV-18b] Replace… offers the same "Images" filter; a picked JPEG is hard-blocked: "Not a valid sticker" names `photo.jpg` and `has an unsupported extension "jpg"; expected .png or .webp.`, offers Open in editor / Cancel, and Cancel leaves the pack on disk unchanged with no `replace_sticker` call (SPM-113).
- [PV-19] The thumbnail slot's Create…/Replace… asks "Create a thumbnail?" / "Replace the thumbnail?" with From a new image… / From a copy of a sticker… / Cancel (Cancel focused, Esc changes nothing); in a pack with no stickers the copy choice is disabled with "This pack has no stickers yet"; "Copy which sticker?" offers the pack's stickers, and picking one opens that sticker's file in the Editor's Thumbnail mode (100×100, Save thumbnail).

### Upload list (`UL-…`)

- [UL-01] Upload… opens the list in pack order, each row with its own sticker's Emoji String; Close and Esc close it, and each time the focus returns to the button that opened it.
- [UL-02] The lines above the list: the Draft note on a Draft pack, the over-120 warning, both at once, and no Draft note on a Live pack.
- [UL-03] A sticker's row: #N, its preview, the icon-only Open in explorer (named "Open #N in explorer", the contract tooltip, and it reveals that row's sticker, by id), the copy button (named for its row) and the Emoji String box holding that row's string.
- [UL-04] A Missing sticker's row: the Missing art, Open in explorer disabled with the Missing reason, no row flag, and copy (that row's string) and the emoji box (saving to that row's sticker only) still working.
- [UL-05] The thumbnail entry: last, unnumbered, no copy button, the "Thumbnail — no emoji" note; Missing shows the thumbnail's own reason; no thumbnail means no entry.
- [UL-06] The focus starts on the first enabled Open in explorer (the second row's when the first is Missing; Close when none is enabled); opening the list ends Reorder first.
- [UL-07] Ready to go live: the green Upload… button and its "Ready to go live" tooltip, recomputed as the Emoji Strings are edited inside the list: 21 emoji straight from ready takes it away, one emoji brings it back, an empty string takes it away again.
- [UL-08] Ready is recomputed on Refresh (a file that vanished takes the green away), on delete (deleting that Missing sticker brings it back), on an added sticker (no emoji yet), on Go Live (never green) and on Revert to Draft.
- [UL-12] The ready Upload… button in light and dark, measured as painted: a green fill, its text at least 4.5:1 on that fill, its border at least 3:1 on the header, and hovering opens the styled tooltip with the "Ready to go live" reason.
- [UL-13] Dragging a preview out of the list: past the 4 px threshold one OS drag starts with that row's sticker (or the pack's thumbnail for the thumbnail entry); a shorter move starts none; a Missing row is no drag handle; a file that vanished since the check is refused by the core and its reason shows in the list's message line.
- [UL-09] Not ready: no stickers disables the button with its reason; a Missing sticker or a Missing thumbnail takes the tone away while the list still opens (the thumbnail entry marked Missing).
- [UL-10] The row's copy button copies that row's emoji and flashes (green, the check icon in place of the copy icon, the live region's "Copied", other rows unchanged, then back to the copy icon).
- [UL-11] The row's Emoji String box saves through the same command: non-emoji stripped, an empty string stored (warn only), Enter commits, and the pack view's tiles, panel and count follow.

### Settings (`ST-…`)

- [ST-01] Appearance: Light and Dark flip `data-theme`; a Dark choice survives a reload on a light OS; Follow system tracks the OS setting live and removes the override.
- [ST-02] Emoji font: all four styles change the drawing stack; Custom asks for a file through the picker, reads it, names it in the "Using:" row, offers "Choose another file…", and switching away and back reuses the remembered file with no picker.
- [ST-02b] Emoji font: Choose another file… repicks the Custom font (named, stored and drawn); a cancelled repick keeps it silently; a file the engine refuses shows the exact message with the browser's reason and the current font stays stored and drawn.
- [ST-02c] Emoji font: a choice whose config write fails shows the core's "cannot write config <path>: <error>" and nothing changes (select, drawing stack, stored style); the same choice works once the write can succeed.
- [ST-03] Emoji font: a wrong suffix is refused with the core's message and nothing sticks; a file the web engine refuses is reported as `<file name> looks like a font, but the app's embedded web engine refused to load it. (<the engine's raw error>)` (file name only, no directory, no further sentence, the bracket holding exactly the error this browser's engine gives for the same bytes) and the earlier style keeps rendering.
- [ST-04] Library path: re-pointing at a picked library.db switches the Library (the file's folder is what is passed), says "Status: Ready", and lands back on Settings.
- [ST-04b] Re-pointing at an intact Library when the config cannot be written reports the config error and keeps the previous Library.
- [ST-05] Library path: a picked file that is not library.db is refused with Settings' own wording; Cancel keeps the Library and says nothing.
- [ST-06] Library path: a folder without an intact Library is refused with the core's message and the old path stays.
- [ST-07] Library path: Create fresh Library… confirms the folder first (Cancel holds the focus; Esc creates nothing and keeps the Library), then creates it, lands back on Settings and shows the new path.
- [ST-07b] Creating a fresh Library when the config cannot be written leaves the new database on disk, reports the config error and keeps the previous Library selected.
- [ST-08] Credits: Open licence texts asks the core to open them and says nothing on success, and shows the core's message on failure.
- [ST-11] Library path: Create fresh Library… on a folder that already holds files is refused with the core's "is not empty" message and the old path stays.
- [ST-09] An unusable Library boots on Settings with the shell's banner and the card's "Not usable: …" status.
- [ST-10] First run: the default Library path is suggested, another folder can be chosen, and creating it lands on the Editor.
- [ST-10b] First run: when the Documents folder cannot be resolved the screen says "No default available — choose a folder." with the core's reason and Create disabled; a cancelled pick changes nothing; a non-empty folder is refused with the core's message, the screen stays and Create works again; another folder then creates the Library.
- [ST-10c] First run: a folder picked while the default path is still resolving is kept when the default arrives, and is the one created.

### Regression tests outside the checklist (`SPM-…`)

`title-wrap.e2e.ts` (SPM-94, the Pack view Title field; SPEC §5 carries the numbers):

- [SPM-94] A 64-character Title shows whole at the 1100x600 floor: the field wraps and the header row keeps Short Name and the status buttons.
- [SPM-94] A Title that fits keeps the header on one line at the 1100x600 floor (the field is one 38px row and the other header controls sit on its line).

`picker.e2e.ts` (SPM-98, the shared Picker's arrow-key navigation and highlight; SPM-102, its rows' flushness):

- [SPM-98] The save dialog's pack picker: ArrowDown/ArrowUp/Home/End and PageDown/PageUp move the single highlight.
- [SPM-98] The pack picker keeps one highlight: hovering then ArrowDown moves that same highlight.
- [SPM-98] Enter picks the highlighted pack: the field shows its Title, the list closes, Save enables.
- [SPM-98] One line per pack in the four old columns, a long Title ellipsizes, the list is the field's width; the cells are each pack's own Title, Short Name, sticker count and Draft/Live badge.
- [SPM-98] The font picker (the same Picker): arrow keys move its one highlight, its entries are one line.
- [SPM-112] The picker's rows: Draft and Live badge text is centred in the pill, badges and right-aligned counts line up for both statuses.
- [SPM-112] The Pack list's Draft and Live badge text is centred in its pill, both pills one width.
- [SPM-102] The pack picker's rows are flush with the dropdown's sides (SPEC §2): row edges equal the list's inner edges, which equal the popup's inner frame; every row's computed border-radius is 0; the popup clips to its own rounded corners; the highlighted row carries exactly one inset bar, 3 px of the theme's accent ink on its left edge, and a row that is not highlighted carries none.
- [SPM-102] The font picker (the same Picker) has the same flush, square rows.

`panel-jump.e2e.ts` (SPM-102, the side panels' tab switching; SPEC §6 Layout; runs in a Chromium that draws classic scrollbars, as WebView2 does):

- [SPM-102] Left tools panel, at 1350x1000 and at the 1100x600 floor: switching Select / Paint / Effects / Text (forward, then back) leaves the panel, tab strip and body boxes, every leaf's x and width, the body's content width and the first content element unchanged; each click shows its own section (populated) and selects its own tab, and nothing else.
- [SPM-102] Right panel, at both window sizes: the same for Layers / Actions / Emoji, including the click's own section and tab.
- [SPM-102] Right panel in a Thumbnail session at a 400px-high window: the hidden Emoji tab's taller section does not turn the scroll mode on (a sticker session at the same size does).
- [SPM-102] Both panels, in both themes: the body's four computed corner radii are equal and above 0 (the top-left corner was square), and the screenshot pixel 1 px inside the body's top-left corner is the page background seen beside the panel, not the body's fill.

`window.e2e.ts` and `tests/window-config.test.ts` (SPM-108, the window sizes and layout jumps outside the Editor; SPEC §6 Window):

- [SPM-108] tauri.conf.json's one window opens at 1350×1000 with a 1100×600 minimum (unit test).
- [SPM-108] At both sizes, read from tauri.conf.json, the Editor (an image open), the Pack list, a pack's view and Settings have no page-level overflow and no shown button leaves the window sideways. At 1100×600 the New pack dialog and its controls fit without clipping or overflow after the entrance animation.
- [SPM-108] At 1350×1000, hovering the Pack list rows and row controls and pack-view header and panel buttons moves none of the measured elements. The Pack list reserves one line each for an error and a notice with no paragraph margins; a reorder error and a successful delete notice leave the list origin fixed. A Refresh notice moves no grid or panel; a Settings Library message moves no card.
- [SPM-108] Android and Windows reserve no space for a font problem. A persisted Custom font that fails to load shows its reason without moving the Settings content below it.

`disabled-hover.e2e.ts` (SPM-102, disabled controls keep hover hit-testing so their title shows; SPEC §2):

- [SPM-102] Editor: disabled Undo, Redo and Crop receive the pointer at their centre and carry their expected blocker titles.
- [SPM-102] Editor, busy: disabled Save and the Long/Short side select receive the pointer at their centre and carry their expected descriptive titles.
- [SPM-102] Pack Manager: disabled Upload… and From a copy of a sticker… (empty pack), and a Missing sticker's Open in explorer, receive the pointer at their centre and carry their expected blocker titles.
- [SPM-108] Disabled Live Short Name, Missing Edit, Send, and the inline New pack… and Create and select controls receive the pointer at their centre and show their reasons.
- [SPM-108] First-run Create Library receives the pointer at its centre and carries the missing-folder or creation-in-progress reason in its title and tooltip markup.
- [SPM-108] Pack list Open, Delete, badge and grip, pack-view Refresh, and the Missing sticker in the thumbnail picker: moving away or clicking the hit-tested popup dismisses it. Each popup click makes no IPC call and leaves the measured UI state unchanged. For the Missing sticker, clicking the trigger also dismisses its tooltip without making an IPC call or changing the measured UI state.

`pack-view.e2e.ts` (SPM-103/SPM-104, the shared emoji-count fixture through the real page):

- [SPM-103] The pack view's live "N / 20" counter agrees with every case in `src/shared/emoji-count-cases.json` — the same fixture the Rust core (`library/stickers.rs`) and the model layer (`tests/emoji-count.test.ts`) run — so the browser's grapheme segmentation (U+FEFF, U+0085, ZWJ families, flags, skin tones included) cannot drift from either.

`toolbar.e2e.ts` (SPM-93, the effect sliders; SPM-112, number fields):

- [SPM-93] The Glow settings' sliders (Radius, Softness, Opacity) show their thumb and fill as soon as the panel opens, and again after a tab switch: both visible, the track's inset half the thumb width, the fill ending under the thumb's centre (within 1px) and wider than 0 when the value is above the minimum; at min and max the thumb stays inside the slider's box and clear of the value field.
- [SPM-112] A number field's unit (Tolerance %, Brush px) stays on the input's line, right of the input.
- [SPM-114] Scroll on the canvas, Zoom: the choice made in Settings reaches the config; a plain wheel and a trackpad scroll both zoom.
- [SPM-114] Pan (choice reaches the config): every scroll pans the view by its deltas (a hand move: a resize does not re-fit it, Reset view does), the zoom readout stays, and a wheel notch pans too.
- [SPM-114] Pan (choice reaches the config): Ctrl+wheel and Cmd+wheel zoom, the zoom readout follows (`round(scale*100)%`); a Chromium pinch (ctrl+wheel with small deltas) zooms smoothly, under one wheel step per event, and holds the pointer's document point.
- [SPM-114] Adaptive (choice reaches the config): a whole 120-pixel notch zooms, small fractional two-axis deltas pan, a pinch zooms.
- [SPM-114] Settings offers Adaptive, Pan and Zoom under "Scroll on the canvas", starts on the config's value, and the help text says Adaptive can be unreliable. Reaching the config is asserted by the other four tests (backend.scrollMode); surviving a restart is the Rust config tests' (the fake backend resets on reload).

`quit-guard.e2e.ts` (SPM-115, the close/quit guard; SPEC §6; the page's half only — a page cannot close its own window or quit the app, so which native events reach the guard, and the close and quit themselves, are the owner's Mac check's):

- [SPM-115] A held close request with unsaved changes shows the app's existing Unsaved changes question (title, body and the Discard / Keep editing pair, word for word), with no note under the buttons (the note names ⌘Q, and this request is a close); Keep editing keeps the app open (the page answers Rust `proceed` false) and leaves the session open and unsaved, and a second request while the question is up asks nothing more; the page tells Rust it has just loaded (`quit_guard_page_loaded`, once at boot, which is what drops a request the page it replaced was asked — slot, mark and 2-second clock — so a reloaded page is asked afresh rather than handed the lost question) and that the question is on screen (`quit_guard_shown`) once it is up and before the answer (what lets a second press count as its Discard), and a repeat request reports no second question; Discard lets the close through, once (the answer is `proceed` true), with no second question after it.
- [SPM-115] A held quit request asks the same question and reports it on screen; Esc, the safe choice, keeps the app open, and Discard lets the quit through.
- [SPM-115] With nothing to ask about a held close or quit is let through at once, with no question — after an untouched open of a plain file (no origin sticker), and with no session at all.
- [SPM-115] A held quit raised while the Editor's own Unsaved changes question is up (from its Close) joins it: exactly one question is on screen, not two, and the page reports that already-open question on screen at once. Keep editing keeps the app open (the page answers Rust `proceed` false) with the session still open and unsaved; Discard discards and lets the quit through (`proceed` true), with no second question after it.
- [SPM-115] The quit question says a second ⌘Q quits, in the note under the buttons reading exactly `Press ⌘Q a second time to quit`: the Editor's Close question does not have it, and a held quit joining that open question makes it appear on that same one question, in place. Keep editing drops the quit and the note with the question. A quit's own question shows the note too, and the note's contrast against the dialog clears 3:1 in both Light and Dark.
- [SPM-115] A clean session whose origin sticker was deleted: the page reports itself guarded, and a held quit asks the Editor's own gone-origin question word for word (title "Sticker no longer exists", the body, Close anyway / Keep editing), with the ⌘Q note under the buttons because the request is a quit; the page reports that question on screen. Keep editing keeps the app open (the page answers Rust `proceed` false) and leaves the session open; a held close asks the same question with no note, and its Keep editing answers false too; Close anyway lets the quit through (`proceed` true), once, with no second question after it.
- [SPM-115] A clean session whose origin sticker is still in the Library is let through at once, with no question: the page asks the same origin lookup the Editor's Close asks, and with the sticker there answers Rust `proceed` true and leaves the session open.
- [SPM-115] The held flag reaches Rust: reported once at boot, true after an edit, still true after a save (the session then edits the sticker it wrote, which the Library must be asked about), false once Close ends the session.
- [SPM-115] A dialog blocks the Editor's editing shortcuts and its paste: with the Unsaved changes question up, Cmd+Z leaves the session unsaved and the layer where it was, the undo trail unchanged (Undo still enabled, Redo still not) and the tool key (`r`) on Move, while Ctrl+V carrying a PNG adds no layer either; the question is still up and nothing was answered for it. Ctrl+S is the one exception and still saves: the Save sticker dialog opens above the question, in that order, and dismissing it leaves the question up. Esc is the dialog's own: it closes the question as Keep editing (the page answers Rust `proceed` false) and a cut region and its tool behind it are untouched — the Editor's own Esc, which would clear the region, never runs. Keep editing closes it, and the same Cmd+Z then undoes the move (the session clean again) and `r` selects Rectangle.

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

- [S-01] Editor empty (`light/editor-empty.png`, `dark/editor-empty.png`): the empty state's copy and its Open image button; the workspace and its tab rows are hidden, and `sheet-review.e2e.ts` measures the copy's and the button's text contrast in both themes.
- [S-02] Editor with an open image session: the stage, the layers list, the status strip, and that nothing overlaps or clips at 1280 — and the stage's painted pixels match a recorded reference in each theme, within a rounding tolerance (a pinched or shifted stage that stays in bounds fails).
- [S-03] The Editor at 1100×860 — its width floor; the 600 px-high floor and its scroll mode are item 44's (`light/editor-empty-1100.png`, `editor-session-1100.png`, both themes): the top row's ten buttons stay on one line, the toolbar does not overflow, the right panel keeps its columns without clipping, and the left panel stays in bounds, off the stage and out of the shrunk-window scroll mode at this height (its font popup may overlay the canvas by design); with no session the workspace stays hidden and the empty state fits.
- [S-04] Pack list with mixed states, in both themes: the seed's exact badge matrix — "121 / 120" on Big, "Thumbnail Missing" on Dogs, "1 Missing +1" on Messy (one sticker Missing, two emoji strings outside 1–20), "Ready to upload" on Cats, nothing on the clean Live Birds — the aligned columns (grip, thumbnail, title, status), the row thumbnails, and every badge's text contrast on its tone fill, measured.
- [S-05] Pack view (`pack-view.png`): the shot is taken before any selection or notice-producing action, so it shows the unselected view — the tiles' flags, the Missing art's dashed warning boundary, the warn count. `sheet-review.e2e.ts` then selects the Missing sticker and measures the banner's text contrast, its disabled Edit and Send with their reasons, and stages Refresh's notice ("Checked the pack folder: 1 Missing.") to measure its contrast too.
- [S-06] Pack view in Reorder mode, in both themes: the shot shows the mode's rest state — the tiles' grab cursors, the success-tint fill (the Missing tile keeps its dashed boundary), the instructions that replace the details, and the "Done reordering" button; no drag is in progress in it. `sheet-review.e2e.ts` drives a real drag: the floating ghost's centre follows the pointer (checked at two positions), the source tile is marked, and a release outside the grid drops nothing.
- [S-07] The Upload list dialog over the 121-sticker Draft, in both themes: the Draft note and the warning line, the fixed columns (#N, preview, Open in explorer, copy, the emoji box) and the copy button fully visible on EVERY row (each row scrolled into view inside the list and measured against every edge that could cut it — its cell, the list, the dialog, the window), ten emoji fitting their box, the thumbnail row's "Thumbnail — no emoji" note, all of it measured again against the dialog as it is at the 1100 px floor (not the 1280 box), the two note lines included — shown there, not merely present.
- [S-08] Settings: the four cards, the Library path in mono, the "Using:" row (the sheet stages a custom emoji font so it shows, plus its error line from a refused re-pick), the Credits text and the message lines; the review test measures the "Using:" row's and the error line's contrast and that nothing spills horizontally.
- [S-09] The first-run screen: the welcome copy, the default path, the two buttons and the muted note; `sheet-review.e2e.ts` asserts the heading, the path and the button labels word for word, and that the welcome copy and the muted note carry their wording; it measures the welcome copy's, the path's and the muted note's contrast in both themes and that each of the two buttons sits inside the window (each button's own box is measured against it).
- [S-10] EVERY in-app dialog the sheet photographs, in both themes, through one parametrised loop over a dialog-opening table: Image too large, the Editor's Save sticker and Save thumbnail dialogs, Too large as PNG, Too large even as WEBP, Download the background removal model?, Dropped image, Unsaved changes, Sticker no longer exists, Edit sticker #N?, Delete sticker #N?, Delete N stickers?, Send to pack, Not a valid sticker, Not added, Replace the thumbnail? / Create a thumbnail? (the thumbnail source question), Copy which sticker?, Delete thumbnail?, Go Live?, Revert to Draft?, New pack, Delete this pack?, Create fresh Library — title, button order, the focused safe choice, in-bounds, the SPEC body copy where it words one, and title and body contrast in both themes.
- [S-11] The ready-to-go-live **Upload…** button (`light/pack-view-ready.png`, `dark/pack-view-ready.png`): its green fill, its boundary and label contrast against the painted header behind it (the ancestor walk, not a guessed container), and that the colour is never the only signal — the tooltip says it in words, and its own text contrast is measured, in both themes. UL-12 asserts the same measured contrast and the hovered tooltip in the pack view; the sheet's PNGs show the look only and never open the tooltip.
- [S-12] The overall theme pairing: every screen above exists in light and dark, the dark surfaces do not crush the borders, and the accent tones stay distinguishable. The manifest half is automated: the sheet's run fails on any shot missing from its declared schedule, so the pairing count cannot silently drift. The palette harmony stays with the owner's eye.
- [S-13] Item 42's "feels exactly as before": the Editor's session screen is the closest the sheet gets to it; the real judgement is on Windows (`O-07`).

---

## Owner-only on the real platform

These lines own the halves a Windows/WebView2/Rust fact holds. They are not "unautomatable": what a
headless run can answer is automated and each line names its test — the page halves live in
`owner-only.e2e.ts`, the core halves in the Rust unit tests above. What remains manual says why, in a
few words: a native dialog, Explorer, Telegram, taste, title-bar pixels, or the real WebView2 engine.

- [O-01] (item 5) Alt press/release doesn't flip zoom or open the system menu; AltGr still types its characters. (The in-page halves are `[#5 bonus]` — Alt keydown/keyup marked handled — and `[O-01]` — a wheel notch with Alt held still zooms the stage around the pointer, the anchor staying put. Manual because: the Windows system menu and real AltGr need desktop input.)
- [O-02] (item 6) Ctrl+V with an image file copied in Explorer puts that image on the canvas as a new layer; with only text on the clipboard, Ctrl+V is refused and the message line says why. (The synthetic halves are `[#6]`: a paste event carrying an image file becomes a layer, and an imageless paste is refused with "The clipboard holds no image to paste."; Ctrl+X is not part of this item: Cut never writes the system clipboard, it lifts the selected pixels into a new "Cutout" layer, SPEC §6, and item 6 covers it in the app. Manual because: Explorer's file copy reaches the page only through the real WebView2 clipboard.)
- [O-03] (item 8) Drag an image file from Windows Explorer onto the window: the work-area outline shows on drag enter/over and goes on leave and drop; the empty Editor opens it once; an open session asks what to do (Add as layer / Open instead / Cancel); a drag while a dialog is open shows no outline and does nothing. (The simulated halves are `[#8a]`–`[#8d]` in `drop.e2e.ts`. Manual because: the real Explorer drag is native.)
- [O-04] (items 27 / 30) The colour swatch opens the Windows colour dialog; a picked colour reaches the text and the next text. (Manual because: the native colour dialog needs Windows UI.)
- [O-05] (items 37 / 38 / 41) Save writes a real file. Automated in the real-app suite (`tests/real-app/tests/o05_save.rs`): a real Editor save through the real encoder, PNG then WEBP — the second one through "Save as a new sticker", chosen and asserted after the dialog opened on Replace because the first save made the session edit that sticker — each saved file decoded and compared pixel for pixel against the source image's centred 512×512 placement, the 512 KB and 512 px sticker rules, the order-encoded names, and the sticker showing in the Pack Manager afterwards. Still manual, not covered by that test: the 128 KB and 100 px thumbnail rules (the suite saves no thumbnail), the "too large" give-up flow on a real encoder, and the next dialog's remembered format. (The webview's wiring — the file on disk decodes to the saved PNG and the note's KB matches it — is also `[O-05]` in `owner-only.e2e.ts`.)
- [O-06] (items 39 / 40) The saved note's "Show in Pack Manager" link lands on the real sticker; re-point at a real moved/restored Library, on screen and from an off-screen Editor session, and the links report the sticker gone with the Emoji box disabled and Replace refused at once. (The fake-Library colliding-id case — the note reports the sticker gone rather than landing on the new Library's reused id, and the off-screen Edit session comes back refused at once — is `[O-06]`; the real moved-then-restored Library through the real `repoint_library` path — two temp databases with colliding ids — is Rust-tested in `commands.rs`. Manual because: the one re-point on a real Windows disk is the owner's.)
- [O-07] (item 42) The text-heavy session "feels exactly as before": open an image, add text, pick a font, eyedrop a colour, move the text layer, undo through each step, save, and compare by hand with the last release. (The page half is scripted and asserted in `[#42]`. Manual because: feel is taste; timing is only a proxy.)
- [O-08] The native file dialogs — the Editor's Open image, a pack's Add images… and Replace…, the thumbnail's From a new image…, the emoji font picker, the library.db re-point picker, Create fresh Library's folder picker and the first-run Choose folder… — check they open, filter, and start where they should. (What the app asks the dialog plugin for — every one of those eight pickers' filters, multiplicity, folder mode and start path: the re-point picker starting at the current Library and the first-run folder picker at the suggested default, the other six passing no start path by design, so the OS starts them wherever it pleases, and the re-point picker never being a folder picker — from the recorded call log, is `[O-08]`. Manual because: the native filtering and start folder are the OS's.)
- [O-09] The real system clipboard behind the copy buttons (the pack view's panel and every Upload list row): copy an Emoji String, paste it into Notepad — the exact string arrives, and the button flashes green. A clipboard the OS refuses fails red. (A stubbed refusal turning the button red, saying so and resetting is `[O-09]`. Manual because: the Notepad paste is native interop.)
- [O-10] Drag out: press a preview in the Upload list (sticker and thumbnail) and drag it into Telegram Desktop's @Stickers chat — a real file drag with the app's own cursor image (Windows OLE; other platforms do not drag). (The drag threshold and the dragged ids — sticker and thumbnail — are `[O-10]`. Manual because: the cursor image and the Telegram drop are native.)
- [O-11] "Open in explorer" on each row: Explorer opens with that file selected; a Missing file leaves the button disabled with its reason. (The reveal commands' ids — each row's own sticker, the thumbnail its own — and the Missing row's disabled button are `[O-11]`. Manual because: the real Explorer selection is native.)
- [O-12] The real emoji font engine (WebView2/Blink): a custom .woff2 (it renders in the DOM, but the canvas falls back to the bundled Noto — woff2 decoding is a parked future seam, SPEC §6), a font over 128 MiB (the message must name the limit before the engine's opaque refusal), and a font Windows renders but Blink refuses (the app must fall back to Android with the message in Settings). (The refusal messages and the kept style — a bad or over-cap pick keeps the live style — are `[O-12]`, and so is the boot fallback: a stored custom font whose bytes the engine refuses makes app start fall back to the Android stack with the message in Settings. Manual because: what the real WebView2 accepts needs Windows fixtures.)
- [O-13] The window chrome: switching the Appearance choice calls the real `set_theme` — automated in the real-app suite (`tests/real-app/tests/o13_theme.rs`): the window theme Tauri reports follows Dark and Light and hands back to the OS on Follow system (polled under a deadline after each choice), with the page's own `data-theme` polled the same way alongside. Still manual: judging the title bar's actual painted pixels — no test in this setup can view the window chrome; the owner's eyes stay the judge. (The recorded `set_theme` calls — light, dark and null back — are also `[O-13]` in `owner-only.e2e.ts`.)
- [O-14] In the real first-run screen: the suggested `Documents\Stickerpack Library` shows before any choice, a folder that already holds files is refused (the alert, the first-run screen staying, nothing written), and the Library (folder + `library.db`, nothing else) is created on a `subst` drive letter with no spaces on another drive — automated in the real-app suite (`tests/real-app/tests/o14_first_run.rs`), which also checks `get_app_state` reports `ready` with exactly the picked path and the shell works on the new Library. Still manual: the default path on the owner's real machine (a CI runner's Documents is not OneDrive-redirected) and the native folder picker itself (the test seam answers it). The Rust path and create commands are covered in `commands.rs` above.
- [O-15] The real Rust Library: a sticker file renamed or deleted outside the app is Missing after Refresh; Replace fills the slot and keeps position and emoji; Send to pack's two-phase transaction leaves nothing half-copied when a copy fails; a Live pack's Short Name is locked; the 120-sticker cap and the Emoji String's 1–20 count agree with the real core on ZWJ families, flags and skin tones. (Every rule is Rust-tested — see the unit-test section — and every rule's UI wiring is driven from the real page: Missing-after-Refresh is `PV-05`, Replace-through-the-button is `[O-15]`, the failed Send is `PV-12`, the Live lock is `PV-03`/`PV-04`, the cap is `PV-14`, and the count agreement is `[SPM-103]`. Manual because: a real Library on a real disk is the owner's.)
- [O-16] In the real app: restart and recovery — automated in the real-app suite (`tests/real-app/tests/o16_recovery.rs`): the app killed mid-sticker-delete relaunches with the plan still pending on disk (recovery does not run at startup: the shell is up on the Editor and no file has moved), and the disk already reads the committed order once the Pack Manager list shows the pack's row — before any pack is opened, because the list's load runs every pack's open check (`list_pack_facts` → `files::recover`); opening the pack then shows the two survivors; one held sticker FILE (locked by the test with share mode 0, not a locked folder) refuses the roll-forward's rename, the pack open reports "Cannot open the pack", and the next open after the handle drops completes the plan; and after the pack's folder is renamed on disk between launches, the app recreates the expected folder empty, every sticker reads Missing, and the moved folder's files are byte-for-byte intact. Still manual: a kill by real external means (the seam's process exit produces the identical on-disk state per ADR-0004). The core's pack-open behavior after an outside rename is covered in `library/packs.rs` above.
- [O-17] The native `<select>` popup in both themes (SPM-97): open Appearance and Emoji font in Settings, in Light and in Dark, and check by eye the highlighted option inside the popup (its text against its highlight). (The page's `color-scheme` following the app's theme — dark, light, and the OS while on Follow system — is `[O-17]`. Manual because: the popup pixels need a headed real WebView2; headless Chromium draws no popup.)
- [O-18] The Mac trackpad (SPM-114): two-finger scroll pans the Editor canvas in both axes under Pan and under Adaptive; pinch and spread zoom around the fingers' centre in every mode with the page itself not magnifying (WebKit's gesturestart/gesturechange path, not runnable in Chromium; its scale maths is `tests/editor-scroll.test.ts`). Manual because: needs a real trackpad in WKWebView.
