//! The close/quit guard's Tauri wiring (SPM-115, SPEC §6): hold a window close
//! or an app quit while the Editor has something to be asked about — unsaved
//! changes, or a clean session whose origin sticker may be gone — ask the front
//! end through the `spm://quit-requested` event, and perform the request when
//! the user discards. The decision itself is `crate::quit_guard` (Tauri-free,
//! unit-tested); this module is the places the app can be asked to go — the
//! window's `CloseRequested`, and, on macOS only, `-[NSApplication terminate:]`
//! (Cmd+Q, the app menu's Quit, the Dock's Quit) swapped for a function that
//! holds the quit and afterwards calls AppKit's own.
//!
//! Which event each way out sends, and why `terminate:` is the only place a
//! macOS quit can be held, is in ADR-0012 (`docs/adr/0012-close-quit-guard.md`).
//!
//! On macOS the quit cannot wait on the page in the first place: AppKit offers
//! a Cmd+Q to the key window before the menu, and the web view takes it and
//! passes it to the page, so a page stuck in a script would swallow the quit
//! and the guard would never see the press (SPM-115 Mac check row 11). So
//! `-[NSApplication sendEvent:]` is swapped too, to hand a Cmd+Q key down to
//! the main menu before anything else sees it; the menu's Quit action is
//! `terminate:`, so every press arrives at the hook below.
//!
//! Holding `terminate:` means the answer arrives later, from the webview: the
//! user's Discard runs `quit_guard_answer`, whose quit path calls
//! `AppHandle::exit(0)` — the same shutdown, from the app rather than from
//! AppKit. A "keep editing" answer does nothing, so the app stays open with
//! the session untouched.
//!
//! Once the page reports the held question on screen (`quit_guard_shown`), a
//! second close or quit is the user's Discard and performs the held request at
//! once, asking nothing more (owner 2026-12-09) — and so is a second press
//! after `quit_guard::SHOWN_GRACE` with no such report, because a page that
//! cannot draw the question must not leave the window controls with nothing to
//! do. The autorepeats of a held-down Cmd+Q are not presses and are ignored.

use crate::quit_guard::{Hold, QuitGuard, QuitPath};
use std::time::Instant;
use tauri::{AppHandle, Emitter, Manager};

/// The event that tells the front end a close or quit is waiting for its
/// answer (src/quit-guard.ts listens for it).
pub const QUIT_REQUESTED_EVENT: &str = "spm://quit-requested";

/// The event's payload: whether the request the front end is being asked about
/// is a quit. The note under the buttons names ⌘Q, so only a quit's question
/// carries it — a close's says nothing about a second press, though a second
/// close discards just as a second quit does (owner 2026-12-09).
#[derive(Clone, Copy, serde::Serialize)]
struct QuitRequested {
    quit: bool,
}

/// The one window (tauri.conf.json); the close request and the close the
/// answer performs are its own.
const MAIN_WINDOW: &str = "main";

/// Bring the window the question is drawn in to the front, so it can be seen:
/// a Dock > Quit or a Cmd+H leaves the window minimised or the app hidden, and
/// a held quit would otherwise render its dialog out of sight. Only ever for a
/// question that is really being drawn (see `quit_guard_shown`): a request the
/// page answers without one must not move a window that was out of the way.
fn raise_main_window(app: &AppHandle) {
    // Cmd+H hides the whole application, and none of the window calls below
    // unhides it: on macOS the app is shown first, with the one call that does
    // it, so the window calls then land on a showing app.
    #[cfg(target_os = "macos")]
    let _ = app.show();
    let Some(window) = app.get_webview_window(MAIN_WINDOW) else {
        return;
    };
    let _ = window.unminimize();
    let _ = window.show();
    let _ = window.set_focus();
}

