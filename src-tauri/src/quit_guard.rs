//! The unsaved-changes guard on window close and app quit (SPM-115, SPEC §6).
//!
//! One session may hold unsaved changes, and until this module nothing held a
//! close or a quit: the window went away and the work with it. The guard is
//! two facts and one decision:
//!
//! - `dirty` — the webview's copy of the Editor's unsaved-changes flag, sent
//!   on every change (`quit_guard_set_dirty`). Rust has to know it
//!   SYNCHRONOUSLY, because the macOS quit request cannot wait for an answer
//!   (see `crate::quit_commands`): `-[NSApplication terminate:]` quits in the
//!   same call, so a guest that has to be asked first must be held before the
//!   question can even be shown.
//! - `pending` — what is waiting for the front end's answer, at most one
//!   request at a time, so a second Cmd+Q while the question is up asks
//!   nothing more and no second dialog appears.
//!
//! Tauri-free and unit-tested; `crate::quit_commands` wires it to the event
//! loop, the commands and the macOS quit hook.
//!
//! The answer that lets the request through also clears `dirty`: the user has
//! just said the changes may be discarded, so nothing is unsaved any more, and
//! a request that arrives during the teardown passes instead of asking again
//! (no close loop). A "keep editing" answer clears `pending` only, so the next
//! attempt asks again.

use std::sync::atomic::{AtomicBool, AtomicU8, Ordering};

/// What the app was asked to do: close its window, or quit altogether.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum QuitPath {
    /// The window's close request (the red button, Alt+F4, the taskbar's close).
    Close,
    /// The app's exit request: macOS's Cmd+Q, the app menu's Quit and the
    /// Dock's Quit. Windows has no separate one — closing the window quits.
    Quit,
}

impl QuitPath {
    /// The pending slot's encoding; 0 is "nothing pending".
    const fn code(self) -> u8 {
        match self {
            QuitPath::Close => 1,
            QuitPath::Quit => 2,
        }
    }

    const fn from_code(code: u8) -> Option<Self> {
        match code {
            1 => Some(QuitPath::Close),
            2 => Some(QuitPath::Quit),
            _ => None,
        }
    }
}

/// Nothing pending.
const NONE: u8 = 0;

/// What a close or quit request asks of the app (QuitGuard::begin): let it
/// through, hold it and ask the front end, or hold it because the front end is
/// already being asked about an earlier request.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Hold {
    /// Nothing is unsaved: the request goes through now.
    Through,
    /// Unsaved changes and no question up: hold it and ask.
    Ask,
    /// A question is already up: hold this one too, without asking a second
    /// one (the wiring still tells the front end about it, so a request the
    /// page never saw is repeated by the user's next press).
    AlreadyAsking,
}

/// The guard's state, shared by the event loop's close handler, the macOS quit
/// hook and the two commands. Managed once in `run()`.
pub struct QuitGuard {
    dirty: AtomicBool,
    pending: AtomicU8,
}

impl QuitGuard {
    pub const fn new() -> Self {
        Self {
            dirty: AtomicBool::new(false),
            pending: AtomicU8::new(NONE),
        }
    }

    /// The Editor's unsaved-changes flag, as the webview last reported it.
    /// Only the flag: a clean report leaves the pending slot alone, because the
    /// question may still be up in the page (a save that finishes under it) and
    /// its Discard has to perform the request the user asked for — nothing is
    /// unsaved by then, so closing or quitting is exactly what a clean app does.
    /// A request that arrives while clean passes anyway (`begin`), and a stale
    /// slot is not a dead end: once the Editor is dirty again the next request
    /// is held and re-announced, which tells a page that never saw the question
    /// to ask it.
    pub fn set_dirty(&self, dirty: bool) {
        self.dirty.store(dirty, Ordering::SeqCst);
    }

    /// Whether the Editor has unsaved changes right now.
    pub fn dirty(&self) -> bool {
        self.dirty.load(Ordering::SeqCst)
    }

    /// Hold this request for the front end's answer, or let it through.
    pub fn begin(&self, path: QuitPath) -> Hold {
        if !self.dirty() {
            // The clean app's close and quit behave exactly as they did before
            // the guard existed: at once, with nothing asked.
            return Hold::Through;
        }
        // Only the first request of a batch takes the slot; a second one (a
        // double Cmd+Q, a close while the quit question is up) is held just
        // the same — the user is already being asked — and asks no question of
        // its own, so one question is up at a time and the second request
        // cannot slip past it. The wiring repeats the announcement instead, so
        // a page that never saw the first one still gets told.
        let first = self
            .pending
            .compare_exchange(NONE, path.code(), Ordering::SeqCst, Ordering::SeqCst)
            .is_ok();
        if first {
            Hold::Ask
        } else {
            Hold::AlreadyAsking
        }
    }

    /// Whether a question is up: the request the front end is being asked about.
    pub fn pending(&self) -> Option<QuitPath> {
        QuitPath::from_code(self.pending.load(Ordering::SeqCst))
    }

    /// The front end's answer. `proceed` — Discard — returns the request to
    /// perform and clears it (nothing is unsaved any more); `stay` — Keep
    /// editing — returns None and only clears the slot, so the next attempt
    /// asks again. A stale answer (nothing pending) returns None too.
    pub fn answer(&self, proceed: bool) -> Option<QuitPath> {
        let waiting = QuitPath::from_code(self.pending.swap(NONE, Ordering::SeqCst));
        if !proceed {
            return None;
        }
        if waiting.is_some() {
            self.set_dirty(false);
        }
        waiting
    }
}

