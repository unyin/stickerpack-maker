# SPM-118 Mac check: scrolling number fields and slider rows

Branch `feat/spm-118-scroll-numeric` (c3efb18), worktree `../spm-wt/spm-118`.
Start the app from the worktree: `cd "../spm-wt/spm-118" && bun run tauri dev`.
Open any sticker in the Editor. Add a text layer (Text tab) so Size and Outline width are live.

Mark each row pass/fail and add a note if something feels off.

| # | Steps | Expected |
|---|---|---|
| 1 | Text tab: move the pointer over the **Size** box without clicking it. Turn the **mouse wheel** one notch up, then one notch down. | Size goes up 1, then back down 1. The panel doesn't move. |
| 2 | Same as row 1 with the **trackpad**: a slow two-finger swipe up, then down, pointer over the Size box. | Size changes a little at a time. A short slow swipe changes it by only 1 or 2. The panel never moves. |
| 3 | Repeat rows 1–2 over the **Outline width** box, then over **Brush** and **Tolerance** (Tools tab). | Same: the field changes and the panel stays still. |
| 4 | Pointer over the words "Size" or "px" next to the box (not the box itself). Scroll. | Size changes. The panel doesn't move. |
| 5 | Click into the Size box and type a new number (e.g. 40) **without pressing Enter**. Scroll up one mouse notch. | The box shows 41 and the text on the canvas updates. |
| 6 | Effects: open **Glow** (or Outline) so its sliders show. Scroll with the trackpad with the pointer on a slider's **label**, then its **track**, then its **number box**. | The slider moves each time. The panel never moves. |
| 7 | Same panel: put the pointer **exactly between two slider rows** and in the gap at their left and right edges. Scroll up and down with the trackpad. | One of the two sliders moves. The panel never scrolls. |
| 8 | Click into a slider's number box (it shows a cursor). Without clicking anything else, trackpad-scroll over that row until the value changes by about 5. Then click on empty canvas to leave the box. | The box tracks the value while you scroll, and after you click away the value and the preview stay where you scrolled them (no jump back). |
| 9 | With a **mouse wheel**, turn exactly one notch over a slider row. Do it 5 times, one notch at a time. | Exactly one step per notch, 5 steps total. (This checks that the Mac's mouse isn't taken for a trackpad.) |
| 10 | Start a trackpad swipe with the pointer on **empty panel space**, and keep swiping while the pointer moves onto a slider row. | Known limit: macOS may keep scrolling the panel for that one gesture. A fresh swipe started over the row must move the slider. Note what you see. |
| 11 | After row 1–3, open **History**. | Each scroll step on the text layer may be its own History entry. Tell me if that's too noisy. |
| 12 | Quit the app (Cmd+Q). | It quits normally; I check for new crash reports afterwards. |