/// Hold `path` for the front end's answer, or let it through: false only when
/// there is nothing to ask about (the app closes and quits as it always did).
/// A request that arrives while the front end is already being asked about
/// another one is held as well — never let through — and re-announced, because
/// that press is the user asking again and may be the one that repairs a
/// request the page never saw (it ignores the repeat while its own question is
/// up, so one question stays up). Once that question is on screen — or has had
/// `quit_guard::SHOWN_GRACE` to get there and has not — a second close or quit
/// performs the held request here instead, as Discard performs it: with the
/// page unable to draw the question, the window controls are all the owner has.
fn hold(guard: &QuitGuard, app: &AppHandle, path: QuitPath) -> bool {
    match guard.begin(path, Instant::now()) {
        Hold::Through => false,
        Hold::Ask => {
            // The slot's request, not the incoming one: a quit that joined a
            // held close has taken the slot over, and the question on screen
            // now ends in a quit — so its note says a second ⌘Q quits.
            //
            // The window is not raised here: only the page knows whether its
            // question is needed at all, and a request it answers without one
            // must not bring a minimised or hidden window forward. The raise
            // happens with the question itself (`quit_guard_shown`).
            let quit = guard.pending() == Some(QuitPath::Quit);
            let _ = app.emit(QUIT_REQUESTED_EVENT, QuitRequested { quit });
            true
        }
        Hold::AlreadyAsking => {
            // A request is held and the user pressed again — with the question
            // up or not. This arm is reached only before the shown mark and
            // inside the grace (`QuitGuard::begin`), so it re-announces the
            // request and never raises: a press once the question is up is a
            // `Hold::Discard`, and the raise for a question a page really draws
            // belongs to `quit_guard_shown`. The re-announcement is what
            // repairs a request the running page never received (the page
            // ignores the repeat while its own question shows, so one question
            // stays up).
            let quit = guard.pending() == Some(QuitPath::Quit);
            let _ = app.emit(QUIT_REQUESTED_EVENT, QuitRequested { quit });
            true
        }
        Hold::Discard(held) => {
            // The owner's second press: the question for `held` is on screen (or
            // never came), so this is its Discard, with no question and nothing
            // left waiting. The path is the one that was held — a close closes
            // the window and the app exits, a quit exits.
            let _ = perform(app, held);
            true
        }
    }
}

/// Perform an accepted request: the window closes, or the app quits.
fn perform(app: &AppHandle, path: QuitPath) -> Result<(), String> {
    match path {
        // destroy() closes without another CloseRequested: the session is gone
        // and the app exits as it does when the last window closes.
        QuitPath::Close => {
            let window = app
                .get_webview_window(MAIN_WINDOW)
                .ok_or("the main window is already gone")?;
            window
                .destroy()
                .map_err(|e| format!("cannot close the window: {e}"))
        }
        QuitPath::Quit => {
            app.exit(0);
            Ok(())
        }
    }
}

/// The window event the app's builder hook routes here: a close request with
/// something to ask about is held, and the window stays open until the front
/// end answers. Every other event is none of the guard's business.
pub fn on_window_event(window: &tauri::Window, event: &tauri::WindowEvent) {
    let tauri::WindowEvent::CloseRequested { api, .. } = event else {
        return;
    };
    // No managed guard (an unfinished setup): never hold a close on a guess.
    let Some(guard) = window.try_state::<QuitGuard>() else {
        return;
    };
    if hold(&guard, window.app_handle(), QuitPath::Close) {
        api.prevent_close();
    }
}

/// The webview's word on whether a close or quit must be asked about — the
/// Editor's unsaved changes, or a clean session that edits an origin sticker
/// which may have been deleted since — sent whenever it changes
/// (src/quit-guard.ts): the Rust side must know it synchronously, because a
/// macOS quit cannot wait for an answer (see the module docs).
#[tauri::command]
pub fn quit_guard_set_guarded(guard: tauri::State<'_, QuitGuard>, guarded: bool) {
    guard.set_guarded(guarded);
}

/// The front end's answer to a held request. Discard (`proceed`) performs it —
/// the window closes, or the app quits — and Keep editing leaves everything as
/// it is. A stale answer (nothing waiting) does nothing.
#[tauri::command]
pub fn quit_guard_answer(
    app: AppHandle,
    guard: tauri::State<'_, QuitGuard>,
    proceed: bool,
) -> Result<(), String> {
    let Some(path) = guard.answer(proceed) else {
        return Ok(());
    };
    perform(&app, path)
}

