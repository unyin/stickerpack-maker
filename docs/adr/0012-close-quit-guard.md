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
- **One question at a time, and the answer clears the flag.** The pending request is a single slot,
  so a double Cmd+Q asks once; Discard both performs the request and forgets the unsaved flag, so a
  close request raised during the teardown passes instead of asking again (no close loop). Keep
  editing clears the slot only, so the next attempt asks again.
- **There is never more than one Unsaved changes question on screen** (owner 2026-12-09). The
  Editor's own question (its Close, opening another image, the Pack Manager's open) is the guard's
  question — one function, `confirmDiscard`, which shares one in-flight promise. An asker that
  arrives while it is up joins it rather than stacking an identical copy: a Cmd+Q, the red button or
  a Dock Quit under the Editor's Close question asks nothing new, and an Editor Close under the
  guard's question does not either. The one answer answers every asker — Discard does the Editor's
  discard *and* lets the held close or quit proceed, Keep editing and Esc keep the session and drop
  it. Any other dialog being open (a save, Settings) changes nothing; this question shows above it
  as before. The sharing lives in the webview, so Rust's half is untouched.
- **The app and the window are brought forward before the question, and a held request can be
  repeated.** A quit can arrive with the window minimised or the app hidden (Dock > Quit, Cmd+Q after
  Cmd+H), so the hold shows the application first (`AppHandle::show`, macOS's `unhide:`, on that
  target only) and then un-minimises, shows and focuses the main window — the question is the
  webview's, and it can only be answered where it can be seen. A request that arrives while the
  question is up is re-announced rather than swallowed (the front end ignores the repeat while its
  own question shows, so still one dialog): that press is the user asking again, and it is what
  repairs a question whose page went away. The answer is the slot's only way out: a clean flag does
  not release it, because a save can finish under the dialog and the Discard the user then picks must
  still perform the request — nothing is unsaved by then, so closing or quitting is exactly the clean
  app's behaviour. A stale slot is no dead end either: while the app is clean a request passes, and
  the first edit after a reload is held again and re-announced.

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
  the tree through tao). Only the lookup and the swap are unit-tested on macOS (`terminate:` is found
  on `NSApplication`, and an IMP swaps in and back); the install-twice guard, the fall-through to
  AppKit's own implementation, and whether a real Cmd+Q is held and still quits once discarded are
  not, and rest on the owner's check of the running app.
- The mirror is one IPC call per unsaved-cleanness change, not per edit.
- **A joined Discard reaches Rust while the Editor's own flow is still running, and that is safe.**
  When the question was the Editor's and a close or quit joined it, Discard resolves two awaits from
  one click: the Editor's close (or open-instead) flow, and the guard's answer, which closes the
  window or exits. Whichever resumes first, nothing half-done is left behind: a discard writes
  nothing — no save, no rename, no file on disk — and what the abandoned half still had to do is in
  memory only (a React command, an image import's bookkeeping), so it goes with the webview. Nothing
  asks a second time either: the answer clears Rust's flag itself, so the clean report the discarded
  session sends afterwards finds nothing to hold.
- Quitting through the guard runs `AppHandle::exit(0)` for the quit path, so AppKit's own
  `applicationWillTerminate:` does not run in that case; nothing in the app depends on it.
- **Parked, as built pending the owner's decision: quitting does not ask the gone-origin question.**
  Closing the Editor asks "Sticker no longer exists" when a clean session's origin was deleted,
  because closing discards the only remaining copy. Quitting discards that copy just the same, but
  the quit guard asks about unsaved changes only. The alternative — the quit asking both questions,
  at worst one after the other — is a small follow-up if the owner wants parity.
- **Parked, as built pending the owner's decision: the quit question has no Save button.** It is the
  app's existing Unsaved changes question, unchanged, so it offers Discard / Keep editing (Keep
  editing the default, Esc); quitting cannot save. The alternative — a "Save, then quit" button — is
  new dialog design (and a save that can fail under a half-closed app) and was not built.