impl Default for QuitGuard {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_clean_editor_never_holds_a_request() {
        let guard = QuitGuard::new();
        assert_eq!(guard.begin(QuitPath::Close), Hold::Through, "no unsaved changes: close straight away");
        assert_eq!(guard.begin(QuitPath::Quit), Hold::Through, "no unsaved changes: quit straight away");
        assert_eq!(guard.pending(), None, "and nothing was announced");
    }

    #[test]
    fn unsaved_changes_hold_the_request_and_ask_once() {
        let guard = QuitGuard::new();
        guard.set_dirty(true);
        assert_eq!(guard.begin(QuitPath::Close), Hold::Ask, "the window's close is held and asked");
        assert_eq!(guard.pending(), Some(QuitPath::Close));
        assert_eq!(guard.begin(QuitPath::Close), Hold::AlreadyAsking, "a second close asks nothing more");
        assert_eq!(
            guard.begin(QuitPath::Quit),
            Hold::AlreadyAsking,
            "nor does a quit while the close question is up — held, not let through"
        );
        assert_eq!(guard.pending(), Some(QuitPath::Close), "the first request is the one asked about");
    }

    #[test]
    fn keep_editing_clears_the_question_and_stays_dirty() {
        let guard = QuitGuard::new();
        guard.set_dirty(true);
        assert_eq!(guard.begin(QuitPath::Quit), Hold::Ask);
        assert_eq!(guard.answer(false), None, "keep editing: nothing to perform");
        assert_eq!(guard.pending(), None);
        assert!(guard.dirty(), "the changes are still unsaved");
        assert_eq!(guard.begin(QuitPath::Quit), Hold::Ask, "and the next attempt asks again");
    }

    #[test]
    fn discard_performs_the_request_and_leaves_nothing_unsaved() {
        let guard = QuitGuard::new();
        guard.set_dirty(true);
        assert_eq!(guard.begin(QuitPath::Quit), Hold::Ask);
        assert_eq!(guard.answer(true), Some(QuitPath::Quit), "the quit the user accepted");
        assert!(!guard.dirty(), "the changes were discarded");
        assert_eq!(
            guard.begin(QuitPath::Close),
            Hold::Through,
            "so the teardown's own close passes, with no second question"
        );
    }

    #[test]
    fn a_stale_answer_performs_nothing() {
        let guard = QuitGuard::new();
        guard.set_dirty(true);
        assert_eq!(guard.answer(true), None, "no question was up");
        assert!(guard.dirty(), "and the flag it never owned is untouched");
    }

    #[test]
    fn the_flag_follows_the_editor() {
        let guard = QuitGuard::new();
        guard.set_dirty(true);
        guard.set_dirty(false);
        assert_eq!(guard.begin(QuitPath::Close), Hold::Through, "a saved session closes at once");
        guard.set_dirty(true);
        assert_eq!(guard.begin(QuitPath::Close), Hold::Ask, "an edit afterwards is guarded again");
    }

    #[test]
    fn a_save_under_the_question_still_lets_its_discard_through() {
        // The save can finish while the question is up (its dialog opens over
        // it), and the page then reports clean under the dialog. The slot is
        // kept, so the Discard the user picks next still does what it says:
        // with nothing unsaved, closing or quitting is the clean app's own
        // behaviour.
        let guard = QuitGuard::new();
        guard.set_dirty(true);
        assert_eq!(guard.begin(QuitPath::Quit), Hold::Ask);
        guard.set_dirty(false);
        assert_eq!(
            guard.pending(),
            Some(QuitPath::Quit),
            "the question is still the one being answered"
        );
        assert_eq!(guard.answer(true), Some(QuitPath::Quit), "so its Discard still quits");
        assert!(!guard.dirty());
    }

    #[test]
    fn a_lost_question_is_still_announced_once_the_editor_is_dirty_again() {
        // The page can be reloaded under the question (or the web content
        // process killed), leaving Rust holding a slot the new page never saw.
        // The clean flag that fresh page reports does not release it, so the
        // slot is stale rather than gone — but that is no dead end: while the
        // app is clean a request passes anyway, and the first edit after the
        // reload is held again and re-announced, so the new page asks.
        let guard = QuitGuard::new();
        guard.set_dirty(true);
        assert_eq!(guard.begin(QuitPath::Quit), Hold::Ask);
        guard.set_dirty(false);
        assert_eq!(guard.begin(QuitPath::Close), Hold::Through, "nothing unsaved: close straight away");
        guard.set_dirty(true);
        assert_eq!(
            guard.begin(QuitPath::Quit),
            Hold::AlreadyAsking,
            "held, not let through — and the wiring re-announces it, so a fresh page asks"
        );
    }

    #[test]
    fn the_paths_survive_the_pending_slot() {
        assert_eq!(QuitPath::from_code(QuitPath::Close.code()), Some(QuitPath::Close));
        assert_eq!(QuitPath::from_code(QuitPath::Quit.code()), Some(QuitPath::Quit));
        assert_eq!(QuitPath::from_code(NONE), None);
        assert_eq!(QuitPath::from_code(7), None);
    }
}