/// The page's report that the held request's question is on screen
/// (src/quit-guard.ts). From that moment the owner's second close or quit is a
/// Discard; until then a press only re-announces the request, so a request the
/// running page never received is announced again rather than the session
/// quitted unseen — until `quit_guard::SHOWN_GRACE` is up, when the press
/// counts anyway. (A reload is not that case: it drops the request, see
/// `quit_guard_page_loaded`.)
///
/// This is where the window comes forward, because this report is the first
/// moment the app knows a question is really being drawn: a request the page
/// answers without one (a clean session whose sticker is still in the Library)
/// lets the app go and never moves the window. The window calls belong to the
/// main thread, so the raise is posted there rather than run on the command's.
#[tauri::command]
pub fn quit_guard_shown(app: AppHandle, guard: tauri::State<'_, QuitGuard>) {
    guard.set_shown();
    if !guard.shown() {
        // No question waiting, so nothing was drawn: no report, no raise.
        return;
    }
    let raiser = app.clone();
    let _ = app.run_on_main_thread(move || raise_main_window(&raiser));
}

/// A freshly loaded page's report, sent once at boot (src/quit-guard.ts): it
/// has nothing on screen, and the page it replaced was the one holding the
/// request being answered, so the held request is dropped — the slot, its mark
/// and its clock. The new page is never asked the dropped request's question;
/// the next guarded press takes a fresh slot and is announced to it. Sent by
/// the page, never by a flag report: the same page keeps its question up while
/// the flag changes under it.
#[tauri::command]
pub fn quit_guard_page_loaded(guard: tauri::State<'_, QuitGuard>) {
    guard.page_loaded();
}

/// Hold a macOS quit (Cmd+Q, the app menu's Quit, the Dock's Quit) before
/// AppKit terminates the app, and let it through again once the user answered
/// Discard — and give a Cmd+Q key down to the menu before the page sees it, so
/// the hook is reached even while the page is stuck. Called once from `run()`'s
/// setup, after the window exists.
#[cfg(target_os = "macos")]
pub fn install_quit_hook(app: &AppHandle) {
    macos::install(app);
}

/// The `-[NSApplication terminate:]` and `-[NSApplication sendEvent:]` hooks.
/// Nothing calls them on any other platform: Windows needs none (a Windows
/// quit is its window's close, and its keys never go through a webview first).
#[cfg(target_os = "macos")]
mod macos {
    use super::*;
    use objc2::runtime::{AnyClass, AnyObject, Imp, Sel};
    use objc2::{msg_send, sel};
    use std::mem;
    use std::sync::OnceLock;

    /// The signature AppKit sends: `- (void)terminate:(nullable id)sender`.
    /// The sender is part of it and is handed on untouched: AppKit's own
    /// `terminate:` inspects it (`-isKindOfClass:`), so a let-through call
    /// without it passes whatever the register holds and crashes the quit.
    type TerminateFn = unsafe extern "C-unwind" fn(*mut AnyObject, Sel, *mut AnyObject);
    /// The signature AppKit sends: `- (void)sendEvent:(NSEvent *)event`.
    type SendEventFn = unsafe extern "C-unwind" fn(*mut AnyObject, Sel, *mut AnyObject);

    /// The app handle the hook answers through, set before the swap.
    static APP: OnceLock<AppHandle> = OnceLock::new();
    /// AppKit's own `terminate:`, to call when the request is let through.
    static ORIGINAL: OnceLock<Imp> = OnceLock::new();
    /// AppKit's own `sendEvent:`, which dispatches everything but a Cmd+Q.
    static ORIGINAL_SEND_EVENT: OnceLock<Imp> = OnceLock::new();

    /// `NSEventTypeKeyDown`, spelled out so no AppKit bindings come with the
    /// swap (objc2-app-kit's `NSEventType::KeyDown` is 10).
    const KEY_DOWN: usize = 10;
    /// `NSEventModifierFlagCommand` (`1 << 20`), spelled out for the same
    /// reason.
    const MODIFIER_COMMAND: usize = 1 << 20;
    /// `NSEventModifierFlagShift`, `NSEventModifierFlagControl` and
    /// `NSEventModifierFlagOption` (`1 << 17`, `1 << 18`, `1 << 19`). A quit key
    /// carries none of them: the Quit item's key equivalent is Command+"q"
    /// alone.
    const MODIFIER_SHIFT: usize = 1 << 17;
    const MODIFIER_CONTROL: usize = 1 << 18;
    const MODIFIER_OPTION: usize = 1 << 19;
    const MODIFIER_NOT_A_QUIT: usize = MODIFIER_SHIFT | MODIFIER_CONTROL | MODIFIER_OPTION;

