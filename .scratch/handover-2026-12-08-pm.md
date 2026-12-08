# Handover — 2026-12-08 (pm): macOS port under way

This replaces `handover-2026-12-08.md` as the current note. The state was checked against git, GitHub and Trekker
when this note was written.

## Owner rulings this session
- **The macOS port (EPIC-11) comes before the v2 epics.** Nothing can move forward until the owner can test on the
  Mac (memory: macos-port-before-v2). EPIC-11 tasks are now P2.
- **Mac list order:**
  1. SPM-114: trackpad gestures + "Scroll on the canvas" setting.
  2. SPM-79: system emoji label and Apple Color Emoji on the canvas.
  3. SPM-115: unsaved-changes guard on Cmd+Q and window close.
  4. SPM-78: Cmd wording, Finder, `/` paths.
  5. SPM-80: drag stickers out of the app.
  6. SPM-81: WebKit look-and-feel pass, plus a Retina 2x check.
- **SPM-114 defaults:** Pan on macOS, Zoom on Windows. The owner may make Adaptive the default later. The setting
  has three options: Adaptive (marked "can be unreliable"), Pan and Zoom.
- **SPM-113:** the pack's sticker picker lists JPEGs and rejects them like a drop, with no conversion.

## Done
- **SPM-77**, PR #82 merged (16e46ef).
  - The app builds as an Apple Silicon `.app` and `.dmg`.
  - `tauri.macos.conf.json` sets the app + dmg targets, ad-hoc signing `-` and minimum macOS 11.
  - `build.rs` links clang's compiler-rt on apple-darwin, because ONNX Runtime's static CoreML objects need
    `__isPlatformVersionAtLeast`.
  - ONNX Runtime is linked statically, so there is no dylib to ship.
  - The owner's Mac hand test passed.
- **SPM-113**, PR #83 merged (9f51d0a).
  - Add images… and Replace… use the shared `IMAGE_FILTER`.
  - The Rust reason now reads "has an unsupported extension …", which matches the e2e fake.
  - The owner's Mac hand test passed.

## In flight
- **SPM-114** is committed on `feat/spm-114-trackpad` (e323eb6) in worktree `../wt-spm-114`.
  - The review cycle converged (3 rounds).
  - Not pushed yet.
  - The test `.app` is building in that worktree: `src-tauri/target/release/bundle/macos/Stickerpack Maker.app`.
  - **Next:** owner hand test on the Mac (two-finger pan, pinch, the Settings options, Adaptive with a mouse if they
    have one), then push, PR, CI green, `gh pr merge --merge`, close SPM-114, remove the worktree.
  - The WebKit GestureEvent pinch path is only covered by unit tests on its maths; the owner's check is the real
    test (CHECKLIST [O-18]).

## Next after SPM-114
- **SPM-79:** the Rust canvas still looks for Segoe for the "windows" emoji style (commands.rs emoji_fonts;
  editor/emoji.rs `System(fontdb::ID)`). On the Mac it must find Apple Color Emoji through fontdb and paint sbix
  (SPM-69's path). The label needs to depend on the platform.
- **SPM-82:** its title still says "signing, notarization", which conflicts with the no-paid-Apple-program rule. Ask
  the owner before planning it.

## Lessons
- `CARGO_TARGET_DIR` given as a relative path is resolved from `src-tauri/`, not from the shell's directory. Use an
  absolute path to share a build cache.
- A tracker-only push to main shows "Bypassed rule violations"; that is expected (memory: tracker-push-to-main).
- macOS 15+ dropped right-click > Open for unsigned apps. Use System Settings > Privacy & Security > "Open Anyway",
  or `xattr -dr com.apple.quarantine`.
