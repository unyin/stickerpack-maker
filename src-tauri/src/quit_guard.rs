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
//! - `shown` — whether the page has reported that the question for the
//!   pending request is on screen (`quit_guard_shown`). It is what makes a
//!   second quit press a Discard, and nothing else: the owner's rule is that
//!   pressing Cmd+Q again under the quit's own question quits at once. Before
//!   the report a press is only another request, because a page that lost its
//!   question must be told again — never have the session quitted under it
//!   unseen.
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
    /// The user pressed quit again while the quit's own question was on
    /// screen: perform it now, exactly as Discard does — the slot is cleared
    /// and nothing is unsaved any more, so there is nothing left to ask.
    Discard,
}

/// The guard's state, shared by the event loop's close handler, the macOS quit
/// hook and the two commands. Managed once in `run()`.
pub struct QuitGuard {
    dirty: AtomicBool,
    pending: AtomicU8,
    shown: AtomicBool,
}

impl QuitGuard {
    pub const fn new() -> Self {
        Self {
            dirty: AtomicBool::new(false),
            pending: AtomicU8::new(NONE),
            shown: AtomicBool::new(false),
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
    ///
    /// The shown mark goes with every report, because a report is the running
    /// page's own word and the mark was the last page's: a page that reloaded
    /// under the question reports its flag with nothing on screen, and the
    /// press after it must ask again rather than quit unseen. A save under the
    /// question clears the mark too, which costs nothing — the session it
    /// leaves is clean, so the next quit passes wherever the mark stands.
    pub fn set_dirty(&self, dirty: bool) {
        self.dirty.store(dirty, Ordering::SeqCst);
        self.shown.store(false, Ordering::SeqCst);
    }

    /// Whether the Editor has unsaved changes right now.
    pub fn dirty(&self) -> bool {
        self.dirty.load(Ordering::SeqCst)
    }

    /// The page's report that the question for the pending request is on
    /// screen. Only then can a second quit press mean Discard. Nothing
    /// waiting, nothing shown: the mark describes the slot, so a report that
    /// lands after the slot cleared sets nothing.
    pub fn set_shown(&self) {
        if self.pending().is_some() {
            self.shown.store(true, Ordering::SeqCst);
        }
    }

    /// Whether the pending request's question is on screen.
    pub fn shown(&self) -> bool {
        self.shown.load(Ordering::SeqCst)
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
        match self.pending() {
            None => {
                // One request takes the slot, even if two arrive together.
                let taken = self
                    .pending
                    .compare_exchange(NONE, path.code(), Ordering::SeqCst, Ordering::SeqCst)
                    .is_ok();
                if !taken {
                    return Hold::AlreadyAsking;
                }
                self.shown.store(false, Ordering::SeqCst);
                Hold::Ask
            }
            // A quit joining a held close's question is the FIRST quit press,
            // and it takes the slot over: a quit ends everything a close would
            // (the accepted answer exits, window and all), so the question on
            // screen now ends in a quit, and the press after it discards.
            Some(QuitPath::Close) if path == QuitPath::Quit => {
                self.pending.store(QuitPath::Quit.code(), Ordering::SeqCst);
                Hold::AlreadyAsking
            }
            // The owner's second press (2026-12-09): the quit's own question is
            // on screen and the user asks to quit again — that is Discard, at
            // once (the answer clears the slot and the flag, so the teardown's
            // own close passes and nothing asks a second time).
            Some(QuitPath::Quit) if path == QuitPath::Quit && self.shown() => {
                self.answer(true);
                Hold::Discard
            }
            Some(_) => Hold::AlreadyAsking,
        }
    }

    /// Whether a question is up: the request the front end is being asked about.
    pub fn pending(&self) -> Option<QuitPath> {
        QuitPath::from_code(self.pending.load(Ordering::SeqCst))
    }

    /// The front end's answer. `proceed` — Discard — returns the request to
    /// perform and clears it (nothing is unsaved any more); `stay` — Keep
    /// editing — returns None and only clears the slot, so the next attempt
    /// asks again. A stale answer (nothing pending) returns None too. Either
    /// way the slot is gone, so the question it was asking about is not on
    /// screen any more, and its shown mark goes with it.
    pub fn answer(&self, proceed: bool) -> Option<QuitPath> {
        let waiting = QuitPath::from_code(self.pending.swap(NONE, Ordering::SeqCst));
        self.shown.store(false, Ordering::SeqCst);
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
        assert_eq!(
            guard.pending(),
            Some(QuitPath::Quit),
            "and that quit takes the question over: what it ends in is a quit"
        );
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
    fn a_second_quit_under_the_question_quits() {
        // The owner's rule (2026-12-09): the quit's question is up and Cmd+Q
        // comes again — Discard, at once, with nothing more asked.
        let guard = QuitGuard::new();
        guard.set_dirty(true);
        assert_eq!(guard.begin(QuitPath::Quit), Hold::Ask, "the first press asks");
        assert_eq!(
            guard.begin(QuitPath::Quit),
            Hold::AlreadyAsking,
            "before the page reports the question on screen, a press just re-announces it"
        );
        guard.set_shown();
        assert_eq!(guard.begin(QuitPath::Quit), Hold::Discard, "now the second press quits");
        assert!(!guard.dirty(), "as Discard does: nothing is unsaved any more");
        assert_eq!(guard.pending(), None, "and the slot is clear");
        assert_eq!(guard.begin(QuitPath::Close), Hold::Through, "so the teardown's own close passes");
    }

    #[test]
    fn a_quit_under_the_closes_question_is_the_first_press() {
        // The red button's question is up and Cmd+Q arrives: one quit is
        // joining it, not a second press — held, and the slot taken over, so
        // the answer's exit closes the window too. The next press discards.
        let guard = QuitGuard::new();
        guard.set_dirty(true);
        assert_eq!(guard.begin(QuitPath::Close), Hold::Ask);
        guard.set_shown();
        assert_eq!(
            guard.begin(QuitPath::Quit),
            Hold::AlreadyAsking,
            "the first quit press under a close's question asks nothing newer"
        );
        assert_eq!(guard.pending(), Some(QuitPath::Quit), "and the question on screen now ends in a quit");
        assert_eq!(guard.begin(QuitPath::Quit), Hold::Discard, "so the press after it quits");
        assert!(!guard.dirty());
    }

    #[test]
    fn a_second_close_under_the_question_is_held() {
        // A close is not upgraded and never discarded: the red button pressed
        // again under the question changes nothing (it is not a way to quit).
        let guard = QuitGuard::new();
        guard.set_dirty(true);
        assert_eq!(guard.begin(QuitPath::Close), Hold::Ask);
        guard.set_shown();
        assert_eq!(guard.begin(QuitPath::Close), Hold::AlreadyAsking);
        assert_eq!(guard.pending(), Some(QuitPath::Close), "the same close is still the one asked about");
        assert!(guard.shown(), "and its question is still on screen");
    }

    #[test]
    fn the_shown_mark_lives_with_the_slot() {
        let guard = QuitGuard::new();
        guard.set_dirty(true);
        guard.set_shown();
        assert!(!guard.shown(), "nothing is waiting, so nothing can be shown");
        assert_eq!(guard.begin(QuitPath::Quit), Hold::Ask);
        guard.set_shown();
        assert_eq!(guard.answer(false), None, "keep editing");
        assert_eq!(guard.pending(), None);
        assert!(!guard.shown(), "its question is gone with it");
        assert_eq!(guard.begin(QuitPath::Quit), Hold::Ask, "the next press asks again");
        assert_eq!(
            guard.begin(QuitPath::Quit),
            Hold::AlreadyAsking,
            "and is not a discard: the question it asks has not been shown yet"
        );
    }

    #[test]
    fn a_page_that_reports_its_flag_again_has_nothing_on_screen() {
        // The page can reload under the question; the fresh page reports the
        // flag it starts from, and the mark of the page that is gone must not
        // survive it — the next quit press has to be asked, not quitted unseen.
        let guard = QuitGuard::new();
        guard.set_dirty(true);
        assert_eq!(guard.begin(QuitPath::Quit), Hold::Ask);
        guard.set_shown();
        guard.set_dirty(false);
        assert!(!guard.shown(), "the reloaded page showed nothing");
        guard.set_dirty(true);
        assert_eq!(
            guard.begin(QuitPath::Quit),
            Hold::AlreadyAsking,
            "held and re-announced, so the new page asks — never discarded unseen"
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