    pub fn install(app: &AppHandle) {
        let _ = APP.set(app.clone());
        // SAFETY: NSApplication is registered (the window exists at setup
        // time), `terminate:` and `sendEvent:` are both declared on
        // NSApplication itself (AppKit's NSApplication.h), and the two
        // replacements reproduce their signatures and keep AppKit's own
        // implementations in ORIGINAL and ORIGINAL_SEND_EVENT, so the swaps
        // change WHEN a quit happens and WHERE a Cmd+Q is offered, never what
        // either does.
        unsafe {
            let Some(class) = AnyClass::get(c"NSApplication") else {
                eprintln!("quit guard: NSApplication is not registered, so app quits are unguarded");
                return;
            };
            let Some(terminate) = class.instance_method(sel!(terminate:)) else {
                eprintln!("quit guard: NSApplication has no terminate:, so app quits are unguarded");
                return;
            };
            let Some(send_event) = class.instance_method(sel!(sendEvent:)) else {
                // Nothing is swapped below this point, so no quit is guarded at
                // all — not just the Cmd+Q the sendEvent: half is for.
                eprintln!("quit guard: NSApplication has no sendEvent:, so app quits are unguarded");
                return;
            };
            if ORIGINAL.set(terminate.implementation()).is_err() {
                eprintln!("quit guard: the quit hook is already installed; not swapping again");
                return; // installed already: one swap per run
            }
            // Both originals are in hand before either method is swapped, so no
            // event can meet a hook whose other half is still AppKit's.
            let _ = ORIGINAL_SEND_EVENT.set(send_event.implementation());
            let guarded_terminate: Imp = mem::transmute::<TerminateFn, Imp>(guarded_terminate);
            let guarded_send_event: Imp = mem::transmute::<SendEventFn, Imp>(guarded_send_event);
            terminate.set_implementation(guarded_terminate);
            send_event.set_implementation(guarded_send_event);
        }
    }

    /// Whether AppKit is delivering an autorepeat of Cmd+Q itself: the
    /// application's current event is one (see `repeat_of_quit_key`). Holding
    /// Cmd+Q down sends `terminate:` once per repeat, and a repeat is not
    /// another press of the user's.
    unsafe fn quit_key_is_repeating(this: *mut AnyObject) -> bool {
        // SAFETY: `this` is the NSApplication AppKit sent `terminate:` to, and
        // `-currentEvent` returns the event it is dispatching (or nil).
        unsafe {
            let event: *mut AnyObject = msg_send![this, currentEvent];
            if event.is_null() {
                return false;
            }
            repeat_of_quit_key(event)
        }
    }

