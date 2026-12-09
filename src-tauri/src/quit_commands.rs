//! The unsaved-changes guard's Tauri wiring (SPM-115, SPEC §6): hold a window
//! close or an app quit while the Editor has unsaved changes, ask the front end
//! through the `spm://quit-requested` event, and perform the request when the
//! user discards. The decision itself is `crate::quit_guard` (Tauri-free,
//! unit-tested); this module is the three places the app can be asked to go.
//!
//! Which events each path sends, from the tauri 2.12.7 / tao 0.37.3 source
//! these builds link (verified, not assumed):
//!
//! - **The red close button (macOS)** — `-[NSWindowDelegate windowShouldClose:]`
//!   (tao `platform_impl/macos/window_delegate.rs`) emits tao's
//!   `WindowEvent::CloseRequested` and returns `false`, so AppKit never closes
//!   the window itself: the guard's `prevent_close` is what keeps it open.
//! - **The red X, Alt+F4, the taskbar's Close (Windows)** — `WM_CLOSE` (tao
//!   `platform_impl/windows/event_loop.rs`) emits the same
//!   `WindowEvent::CloseRequested` and returns 0 instead of calling
//!   `DefWindowProc`. One event, three ways in; the same code guards them.
//! - **Cmd+Q, the app menu's Quit, the Dock's Quit (macOS)** — all three send
//!   `-[NSApplication terminate:]` (the menu's Quit item is muda's
//!   `PredefinedMenuItem::Quit`, `sel!(terminate:)`, and the Dock's item is
//!   AppKit's own). tao implements no `applicationShouldTerminate:`, so AppKit
//!   terminates at once: `applicationWillTerminate:` (tao `app_delegate.rs`)
//!   calls `AppState::exit()`, which emits `Event::LoopDestroyed` — and
//!   `tauri-runtime-wry` turns THAT into `RunEvent::Exit`, not
//!   `ExitRequested`. **`RunEvent::ExitRequested` never fires for a macOS
//!   quit**, so it cannot guard it; `terminate:` is the only place a macOS
//!   quit can be held, and the hook below is that place.
//! - **Nothing else quits the app.** `ExitRequested` is emitted when the last
//!   window is destroyed (a guarded close that the user accepted) and by
//!   `app.exit()` (our own answer), so it needs no guard of its own.
//!
//! Holding `terminate:` means the answer arrives later, from the webview: the
//! user's Discard runs `quit_guard_answer`, whose quit path calls
//! `AppHandle::exit(0)` — the same shutdown, from the app rather than from
//! AppKit. A "keep editing" answer does nothing, so the app stays open with
//! the session untouched.

use crate::quit_guard::{Hold, QuitGuard, QuitPath};
use tauri::{AppHandle, Emitter, Manager};

/// The event that tells the front end a close or quit is waiting for its
/// answer (src/quit-guard.ts listens for it).
pub const QUIT_REQUESTED_EVENT: &str = "spm://quit-requested";

/// The one window (tauri.conf.json); the close request and the close the
/// answer performs are its own.
const MAIN_WINDOW: &str = "main";

/// What the front end is told: which request is waiting.
#[derive(Clone, serde::Serialize)]
struct QuitRequested {
    /// `close` or `quit` (QuitPath::name).
    path: &'static str,
}

/// Hold `path` for the front end's answer, or let it through: false only when
/// the Editor has nothing unsaved (the app closes and quits as it always did).
/// A request that arrives while the front end is already being asked about
/// another one is held as well — never let through — but asks nothing more.
fn hold(guard: &QuitGuard, app: &AppHandle, path: QuitPath) -> bool {
    match guard.begin(path) {
        Hold::Through => false,
        Hold::Ask => {
            let _ = app.emit(QUIT_REQUESTED_EVENT, QuitRequested { path: path.name() });
            true
        }
        Hold::AlreadyAsking => true,
    }
}

