# The close/quit guard is held in Rust, and macOS quits are intercepted at `terminate:`

Nothing guarded an unsaved Editor session when the window closed or the app quit (SPM-115, EPIC-11's
macOS port; owner 2026-12-08/09). On a Mac, Cmd+Q is a reflex, and the session, its undo trail and
the only copy of the work went with it. The question was where to intercept, and the platform
answer is not the obvious one.

## Decision

**The guard's decision is Rust's, the question is the webview's: the app mirrors into Rust whether a
close or quit must be asked about, Rust holds a close or quit while it is set, and the webview answers
with the app's existing question — Unsaved changes, or the gone-origin one its own Close asks.**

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
  `objc2` method swap, `quit_commands::macos`), holds the quit while there is something to ask about,
  and calls AppKit's own implementation — kept from before the swap — once the user discards.
- **A Cmd+Q is offered to the app menu before the page can take it** (owner 2026-12-09, after the
  Mac check). AppKit's own order gives a Command key down to the key window first
  (`-[NSWindow performKeyEquivalent:]`), and WKWebView claims it and forwards it to the web content
  process, re-offering it to the menu only once the page says it did not handle it. A page stuck in a
  script never answers, so the menu never saw a Cmd+Q and `terminate:` was never sent: Cmd+Q did
  nothing, however often it was pressed, and neither the guard nor the 2 s fallback ever got a press.
  So the guard swaps `-[NSApplication sendEvent:]` too, and hands a Cmd+Q key down to
  `[[NSApp mainMenu] performKeyEquivalent:]` first: taken, the event is finished; not taken, AppKit's
  own `sendEvent:` runs as it always did. No other event is touched, and a Cmd+Q here is the plain
  chord — Command+"q" with no Shift, Option or Control beside it, which is the Quit item's own key
  equivalent. A chord that adds one of those quits nothing, so the hook leaves it, and its
  autorepeats, to AppKit. Going through the menu keeps AppKit's own rules — an item that is disabled
  or fails validation does not fire — and its Quit action is `terminate:`, so every press lands in the
  guarded hook. tao runs the app as `TaoApp`, its
  own `NSApplication` subclass, whose `sendEvent:` override handles Command key-*ups* itself and
  passes everything else to `super`; the swap is on that path, after tao's own work, and affects no
  event tao handles itself. The Dock's Quit and the app menu's Quit are an Apple event and a menu
  action, never a key event, so they never went through the page in the first place.
- **The flag must be in Rust because a macOS quit cannot wait.** `terminate:` either quits or does
  not, in the same call, so there is no room to ask a webview first: the webview pushes
  `quit_guard_set_guarded` on every change, and Rust decides synchronously. The flag means "a close
  or quit must be asked about", which is two things (owner 2026-12-09): the Editor has unsaved
  changes, or it is a CLEAN session that edits an origin sticker — that sticker may have been deleted
  from the Library since it was opened, so the page sets the flag and makes that existence check when
  the request comes, the same `originNow` lookup the Editor's Close and the save dialog's Replace use.
  A session with nothing to ask about — no unsaved changes and no origin sticker — closes and quits
  with no question and no IPC beyond the one flag report per change, so Windows behaviour there is
  untouched.
- **A held close or quit asks the same questions the Editor's own Close does** (owner 2026-12-09).
  Closing and quitting lose the same things, so one decision covers both: unsaved changes ask the
  Unsaved changes question; a clean session whose origin sticker no longer exists asks "Sticker no
  longer exists" (Close anyway / Keep editing), because closing or quitting discards the only
  remaining copy of the image; and a clean session whose origin is still in the Library proceeds with
  no question at all. A dirty session never gets the second question — its own Discard already covers
  it — and a plain file or a Thumbnail mode session never asks it, exactly as on Close. The two
  questions are the app's own, shared (see the one-question rule below), and neither offers a Save
  button (owner 2026-12-09: a Save offered there could overwrite an existing sticker by accident).
- **One question at a time, and the answer clears the flag.** The pending request is a single slot,
  so a double Cmd+Q asks once; Discard both performs the request and forgets the flag, so a close
  request raised during the teardown passes instead of asking again (no close loop). Keep editing
  clears the slot only, so the next attempt asks again.