    /// Whether `event` is a Cmd+Q key down: a key down, Command among its
    /// modifiers and no Shift, Option or Control beside it, and the character it
    /// types (its modifiers ignored) is "q". Both the press and its autorepeats
    /// answer here; `is_autorepeat` tells them apart. Everything else is none of
    /// the hook's business: another key held down under Command, a chord that
    /// only adds a modifier to Command (`Shift+Cmd+Q` above all — the Quit item's
    /// key equivalent is Command+"q" alone, so the menu takes none of those and
    /// their autorepeats stay AppKit's), a key down that is not Cmd+Q, or an
    /// event of any other kind at all.
    ///
    /// # Safety
    ///
    /// `event` must be a non-nil `NSEvent`.
    unsafe fn is_quit_key(event: *mut AnyObject) -> bool {
        // SAFETY: a key-down NSEvent answers `-type`, `-modifierFlags` and
        // `-charactersIgnoringModifiers` (an NSString, nil when there is none),
        // and `event` is non-nil (the caller says so).
        unsafe {
            // The type first, always: the selectors below are key events', and
            // AppKit raises an exception for the rest (a menu click's mouse
            // event, the Dock's quit) — the raise used to unwind out of
            // `terminate:` and drop the quit, for every menu and Dock Quit
            // there was (fixed in 3d6df85, SPM-115 Mac check rows 3, 5 and 7).
            let kind: usize = msg_send![event, type];
            if kind != KEY_DOWN {
                return false;
            }
            let modifiers: usize = msg_send![event, modifierFlags];
            if modifiers & MODIFIER_COMMAND == 0 || modifiers & MODIFIER_NOT_A_QUIT != 0 {
                return false;
            }
            let typed: *mut AnyObject = msg_send![event, charactersIgnoringModifiers];
            if typed.is_null() {
                return false;
            }
            // "q" however the layout or the shift state spells it: lowercase
            // first, then the single character, through NSString's own
            // `-lowercaseString`, `-length` and `-characterAtIndex:` so that no
            // AppKit or Foundation bindings come with the swap.
            let lowercased: *mut AnyObject = msg_send![typed, lowercaseString];
            if lowercased.is_null() {
                return false;
            }
            let length: usize = msg_send![lowercased, length];
            if length != 1 {
                return false;
            }
            // `-characterAtIndex:` returns a `unichar`, which is 16 bits: the
            // send must say so, or objc2's encoding check fails it (and the
            // upper half of the register is the callee's, not ours).
            let first: u16 = msg_send![lowercased, characterAtIndex: 0usize];
            first == u16::from(b'q')
        }
    }

    /// Whether `event` is an autorepeat, a key held down rather than pressed:
    /// `-isARepeat` is a key event's alone (AppKit raises for any other), so the
    /// caller must already have established that it is one — `is_quit_key`
    /// does, before it returns true.
    ///
    /// # Safety
    ///
    /// `event` must be a non-nil key-down `NSEvent`.
    unsafe fn is_autorepeat(event: *mut AnyObject) -> bool {
        // SAFETY: a key-down NSEvent answers `-isARepeat`.
        unsafe {
            let repeat: bool = msg_send![event, isARepeat];
            repeat
        }
    }

    /// Whether `event` is an autorepeat of Cmd+Q: not another press of the
    /// user's. Takes the event rather than asking AppKit, so a built one can be
    /// handed in.
    ///
    /// # Safety
    ///
    /// `event` must be a non-nil `NSEvent`.
    unsafe fn repeat_of_quit_key(event: *mut AnyObject) -> bool {
        // SAFETY: `is_quit_key` only answers true for a key down, which is what
        // `is_autorepeat` needs.
        unsafe { is_quit_key(event) && is_autorepeat(event) }
    }

    /// AppKit's `sendEvent:` replaced: a Cmd+Q key down is offered to the main
    /// menu before anything else sees it, so the quit never waits on the web
    /// view. AppKit's own order offers a Command key down to the key window
    /// first (`-[NSWindow performKeyEquivalent:]`), the web view claims it and
    /// forwards it to its web content process, and re-offers it to the menu
    /// only once the page says it did not handle it — a page stuck in a script
    /// never answers, so the menu never saw the key and the quit never happened
    /// (SPM-115 Mac check row 11). The menu is the app menu's own path: its
    /// items must be enabled, and Quit's action is `terminate:`, which the
    /// other half of this hook guards.
    ///
    /// Only a Cmd+Q key down is touched; every other event, and a Cmd+Q the
    /// menu did not take, goes straight to AppKit in its own order. An
    /// autorepeat of Cmd+Q is dropped here rather than offered anywhere —
    /// holding the key down is one press (owner 2026-12-09), and dropping it at
    /// the key event keeps that rule independent of which event a menu action
    /// would see as `-currentEvent`.
    unsafe extern "C-unwind" fn guarded_send_event(this: *mut AnyObject, cmd: Sel, event: *mut AnyObject) {
        if !event.is_null() && unsafe { is_quit_key(event) } {
            if unsafe { is_autorepeat(event) } {
                return;
            }
            // SAFETY: `this` is the NSApplication AppKit sent the event to,
            // `-mainMenu` answers its main menu (nil when there is none), and
            // `-performKeyEquivalent:` answers whether the menu took the event
            // as one of its items' key equivalents.
            unsafe {
                let menu: *mut AnyObject = msg_send![this, mainMenu];
                if !menu.is_null() {
                    let taken: bool = msg_send![menu, performKeyEquivalent: event];
                    if taken {
                        return;
                    }
                }
            }
        }
        // SAFETY: ORIGINAL_SEND_EVENT holds AppKit's `-sendEvent:` for exactly
        // this call shape; it is set before the swap above.
        if let Some(original) = ORIGINAL_SEND_EVENT.get() {
            let original: SendEventFn = unsafe { mem::transmute::<Imp, SendEventFn>(*original) };
            unsafe { original(this, cmd, event) };
        }
    }