/// The window event the app's builder hook routes here: a close request with
/// unsaved changes is held, and the window stays open until the front end
/// answers. Every other event is none of the guard's business.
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

/// The Editor's unsaved-changes flag, sent by the webview whenever it changes
/// (src/quit-guard.ts): the Rust side must know it synchronously, because a
/// macOS quit cannot wait for an answer (see the module docs).
#[tauri::command]
pub fn quit_guard_set_dirty(guard: tauri::State<'_, QuitGuard>, dirty: bool) {
    guard.set_dirty(dirty);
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

/// Hold a macOS quit (Cmd+Q, the app menu's Quit, the Dock's Quit) before
/// AppKit terminates the app, and let it through again once the user answered
/// Discard. Called once from `run()`'s setup, after the window exists.
#[cfg(target_os = "macos")]
pub fn install_quit_hook(app: &AppHandle) {
    macos::install(app);
}

/// The `-[NSApplication terminate:]` hook. Nothing calls it on any other
/// platform: Windows needs none (a Windows quit is its window's close).
#[cfg(target_os = "macos")]
mod macos {
    use super::*;
    use objc2::runtime::{AnyClass, AnyObject, Imp, Sel};
    use objc2::sel;
    use std::mem;
    use std::sync::OnceLock;

    /// The signature AppKit sends: `- (void)terminate:(nullable id)sender`.
    type TerminateFn = unsafe extern "C-unwind" fn(*mut AnyObject, Sel);

    /// The app handle the hook answers through, set before the swap.
    static APP: OnceLock<AppHandle> = OnceLock::new();
    /// AppKit's own `terminate:`, to call when the request is let through.
    static ORIGINAL: OnceLock<Imp> = OnceLock::new();

    pub fn install(app: &AppHandle) {
        let _ = APP.set(app.clone());
        // SAFETY: NSApplication is registered (the window exists at setup
        // time), `terminate:` is declared on NSApplication itself (AppKit's
        // NSApplication.h), and `guarded_terminate` reproduces the method's
        // signature and keeps AppKit's own implementation in ORIGINAL, so the
        // swap changes WHEN the quit happens, never what it does.
        unsafe {
            let Some(class) = AnyClass::get(c"NSApplication") else {
                return;
            };
            let Some(method) = class.instance_method(sel!(terminate:)) else {
                return;
            };
            let original = method.implementation();
            if ORIGINAL.set(original).is_err() {
                return; // installed already: one swap per run
            }
            let guarded: Imp = mem::transmute::<TerminateFn, Imp>(guarded_terminate);
            method.set_implementation(guarded);
        }
    }

    /// AppKit's `terminate:` replaced: with unsaved changes the quit is held
    /// (the front end is asked, and the app stays open meanwhile); otherwise,
    /// and once the user discarded, AppKit's own implementation runs.
    unsafe extern "C-unwind" fn guarded_terminate(this: *mut AnyObject, cmd: Sel) {
        if let Some(app) = APP.get() {
            if let Some(guard) = app.try_state::<QuitGuard>() {
                if hold(&guard, app, QuitPath::Quit) {
                    return;
                }
            }
        }
        // SAFETY: ORIGINAL holds AppKit's `-terminate:` for exactly this call
        // shape; it was installed before the swap above.
        if let Some(original) = ORIGINAL.get() {
            let original: TerminateFn = unsafe { mem::transmute::<Imp, TerminateFn>(*original) };
            unsafe { original(this, cmd) };
        }
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        /// The one part of the hook a unit test can prove: `terminate:` is
        /// where it is looked for, and an IMP swaps in and back. A stand-in
        /// implementation does the swap, so the test never quits anything;
        /// that a real Cmd+Q is held, and still quits once discarded, is the
        /// owner's Mac check's to judge (.agent-notes/SPM-115.md).
        #[test]
        fn terminate_is_where_the_hook_swaps_it() {
            unsafe extern "C-unwind" fn stand_in(_: *mut AnyObject, _: Sel) {}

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
    }
}