- **There are never two of these questions on screen** (owner 2026-12-09).
  The Editor's own questions (its Close, opening another image, the Pack Manager's open) are the
  guard's questions — `confirmDiscard` and `confirmCloseOriginGone`, which share one in-flight
  promise between the two kinds (`sharedQuestionSlot`, `src/shared/shared-question.ts`), so neither
  can be opened above the other. An asker that arrives while either is up joins the question that is
  showing, with its own wording, rather than stacking another copy: a Cmd+Q, the red button or a
  Dock Quit under the Editor's Close question asks nothing new, an Editor Close under the guard's
  question does not either, and an unsaved-changes ask under a gone-origin question the Editor is
  already showing joins that one.
  The one answer answers every asker — Discard does the Editor's discard *and* lets the held close
  or quit proceed, Keep editing and Esc keep the session and drop it. Any other dialog being open (a
  save, Settings) changes nothing; this question shows above it as before. The sharing lives in the
  webview, so Rust's half is untouched.
- **The Editor's editing shortcuts do nothing while a dialog is open** (owner 2026-12-09). A session
  must not change under a question that is being answered about it: with any app dialog up
  (`dialogOpen()` in the Editor's keydown ladder and its paste handler) undo, redo, the tool keys,
  Cut, Delete, a pasted image and the Editor's own Esc all do nothing, and Ctrl+S is the one
  exception — a save under the question is allowed, and its own half of the rule (the Discard that
  follows still performs the request) is above. It is allowed whichever way the question was raised
  (owner 2026-12-09, after the Mac check): the Close that raises it is itself a busy `run` command,
  so the busy it holds while it waits would otherwise refuse the save — the Ctrl+S path runs the save
  outside that bracket, through `saveUnderDialog` and the save's own one-at-a-time mark, so a save
  under a Close's question opens the Save dialog above it exactly as it does under a quit's, and a
  second Ctrl+S opens no second one. A key typed into a field inside the dialog is left
  alone, as it is anywhere else. The Esc that dismisses a dialog is no exception either: the dialog
  consumes it — it does not reach the Editor's listener at all — and the ladder additionally drops an
  Esc another handler has already taken, so the Esc that closed the question cannot clear the
  selection or a region behind it. (Only Esc: Base UI prevents every key it keeps inert on a
  disabled but focusable button, so a blanket check would take Ctrl+S, undo and the tool keys with
  it.)
- **A second close or quit under the question is a Discard** (owner 2026-12-09). The guard's one
  slot holds the request, and a press that repeats it — a second red-button click, Cmd+W, Window >
  Close, the red X, Alt+F4, the taskbar's Close, Cmd+Q, or Quit chosen again from the app menu or the
  Dock — performs the request that was held on the spot, exactly as Discard does (clear the flag,
  then destroy the window or exit), with nothing more asked. It is the held request that is
  performed, not the one just pressed: a close under a quit's question exits, and a quit under a
  close's question closes the window and the app goes with it. A few rules keep that honest:
  - **The owner's reason, which had this reverse an earlier rule.** Until 2026-12-09 only a second
    quit discarded, and a second red-button click was held. The owner changed it because a page with
    a rendering problem shows no question and the window controls are then all that is left: Force
    Quit must not be the only way out. `QuitGuard::begin` therefore makes no distinction between a
    close and a quit here.
  - **A page that cannot report the question still lets a press through, after 2 s.** A second press
    is a Discard once the page has said the question is on screen (`quit_guard_shown`) — or once
    `quit_guard::SHOWN_GRACE` (2 s) has passed since the request was taken with no such report,
    which is the same broken page seen from the other side. Before either, the press is held and
    re-announced: that is what repairs a question a page never received, and it keeps a fast
    accidental double-click from discarding a question nobody saw.
  - **Before the mark, a quit that joins a held close's question takes the slot over.** It is safe
    by construction — an accepted quit exits and so closes the window on its way out, leaving no
    close behind — and it is held, so the question on screen now ends in a quit and the press after
    it performs that. The note under the buttons follows the slot's kind, so that question gains it.
  - **A freshly loaded page drops the request, and with it the mark and the clock.**
    `quit_guard_page_loaded` clears the slot, the mark and the clock, because the page that could
    answer is gone and the new one was never told to ask: a reload must never hand the next press a
    discard of a question nothing has shown. The new page is not re-announced the request either —
    with no session yet it answers `proceed` at once, which would quit the app during boot — so the
    first guarded press on that page takes a fresh slot and is asked there.
  - **A key repeat is not a press.** Holding Cmd+Q down autorepeats, and only the press itself is a
    request. The `sendEvent:` hook drops a repeating Cmd+Q key down before the menu is offered
    anything, and the `terminate:` hook keeps its own check for a repeat that arrives without that
    event: it asks AppKit for the current event and swallows it only when it is a key down that is a
    repeat, carries the Command modifier and types "q" (`-[NSEvent isARepeat]`,
    `-[NSEvent modifierFlags]` and `-[NSEvent charactersIgnoringModifiers]`, all through `objc2`'s
    `msg_send`; no new crate). Every other event is a press: no current event (a Dock or app-menu
    click), another key autorepeating while Quit is chosen from a menu, or a key down that is not
    Cmd+Q. An event's type is always read before any key-only selector is sent to it — AppKit raises
    for the rest, and a raise thrown before the type was checked once dropped every Dock and app-menu
    Quit (owner's Mac check, rows 3, 5 and 7).
- **The shown mark belongs to the slot, and goes with it.** It is set only while a request is
  waiting, cleared when the slot clears (an answer, the discard above, or a freshly loaded page's
  boot report — `quit_guard_page_loaded`), and that boot report drops the request itself with the
  mark: a page that reloaded under the question was never asked it, so it neither inherits the mark
  nor holds a slot its own 2 s could then make discardable, and the next press on it asks afresh
  rather than quitting unseen. A *flag* report does not clear the mark: the same page keeps its
  question up while the flag changes under it (a save, then the undo after it), and the second press
  must stay that question's Discard. Before the mark is set — and before the grace has run out — a
  further press keeps the earlier behaviour: held and re-announced, which is what repairs a request
  the running page never received.
- **The question says a second ⌘Q quits, when a quit is what it is asking about** (owner 2026-12-09).
  The held request's kind rides with the event (`spm://quit-requested` carries `{ quit }`, read off the
  slot — so a quit that upgraded a held close says quit), and while a quit is waiting under the
  question it shows one small muted line under the buttons: "Press ⌘Q a second time to quit". It is a
  live fact rather than a dialog option — the line subscribes to it (`src/shared/quit-note.ts`,
  rendered by `src/react/quit-note-line.tsx`), so a quit joining a question already on screen puts it
  there without re-opening anything. A question raised by the red close button alone carries none —
  a second close discards just the same, but the note names the key a quit is pressed with, and the
  owner kept it quit-only — and nothing on Windows does, where every request is a close.
- **The app and the window are brought forward as the question appears, and a held request can be
  repeated.** A quit can arrive with the window minimised or the app hidden (Dock > Quit, Cmd+Q after
  Cmd+H), so the page's report that its question is on screen (`quit_guard_shown`) shows the
  application first (`AppHandle::show`, macOS's `unhide:`, on that target only) and then
  un-minimises, shows and focuses the main window — the question is the webview's, and it can only
  be answered where it can be seen. It hangs on that report rather than on the hold, because only
  the page knows whether its question is due: a clean session whose sticker is still in the Library
  is answered `proceed` with no dialog, and such a close or quit must not move a window that was out
  of the way. A press before the mark only re-announces the request, and the report itself does the
  raising; a press once the question is shown is the Discard described above.
  A request that arrives while the question is up is re-announced rather than swallowed (the front
  end ignores the repeat while its own question shows, so still one dialog): that press is the user
  asking again, and it is what repairs a request the running page never received. A reload is not
  that case: it drops the request, its mark and its clock, so the next press on the new page takes a
  fresh slot and is asked there (see above). Nor does a clean flag release the slot: a save can
  finish under the dialog, and the Discard the user then picks must still perform the request —
  nothing is unsaved by then, so closing or quitting is exactly the clean app's behaviour.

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

- Two unsafe, macOS-only method swaps in the app (`src-tauri/src/quit_commands.rs`, `objc2`, already in
  the tree through tao): `terminate:` and `sendEvent:`. Only the lookups and the swaps are unit-tested
  on macOS (both methods are found on `NSApplication`, and an IMP swaps in and back), plus the
  predicates that decide what an event is; the install-once guard, the fall-throughs to AppKit's own
  implementations, and whether a real Cmd+Q — on a live page and on a page stuck in a script — is held
  and still quits once discarded are not, and rest on the owner's check of the running app.
  A Cmd+Q under the app's native open panel (the only native panel it raises; the Editor's Save is its
  own HTML dialog) is offered to the menu the same way; AppKit's own item validation decides, as it
  does for AppKit's route. That case is not driven — no test and no Mac-check row has a native panel
  up while Cmd+Q is pressed — so it rests on the hook being in the dispatch path, not on an
  observation.
- **The second-press rule is decided in Rust and unit-tested there** (`QuitGuard::begin`, given the
  caller's `Instant` so the tests need no sleeping: a second close or quit under a shown question
  performs the held request; before the mark a press is held, and so is a quit that joins a held
  close's question; at `SHOWN_GRACE` without a report it performs the held request; a page-loaded
  report drops the request, its mark and its clock; a slot that clears takes its mark and clock with
  it; a flag report under the question does not clear the mark, a page-loaded report does). What no test here reaches
  is the host side of it: the autorepeat filter and the menu offer act on the live `NSEvent` AppKit is
  dispatching, and the `terminate:` call that carries a real second Cmd+Q cannot be sent from a page,
  so the owner's Mac check is the proof for both. A page-side test does cover what it can see: the page-loaded
  report at boot, the shown report once the question is up (before the answer), and the shown report
  at once when the question was already open.
- The mirror is one IPC call per change of the held flag — unsaved changes, or a session that
  starts or stops editing an origin sticker — not per edit.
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
- **Decided (owner 2026-12-09): a held close or quit asks the gone-origin question, in exactly the
  cases the Editor's Close does.** It used to ask about unsaved changes only, on the reasoning that a
  second question at quit was not clearly wanted; the owner settled it the other way, because
  quitting throws the last copy of the image away just as closing does. So a clean session whose
  origin sticker no longer exists is asked before the window closes or the app quits — the same
  "Sticker no longer exists" copy, Close anyway / Keep editing, the same shared question — while a
  dirty session keeps its single Unsaved changes question (its Discard covers both), and the question
  a quit raised carries the same "Press ⌘Q a second time to quit" note, its Close anyway being what a
  second ⌘Q gives.
- **Decided (owner 2026-12-10, SPM-124): a deleted FILE asks too, with its own question.** A clean
  session opened with Edit whose sticker is still in its pack but whose image file was deleted from the
  Library folder used to close and quit with no question, because the lookup only asked the pack view
  whether the sticker row exists. Now the one lookup (the save dialog's `originNow`, shared by the
  Editor's Close, the held close and the held quit) answers three ways — there, there with its file
  missing, gone — and Rust looks at the folder fresh (`sticker_file_present`, which leaves the presence
  memo alone: the pack view's Missing flag is only as new as the last explicit check). A missing file asks
  "Sticker file is missing" (its own wording, owner-vetoable at the Mac check), Close anyway / Keep
  editing, with the ⌘Q note on a quit and the same shared one-at-a-time slot. A deleted sticker is still
  "Sticker no longer exists", whatever became of its file. Save's Replace stays allowed for a missing
  file: replacing writes it back. The held flag is unchanged (it already covers any clean origin session).
- **Decided (owner 2026-12-09): the questions carry no Save button.** Quitting still cannot save:
  the app's existing two-choice questions are reused unchanged, Discard / Keep editing (Close anyway /
  Keep editing for the gone origin), Keep editing the default and Esc. The owner's reason: a Save
  offered from a close or quit could overwrite an existing sticker by accident. A "Save, then quit"
  button stays rejected for that reason as well as for the operational one below.