    /// AppKit's `terminate:` replaced: while there is something to ask about
    /// the quit is held (the front end is asked, and the app stays open
    /// meanwhile); otherwise, and once the user discarded, AppKit's own
    /// implementation runs.
    unsafe extern "C-unwind" fn guarded_terminate(this: *mut AnyObject, cmd: Sel, sender: *mut AnyObject) {
        // Holding Cmd+Q down autorepeats, and a repeat that still reaches here
        // — the menu's key equivalent is handled without a key event of ours
        // being dispatched, e.g. while a menu tracks — is not another request:
        // swallowed whole, so a held key asks one question and quits nothing.
        // Only the press itself is a request. (The autorepeats that do come
        // through `sendEvent:` are dropped there, before the menu is asked.)
        if unsafe { quit_key_is_repeating(this) } {
            return;
        }
        if let Some(app) = APP.get() {
            if let Some(guard) = app.try_state::<QuitGuard>() {
                if hold(&guard, app, QuitPath::Quit) {
                    return;
                }
            }
        }
        // SAFETY: ORIGINAL holds AppKit's `-terminate:` for exactly this call
        // shape, sender included; it was installed before the swap above.
        if let Some(original) = ORIGINAL.get() {
            let original: TerminateFn = unsafe { mem::transmute::<Imp, TerminateFn>(*original) };
            unsafe { original(this, cmd, sender) };
        }
    }

    #[cfg(test)]
    mod tests {
        use super::*;
        use objc2::encode::{Encode, Encoding};
        use std::ffi::CString;

        /// `NSPoint` (a `CGPoint`), spelled out so handing AppKit one needs no
        /// AppKit or Foundation bindings.
        #[repr(C)]
        #[allow(dead_code)] // written here, read by AppKit
        struct CGPoint {
            x: f64,
            y: f64,
        }

        // SAFETY: `repr(C)` over two doubles is `CGPoint`'s layout and
        // `@encode(CGPoint)` on a 64-bit target.
        unsafe impl Encode for CGPoint {
            const ENCODING: Encoding = Encoding::Struct("CGPoint", &[Encoding::Double, Encoding::Double]);
        }

        /// An AppKit class the runtime has registered by now.
        fn class(name: &std::ffi::CStr) -> &'static AnyClass {
            AnyClass::get(name).expect("the AppKit class is registered once AppKit is loaded")
        }

        /// A key-down `NSEvent` as AppKit builds one
        /// (`+keyEventWithType:location:…`), with no dispatch and no window:
        /// what the key types is both its characters and its
        /// characters-ignoring-modifiers, and `modifiers` is the event's own
        /// modifier flags (Command, and any other the chord carries).
        unsafe fn key_event(characters: &str, repeat: bool, modifiers: usize) -> *mut AnyObject {
            let typed = CString::new(characters).expect("no NUL in a fixture");
            // SAFETY: an NSString from a valid C string, then an event from it;
            // NSEvent is registered by AppKit, which is loaded with the binary.
            unsafe {
                let string: *mut AnyObject =
                    msg_send![class(c"NSString"), stringWithUTF8String: typed.as_ptr()];
                msg_send![
                    class(c"NSEvent"),
                    keyEventWithType: KEY_DOWN,
                    location: CGPoint { x: 0.0, y: 0.0 },
                    modifierFlags: modifiers,
                    timestamp: 0.0f64,
                    windowNumber: 0isize,
                    context: std::ptr::null_mut::<AnyObject>(),
                    characters: string,
                    charactersIgnoringModifiers: string,
                    isARepeat: repeat,
                    keyCode: 12u16,
                ]
            }
        }

