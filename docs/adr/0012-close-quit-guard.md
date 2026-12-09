# The close/quit guard is held in Rust, and macOS quits are intercepted at `terminate:`

Nothing guarded an unsaved Editor session when the window closed or the app quit (SPM-115, EPIC-11's
macOS port; owner 2026-12-08/09). On a Mac, Cmd+Q is a reflex, and the session, its undo trail and
the only copy of the work went with it. The question was where to intercept, and the platform
answer is not the obvious one.

## Decision

**The guard's decision is Rust's, the question is the webview's: the app mirrors the Editor's
unsaved-changes flag into Rust, Rust holds a close or quit while it is set, and the webview answers
with the app's existing Unsaved changes dialog.**

- **`WindowEvent::CloseRequested` is the window's close** (`src-tauri/src/quit_commands.rs`). macOS's
  red close button arrives through `-[NSWindowDelegate windowShouldClose:]`, which tao implements to
  emit that event and return `false`; Windows' red X, Alt+F4 and taskbar Close all arrive through
  `WM_CLOSE` in tao's window procedure, which emits the same event and returns 0. One handler,
  `api.prevent_close()`, covers five ways in on two platforms.
- **macOS quits never reach Tauri's `RunEvent::ExitRequested`.** Cmd+Q, the app menu's Quit and the
  Dock's Quit all send `-[NSApplication terminate:]`; tao implements no `applicationShouldTerminate:`,
  so AppKit terminates at once — `applicationWillTerminate:` → `AppState::exit()` →
  `Event::LoopDestroyed`, which `tauri-runtime-wry` reports as `RunEvent::Exit`, after the decision
  point. The guard therefore swaps `NSApplication`'s `terminate:` implementation for its own (an
  `objc2` method swap, `quit_commands::macos`), holds the quit while the Editor is dirty, and calls
  AppKit's own implementation — kept from before the swap — once the user discards.
- **The flag must be in Rust because a macOS quit cannot wait.** `terminate:` either quits or does
  not, in the same call, so there is no room to ask a webview first: the webview pushes
  `quit_guard_set_dirty` on every change, and Rust decides synchronously. A clean app closes and
  quits with no question and no IPC at all, so Windows behaviour without unsaved changes is
  untouched.
- **One request at a time, and the answer clears the flag.** The pending request is a single slot,
  so a double Cmd+Q asks once; Discard both performs the request and forgets the unsaved flag, so a
  close request raised during the teardown passes instead of asking again (no close loop). Keep
  editing clears the slot only, so the next attempt asks again.

## Rejected alternatives

- **Tauri's `RunEvent::ExitRequested` with `prevent_exit`, on both platforms.** It is emitted when
  the last window is destroyed and by `app.exit()`, never for a macOS quit, so Cmd+Q and the Dock's
  Quit would stay unguarded — the two the owner named first.
- **A custom app menu Quit item (Cmd+Q) instead of the swap.** It guards the menu's item and the key
  equivalent, not the Dock's Quit, which AppKit sends straight to `terminate:`.
- **The JS `onCloseRequested` listener.** It covers the window's close only (Tauri prevents the close
  itself when the listener exists, then the listener destroys the window), and it cannot see an app
  quit either — the same gap, plus a second, JS-side copy of the decision.
- **Always hold every close and quit and ask the webview, with no flag in Rust.** A macOS quit has to
  be answered synchronously, so the question cannot be deferred; and a webview that hangs would then
  make the app impossible to quit.
- **A new dialog with a Save button.** The existing question (Discard / Keep editing, Keep editing
  the default, Esc) already says it for a quit. Adding a save-from-the-question path would be a
  product change, not part of the guard.

## Consequences

- One unsafe, macOS-only method swap in the app (`src-tauri/src/quit_commands.rs`, `objc2`, already in
  the tree through tao). Its plumbing — that `terminate:` is found on `NSApplication` and an IMP swaps
  in and out — is unit-tested on macOS; that a real Cmd+Q is held, and still quits once discarded, is
  the owner's check.
- The mirror is one IPC call per unsaved-cleanness change, not per edit.
- Quitting through the guard runs `AppHandle::exit(0)` for the quit path, so AppKit's own
  `applicationWillTerminate:` does not run in that case; nothing in the app depends on it.
- A clean session whose origin sticker is gone still gets no quit question: SPEC §6's guard covers
  unsaved changes, and the gone-origin question stays the Editor's Close. Filed as a parked
  decision in the task's notes (`.agent-notes/SPM-115.md`), not as behaviour.
