# Owner Windows checklist, S08-S12 (deduplicated, 45 items)

Source: PR #60 (S08-S10, 22 items), #61 (S11), #62 (S12: S08 + S11 lists verbatim, text-heavy session, hot-swap).
Classification for automation: FULL = automate fully; PART = automate the in-page part only; NO = owner only.

## Canvas, shortcuts, drag and drop
1. [FULL] All tool gestures usable and undoable: Move, Rectangle, Lasso, Wand (incl. Shift-drag and Alt-drag), Warp drag, Erase, Restore.
2. [FULL] Zoom/pan persists across an app-tab switch and back; a newly opened image still fits.
3. [FULL] After opening an image and after an app-tab round trip, the crop box shows and Fit / Cover / Long side / Resize show their real state (never "There is nothing to resize.").
4. [FULL] Mid-drag Warp / Wand / Erase, switch app tab away and back: session intact, undo trail intact, pan/zoom restored. (Owner 2026-12-02: a stroke held across an app-tab switch is dropped; accepted.)
5. [NO] Alt press/release doesn't flip zoom or open the system menu; AltGr still types.
6. [PART] Ctrl+S mid-stroke is refused with the reason (FULL); Ctrl+V / Ctrl+X paste/cut as before (synthetic paste event only; real clipboard = owner).
7. [FULL] Esc cascade in order: effect (the layer selection stays, SPM-92), then text, then selection.
8. [PART] Drag an image from Explorer onto the empty Editor and onto an open session: drop outline; refused while a dialog is open; after several app-tab switches it opens once, not several times. (Simulate Tauri's drag-drop event; real Explorer drag = owner.)
9. [FULL] Type in a text box while panning; switch app tab mid-typing: the text commits.

## Toolbar, tools panel, status strip
10. [FULL] Hover disabled controls (Undo/Redo on a fresh session, sizing tools, Crop, Cut, Remove background, Save while busy): each has its reason in the title, never empty.
11. [FULL] Fit / Cover / Long side / Resize at odd image sizes: each enabled exactly when its blocker passes.
12. [FULL] Type in the side-length field: Resize follows the typed value; the typed value is never rewritten.
13. [FULL] Effect sliders (Outline, Glow, Warp): commit by drag, wheel, typing; invalid value reverts on Enter/blur; Esc reverts and blurs. Brush and Tolerance fields commit on Enter/blur (native change), not per keystroke; a refused entry reverts to the current value (SPM-91).
14. [FULL] Apply / Cancel on a raster layer and on a text layer: Outline on text keeps it a text layer; Glow on text bakes it to raster.
15. [FULL] Switch tools (incl. T and the tool hotkeys): the left panel shows the right category.
16. [FULL] App-tab switch and back: same left-panel category, a half-typed side length still in its field, the Long/Short choice kept.
17. [FULL] Type in Tolerance, then wand-drag: the focused field isn't overwritten; with focus elsewhere it shows the dragged value.
18. [FULL] Zoom label follows zoom/pan; Reset view works and is disabled while busy.

## Right panel
19. [FULL] Select a layer far down the stack: the list scrolls to reveal it without moving rows already in view.
20. [FULL] Add, Delete, Move up/down, Merge enable/disable as before; disabled ones carry their reason; hint line unchanged.
21. [FULL] Actions: the current badge follows undo/redo (undo x3, redo).
22. [FULL] Long Actions list, app-tab away and back: the current row is in view.
23. [FULL] Emoji box: Enter commits and hands focus back; Shift+Enter adds a line; >20 characters warns without blocking; a blocked box shows its reason; Ctrl+Z, Delete and tool letters typed in the box act on the box only.
24. [FULL] Right panel left on Actions survives a trip to the Pack Manager and back.
25. [FULL] Thumbnail session: Emoji tab hidden and panel on Layers; a sticker session brings Emoji back.
26. [FULL] Thumbnail session on Actions, Close, open another Thumbnail: still on Actions.

## Text tab, no edit open
27. [FULL] No text selected: set font size, colour, outline: a new text starts with them (no outline by default, SPM-18).
28. [FULL] Both eyedroppers pick; the font picker opens and selects.
29. [FULL] Size and Outline width fields commit on Enter / leaving the field, not per keystroke; a refused entry (e.g. Size 5000) reverts to the current value (SPM-91).

## Text edits (SPM-87 rules; each with a text edit open)
30. [FULL] Change font, size, colour, outline colour, outline width, use both eyedroppers (SPM-90): the edit stays open and restyles live; focus returns to the textarea.
31. [FULL] Press blank space in the Text tab, a caption, the Size / Outline label rows (caption, " px", padding): edit stays open, caret stays.
32. [FULL] Enter, or a press on the canvas, a tool button, another tab, the layer list, a layer-action button, an empty spot of the right panel, Add text, Edit text: ends the edit as ONE undo step (text + style).
33. [FULL] Esc cancels everything; style changes don't reach the next text's style (only a committed non-blank edit carries them).
34. [FULL] Tab out of a style control to another button: commits. Middle-button pan while typing: edit stays open. Right-click: on the canvas it ends the edit (owner 2026-12-02: accepted); on the edit field itself it keeps it open.
35. [FULL] Ending an edit leaves the left panel on Text.
36. [FULL] NEW behaviour: with an edit open, click a layer row: the edit commits AND the row is selected.

## Saving
37. [PART] Save paths: save as new (pack picker), replace origin, save thumbnail, decline, gone-origin save: wording and outcome as before (Rust side mocked).
38. [PART] PNG over the import cap offers WEBP; exhausted inference shows the give-up question (mocked size results).
39. [PART] Saved-note links open the Pack Manager (sticker and thumbnail).
40. [PART] After a Settings re-point the links report gone, with the Editor on screen AND after re-pointing while it is off screen then switching to it (Emoji box disabled, Replace refused at once).
41. [PART] Save as WEBP once: the next save dialog starts on WEBP.

## Closing runs
42. [PART] Text-heavy session: open image, add text, type, pick a font in the Picker, change colour via eyedropper, move the text layer, undo through each step, save. Script it and assert each step; "feels exactly as before" = owner.
43. [FULL] Fast Refresh: in a running dev session with an Editor session open, edit a .tsx under src/views/editor/ (change a label): it hot-swaps without losing the session.

## Panel scrolling (SPM-95, owner rule 2026-12-02: a shrunk window may not clip a panel's contents)
44. [FULL] Select tools panel at the 1100x600 window floor: the body spills into scroll mode; the last control (Paste) sits below the visible bottom, scrolls into view, and its click runs the real handler (the headless clipboard failure message); the top row keeps its one line and its spacer keeps slack.
45. [FULL] Right panel: at the 1100x600 floor nothing spills (the Layers/Actions boxes give way, the scroll mode stays off); shrunk to 1100x360, the Layers action grid's bottom row and the Emoji box are clipped and scroll into view; the bottom-most control (the Emoji box) takes its click (the Layers cells are disabled in the harness — reachability is what is checked).