        /// The hook swallows a held Cmd+Q and nothing else: the autorepeat is
        /// what makes `terminate:` arrive again without the user pressing
        /// anything, and a repeating key of another kind (or Q without Command)
        /// is a press that came with a quit of its own.
        #[test]
        fn only_a_held_cmd_q_is_a_repeat() {
            // SAFETY: every event below is built by AppKit itself and only
            // read back by the predicate.
            unsafe {
                assert!(
                    repeat_of_quit_key(key_event("q", true, MODIFIER_COMMAND)),
                    "a held Cmd+Q: the answer must be one question and one quit, not one per repeat"
                );
                assert!(
                    !repeat_of_quit_key(key_event("q", false, MODIFIER_COMMAND)),
                    "the press itself is a request"
                );
                assert!(
                    !repeat_of_quit_key(key_event("a", true, MODIFIER_COMMAND)),
                    "another key autorepeating under Command"
                );
                assert!(
                    !repeat_of_quit_key(key_event("a", true, 0)),
                    "another key autorepeating without Command"
                );
                assert!(
                    !repeat_of_quit_key(key_event("q", true, 0)),
                    "q autorepeating without Command"
                );
                assert!(
                    !repeat_of_quit_key(key_event("\u{7f}", true, MODIFIER_COMMAND)),
                    "a repeating Delete under Command"
                );
                assert!(
                    repeat_of_quit_key(key_event("Q", true, MODIFIER_COMMAND)),
                    "a capital Q under Command (Caps Lock, or a layout that spells it so) is the quit key"
                );
                assert!(
                    !repeat_of_quit_key(key_event("q", true, MODIFIER_COMMAND | MODIFIER_SHIFT)),
                    "Shift+Cmd+Q quits nothing, so its repeats stay AppKit's"
                );
            }
        }

        /// A mouse-down `NSEvent` as AppKit builds one
        /// (`+mouseEventWithType:location:…`): the other kind of event that has
        /// ever reached the hook — a menu item's click, and the shape the old
        /// `-isARepeat`-first check raised on.
        unsafe fn mouse_event(command: bool) -> *mut AnyObject {
            // SAFETY: NSEvent is registered by AppKit, which is loaded with the
            // binary, and the arguments are the plain values it takes.
            unsafe {
                msg_send![
                    class(c"NSEvent"),
                    mouseEventWithType: 1usize, // NSEventTypeLeftMouseDown
                    location: CGPoint { x: 0.0, y: 0.0 },
                    modifierFlags: if command { MODIFIER_COMMAND } else { 0 },
                    timestamp: 0.0f64,
                    windowNumber: 0isize,
                    context: std::ptr::null_mut::<AnyObject>(),
                    eventNumber: 0isize,
                    clickCount: 1isize,
                    pressure: 1.0f32,
                ]
            }
        }

