# Handover — 2026-12-08 (eve): SPM-79 merged

This note replaces `handover-2026-12-08-pm.md`. It was checked against git, GitHub and Trekker when written.

## Owner rulings this session
- **The Windows experience no longer matters.** The owner works only on the Mac now. Windows has to keep compiling
  in CI, and nothing more (memory: windows-experience-out-of-scope).
- **rustybuzz shapes emoji runs only.** Shaping all text is parked as SPM-116 (P4, needs-triage).
- **Mac list order:** SPM-115 → SPM-118 → SPM-117 → SPM-78 → SPM-80 → SPM-81.
- **SPM-119** (the save uses the current Emoji Style) stays separate, under EPIC-9.
- **Apple emoji placement and blur:** the owner chose to revert the 1/8 em drop and the whole-pixel snap. Both come
  back later in SPM-121.

## Done
- **SPM-79:** PR #85 merged (5924324) after 7/7 CI checks passed. The worktree and branch are removed.
  - The system Emoji Style ("windows" stored value) is labelled per platform.
  - On macOS, the Rust tail looks up Apple Color Emoji first.
  - rustybuzz 0.20 shapes emoji runs (GSUB and AAT morx).
  - The custom font cap is 512 MiB, the app's own guard: a WKWebView loaded fonts up to 1 GiB.
  - ADR-0005 and SPEC §6 record the residuals.

## Filed this session
- **SPM-117 (EPIC-11):** WebKit draws COLRv1 layers as solid clip-box rectangles, so the bundled Noto and Twemoji
  look blocky in the text overlay. The evidence is in the task's comment.
- **SPM-118 (EPIC-11):** trackpad scroll on number inputs and sliders leaks to the panel, and the input doesn't
  update.
- **SPM-119 (EPIC-9):** save, merge and Crop use the current Emoji Style, not the layer's own.
- **SPM-120 (EPIC-11, P3):** Apple emoji `trak` spacing is about 1 px wider in the DOM below 29 px.
- **SPM-121 (EPIC-11):** sharp emoji.
  - Pick the bitmap strike by the real size (size × layer transform).
  - Draw the canvas preview at on-screen resolution.
  - Reapply the Apple 1/8 em drop (a1507f1) and the snap (40d1d20). Both are reachable from the merge's history.

## Next: SPM-115 (start here)
- **SPM-115:** an unsaved-changes guard on Cmd+Q and on closing the window.
- **SPM-82:** its title still says "signing, notarization". Ask the owner before planning it.

## Lessons
- **A Swift WKWebView harness works for measuring WebKit:** compile it with `swiftc`, serve the page from
  `python3 -m http.server`, and nothing needs installing. Use it for any "DOM vs canvas" question.
- **fontTools without installing:** `uvx --from fonttools python -I`.
- **Before blaming placement code for blur, measure the saved file.** Here the layer had been scaled 2.75× in the
  sticker, and that, not the placement code, was the cause.
- **CoreText draws the installed Apple Color Emoji 1/8 em lower than its own data.** The same file loaded from bytes
  is drawn where the data says.