        /// The predicates read the event's type before anything else, and only
        /// a Cmd+Q key down is the quit key: every other event — a menu click's
        /// mouse-down with Command held above all — answers "not mine" without
        /// being asked a key-only question (AppKit raises for those, and the
        /// raise drops the quit it was called for). A chord that adds Shift,
        /// Option or Control to Command is not the quit key either: the Quit
        /// item's key equivalent is Command+"q" alone, so those chords take
        /// AppKit's own route untouched, their autorepeats included.
        #[test]
        fn nothing_but_a_cmd_q_key_down_is_the_quit_key() {
            // SAFETY: every event below is built by AppKit itself and only
            // read back by the predicates.
            unsafe {
                assert!(is_quit_key(key_event("q", false, MODIFIER_COMMAND)), "the press");
                assert!(is_quit_key(key_event("q", true, MODIFIER_COMMAND)), "its autorepeats");
                assert!(
                    is_quit_key(key_event("Q", false, MODIFIER_COMMAND)),
                    "a capital Q under Command is still the quit key"
                );
                assert!(!is_quit_key(key_event("q", false, 0)), "Q without Command");
                assert!(!is_quit_key(key_event("a", false, MODIFIER_COMMAND)), "another key under Command");
                assert!(
                    !is_quit_key(key_event("Q", false, MODIFIER_COMMAND | MODIFIER_SHIFT)),
                    "Shift+Cmd+Q is not the quit key"
                );
                assert!(
                    !is_quit_key(key_event("q", false, MODIFIER_COMMAND | MODIFIER_OPTION)),
                    "Option+Cmd+Q is not the quit key"
                );
                assert!(
                    !is_quit_key(key_event("q", false, MODIFIER_COMMAND | MODIFIER_CONTROL)),
                    "Ctrl+Cmd+Q is not the quit key"
                );
                assert!(!is_quit_key(mouse_event(true)), "a mouse event, Command held or not");
                assert!(!is_quit_key(mouse_event(false)), "a mouse event, Command held or not");
                assert!(!repeat_of_quit_key(mouse_event(true)), "and it is no repeat either");
            }
        }

        /// The one part of the hook a unit test can prove without driving the
        /// app: `terminate:` is where it is looked for on `NSApplication`, and
        /// an IMP swaps in and back. A stand-in implementation does the swap,
        /// so the test never quits anything. `install` takes the app's own
        /// (Wry) handle and swaps a method shared by the whole process, so a
        /// mock-app test cannot reach it: the install-twice guard, the
        /// fall-through to AppKit's own implementation, and whether a Cmd+Q
        /// is really held (and still quits once discarded) are the owner's Mac
        /// check's, not this test's.
        #[test]
        fn terminate_is_where_the_hook_swaps_it() {
            unsafe extern "C-unwind" fn stand_in(_: *mut AnyObject, _: Sel, _: *mut AnyObject) {}

            // SAFETY: class and method lookup only; the swap is undone before
            // the test ends, and nothing in this process sends terminate:.
            unsafe {
                let class = AnyClass::get(c"NSApplication")
                    .expect("NSApplication is registered once AppKit is loaded");
                let method = class
                    .instance_method(sel!(terminate:))
                    .expect("terminate: is declared on NSApplication");
                let original = method.implementation();
                let stand_in: Imp =
                    mem::transmute::<TerminateFn, Imp>(stand_in as TerminateFn);
                let replaced = method.set_implementation(stand_in);
                assert!(
                    std::ptr::fn_addr_eq(replaced, original),
                    "the swap returns the implementation it replaced"
                );
                let restored = method.set_implementation(original);
                assert!(
                    std::ptr::fn_addr_eq(restored, stand_in),
                    "and puts AppKit's own back"
                );
            }
        }

        /// The same for the other half of the hook: `sendEvent:` is where it is
        /// looked for on `NSApplication`, and an IMP swaps in and back. What
        /// the swap is FOR — a Cmd+Q reaching the menu before the page, on a
        /// page that never answers — is not provable here: it needs the real
        /// app, and is the owner's Mac check's (row 11), like the rest.
        #[test]
        fn send_event_is_where_the_hook_swaps_it() {
            unsafe extern "C-unwind" fn stand_in(_: *mut AnyObject, _: Sel, _: *mut AnyObject) {}

            // SAFETY: class and method lookup only; the swap is undone before
            // the test ends, and this process dispatches no event through it.
            unsafe {
                let class = AnyClass::get(c"NSApplication")
                    .expect("NSApplication is registered once AppKit is loaded");
                let method = class
                    .instance_method(sel!(sendEvent:))
                    .expect("sendEvent: is declared on NSApplication");
                let original = method.implementation();
                let stand_in: Imp =
                    mem::transmute::<SendEventFn, Imp>(stand_in as SendEventFn);
                let replaced = method.set_implementation(stand_in);
                assert!(
                    std::ptr::fn_addr_eq(replaced, original),
                    "the swap returns the implementation it replaced"
                );
                let restored = method.set_implementation(original);
                assert!(
                    std::ptr::fn_addr_eq(restored, stand_in),
                    "and puts AppKit's own back"
                );
            }
        }
    }
}
