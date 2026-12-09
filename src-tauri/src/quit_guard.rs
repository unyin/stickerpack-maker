//! The close/quit guard on window close and app quit (SPM-115, SPEC §6).
//!
//! One session can be lost by leaving the app, and until this module nothing
//! held a close or a quit: the window went away and the work with it. The guard
//! is three facts and one decision:
//!
//! - `guarded` — the webview's word that a close or quit must be asked about
//!   first, sent on every change (`quit_guard_set_guarded`). It covers both
//!   questions the Editor's own Close asks: unsaved changes, and a CLEAN
//!   session whose origin sticker may have been deleted from the Library since
//!   it was opened (that existence check is asynchronous and against the
//!   Library, so the page makes it when the request comes — never mirrored
//!   here). Rust has to know the flag SYNCHRONOUSLY, because the macOS quit
//!   request cannot wait for an answer (see `crate::quit_commands`):
//!   `-[NSApplication terminate:]` quits in the same call, so a request that
//!   has to be asked about must be held before the question can even be shown.
//! - `pending` — what is waiting for the front end's answer, at most one
//!   request at a time, so a second Cmd+Q while the question is up asks
//!   nothing more and no second dialog appears.
//! - `shown` — whether the page has reported that the question for the
//!   pending request is on screen (`quit_guard_shown`). It is what makes a
//!   second quit press a Discard, and nothing else: the owner's rule is that
//!   pressing Cmd+Q again under the quit's own question quits at once. Before
//!   the report a press is only another request, because a page that lost its
//!   question must be told again — never have the session quitted under it
//!   unseen. Only a freshly loaded page clears it (`quit_guard_page_loaded`):
//!   that page is the running one, and it has nothing on screen.
//!
//! Tauri-free and unit-tested; `crate::quit_commands` wires it to the event
//! loop, the commands and the macOS quit hook.
//!
//! The answer that lets the request through also clears `guarded`: the user has
//! just said the app may go (the changes discarded, or a gone origin's last
//! copy given up), so nothing is left to ask about, and a request that arrives
//! during the teardown passes instead of asking again (no close loop). A "keep
//! editing" answer clears `pending` only, so the next attempt asks again.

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
/// through, hold it and ask the front end, hold it because the front end is
/// already being asked about an earlier request, or perform it here because the
/// user pressed quit again under its own question.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Hold {
    /// Nothing to ask about: the request goes through now.
    Through,
    /// Something to ask about and no question up: hold it and ask.
    Ask,
    /// A question is already up: hold this one too, without asking a second
    /// one (the wiring still tells the front end about it, so a request the
    /// page never saw is repeated by the user's next press).
    AlreadyAsking,
    /// The user pressed quit again while the quit's own question was on
    /// screen: perform it now, exactly as Discard does — the slot is cleared
    /// and nothing is left to ask about, so there is nothing more to ask.
    Discard,
}

/// The guard's state, shared by the event loop's close handler, the macOS quit
/// hook and the commands. Managed once in `run()`.
pub struct QuitGuard {
    guarded: AtomicBool,
    pending: AtomicU8,
    shown: AtomicBool,
}

impl QuitGuard {
    pub const fn new() -> Self {
        Self {
            guarded: AtomicBool::new(false),
            pending: AtomicU8::new(NONE),
            shown: AtomicBool::new(false),
        }
    }

    /// The webview's word on whether a close or quit must be asked about:
    /// unsaved changes, or a clean session that edits an origin sticker which
    /// may have been deleted since. The page decides, because the second half
    /// needs the Library; here it is one flag.
    ///
    /// Nothing else: the flag can change under a question that is still on
    /// screen (a save finishing above it, the undo after that save), and the
    /// question keeps the answer the user is about to give, so neither the slot
    /// nor the mark goes with it — a save that lands under the dialog leaves
    /// its Discard performing the request the user asked for (nothing is left
    /// to ask about by then, so closing or quitting is exactly what a guardless
    /// app does), and an edit after it leaves the second press a Discard.
    ///
    /// A stale slot is not a dead end either: while the app has nothing to be
    /// asked about a request passes anyway (`begin`), and once it is guarded
    /// again the next request is held and re-announced, which tells a page that
    /// never saw the question to ask it.
    pub fn set_guarded(&self, guarded: bool) {
        self.guarded.store(guarded, Ordering::SeqCst);
    }

    /// A freshly loaded page is reporting in: whatever mark the page it
    /// replaced left is void, because this page has nothing on screen yet. It
    /// is the one report that speaks for a page rather than for the flag, so it
    /// is what a reload under the question needs — the next press is held and
    /// re-announced (asking again) instead of quitting a session nobody was
    /// asked about. A flag report is not this: the same page keeps its question
    /// up while the flag changes under it.
    pub fn page_loaded(&self) {
        self.shown.store(false, Ordering::SeqCst);
    }

    /// Whether a close or quit must be asked about right now.
    pub fn guarded(&self) -> bool {
        self.guarded.load(Ordering::SeqCst)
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

    /// What to do with a close or quit request: hold it and ask the front end,
    /// hold it because the front end is already being asked, let it through
    /// (there is nothing to ask about), or — a quit under its own question that
    /// the page reported on screen — perform it here, as Discard performs it.
    pub fn begin(&self, path: QuitPath) -> Hold {
        if !self.guarded() {
            // A session with nothing to ask about — nothing unsaved, and no
            // origin sticker to lose — closes and quits exactly as it did
            // before the guard existed: at once, with nothing asked.
            return Hold::Through;
        }
        // At most one request is asked about. A second one is held — never let
        // through — and the wiring repeats the announcement instead, so a page
        // that never saw the first one is still told; a quit that joins a held
        // close takes the slot over, because a quit ends everything the close
        // would; and a quit pressed again under its own question, once the page
        // has said that question is on screen, is the user's Discard.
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
    /// perform and clears it (nothing is left to ask about); `stay` — Keep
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
            self.set_guarded(false);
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
    fn nothing_to_ask_about_never_holds_a_request() {
        let guard = QuitGuard::new();
        assert_eq!(guard.begin(QuitPath::Close), Hold::Through, "nothing to ask about: close straight away");
        assert_eq!(guard.begin(QuitPath::Quit), Hold::Through, "nothing to ask about: quit straight away");
        assert_eq!(guard.pending(), None, "and nothing was announced");
    }

    #[test]
    fn a_guarded_session_holds_the_request_and_asks_once() {
        let guard = QuitGuard::new();
        guard.set_guarded(true);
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
    fn keep_editing_clears_the_question_and_stays_guarded() {
        let guard = QuitGuard::new();
        guard.set_guarded(true);
        assert_eq!(guard.begin(QuitPath::Quit), Hold::Ask);
        assert_eq!(guard.answer(false), None, "keep editing: nothing to perform");
        assert_eq!(guard.pending(), None);
        assert!(guard.guarded(), "there is still something to ask about");
        assert_eq!(guard.begin(QuitPath::Quit), Hold::Ask, "and the next attempt asks again");
    }

    #[test]
    fn discard_performs_the_request_and_leaves_nothing_to_ask_about() {
        let guard = QuitGuard::new();
        guard.set_guarded(true);
        assert_eq!(guard.begin(QuitPath::Quit), Hold::Ask);
        assert_eq!(guard.answer(true), Some(QuitPath::Quit), "the quit the user accepted");
        assert!(!guard.guarded(), "the user let the app go");
        assert_eq!(
            guard.begin(QuitPath::Close),
            Hold::Through,
            "so the teardown's own close passes, with no second question"
        );
    }

    #[test]
    fn a_stale_answer_performs_nothing() {
        let guard = QuitGuard::new();
        guard.set_guarded(true);
        assert_eq!(guard.answer(true), None, "no question was up");
        assert!(guard.guarded(), "and the flag it never owned is untouched");
    }

    #[test]
    fn the_flag_follows_the_editor() {
        let guard = QuitGuard::new();
        guard.set_guarded(true);
        guard.set_guarded(false);
        assert_eq!(guard.begin(QuitPath::Close), Hold::Through, "nothing to ask about: close at once");
        guard.set_guarded(true);
        assert_eq!(guard.begin(QuitPath::Close), Hold::Ask, "guarded again: asked again");
    }

    #[test]
    fn a_save_under_the_question_still_lets_its_discard_through() {
        // The save can finish while the question is up (its dialog opens over
        // it), and the page then reports its new flag under the dialog. The
        // slot is kept, so the Discard the user picks next still does what it
        // says: with nothing left to ask about, closing or quitting is the
        // unguarded app's own behaviour.
        let guard = QuitGuard::new();
        guard.set_guarded(true);
        assert_eq!(guard.begin(QuitPath::Quit), Hold::Ask);
        guard.set_guarded(false);
        assert_eq!(
            guard.pending(),
            Some(QuitPath::Quit),
            "the question is still the one being answered"
        );
        assert_eq!(guard.answer(true), Some(QuitPath::Quit), "so its Discard still quits");
        assert!(!guard.guarded());
    }

    #[test]
    fn a_lost_question_is_still_announced_once_the_editor_is_guarded_again() {
        // The page can be reloaded under the question (or the web content
        // process killed), leaving Rust holding a slot the new page never saw.
        // The flag that fresh page reports does not release it, so the slot is
        // stale rather than gone — but that is no dead end: with nothing to ask
        // about a request passes anyway, and the first edit after the reload is
        // held again and re-announced, so the new page asks.
        let guard = QuitGuard::new();
        guard.set_guarded(true);
        assert_eq!(guard.begin(QuitPath::Quit), Hold::Ask);
        guard.set_guarded(false);
        assert_eq!(guard.begin(QuitPath::Close), Hold::Through, "nothing to ask about: close straight away");
        guard.set_guarded(true);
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
        guard.set_guarded(true);
        assert_eq!(guard.begin(QuitPath::Quit), Hold::Ask, "the first press asks");
        assert_eq!(
            guard.begin(QuitPath::Quit),
            Hold::AlreadyAsking,
            "before the page reports the question on screen, a press just re-announces it"
        );
        guard.set_shown();
        assert_eq!(guard.begin(QuitPath::Quit), Hold::Discard, "now the second press quits");
        assert!(!guard.guarded(), "as Discard does: nothing is left to ask about");
        assert_eq!(guard.pending(), None, "and the slot is clear");
        assert_eq!(guard.begin(QuitPath::Close), Hold::Through, "so the teardown's own close passes");
    }

    #[test]
    fn a_quit_under_the_closes_question_is_the_first_press() {
        // The red button's question is up and Cmd+Q arrives: one quit is
        // joining it, not a second press — held, and the slot taken over, so
        // the answer's exit closes the window too. The next press discards.
        let guard = QuitGuard::new();
        guard.set_guarded(true);
        assert_eq!(guard.begin(QuitPath::Close), Hold::Ask);
        guard.set_shown();
        assert_eq!(
            guard.begin(QuitPath::Quit),
            Hold::AlreadyAsking,
            "the first quit press under a close's question asks nothing newer"
        );
        assert_eq!(guard.pending(), Some(QuitPath::Quit), "and the question on screen now ends in a quit");
        assert_eq!(guard.begin(QuitPath::Quit), Hold::Discard, "so the press after it quits");
        assert!(!guard.guarded());
    }

    #[test]
    fn a_second_close_under_the_question_is_held() {
        // A close is not upgraded and never discarded: the red button pressed
        // again under the question changes nothing (it is not a way to quit).
        let guard = QuitGuard::new();
        guard.set_guarded(true);
        assert_eq!(guard.begin(QuitPath::Close), Hold::Ask);
        guard.set_shown();
        assert_eq!(guard.begin(QuitPath::Close), Hold::AlreadyAsking);
        assert_eq!(guard.pending(), Some(QuitPath::Close), "the same close is still the one asked about");
        assert!(guard.shown(), "and its question is still on screen");
    }

    #[test]
    fn the_shown_mark_lives_with_the_slot() {
        let guard = QuitGuard::new();
        guard.set_guarded(true);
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
    fn a_page_loaded_report_clears_the_mark_so_a_lost_question_is_asked_again() {
        // The page can reload under the question; the fresh page reports in at
        // boot with nothing on screen, and the mark of the page that is gone
        // must not survive it — the next quit press has to be asked, not
        // quitted unseen.
        let guard = QuitGuard::new();
        guard.set_guarded(true);
        assert_eq!(guard.begin(QuitPath::Quit), Hold::Ask);
        guard.set_shown();
        assert!(guard.shown());
        guard.page_loaded();
        assert!(!guard.shown(), "the reloaded page showed nothing");
        assert_eq!(
            guard.begin(QuitPath::Quit),
            Hold::AlreadyAsking,
            "held and re-announced, so the new page asks — never discarded unseen"
        );
    }

    #[test]
    fn a_save_and_an_edit_under_the_question_keep_its_second_press() {
        // The flag can change under a question that never left the screen
        // (Cmd+S, then Cmd+Z, with the dialog still up). The question is the
        // same one, so its second press stays its Discard: only a freshly
        // loaded page clears the mark, never a flag report.
        let guard = QuitGuard::new();
        guard.set_guarded(true);
        assert_eq!(guard.begin(QuitPath::Quit), Hold::Ask);
        guard.set_shown();
        guard.set_guarded(false);
        assert!(guard.shown(), "a save under the question keeps it on screen");
        guard.set_guarded(true);
        assert!(guard.shown(), "and so does the edit after it");
        assert_eq!(guard.begin(QuitPath::Quit), Hold::Discard, "the second press still quits");
        assert!(!guard.guarded());
        assert_eq!(guard.pending(), None);
    }

    #[test]
    fn the_paths_survive_the_pending_slot() {
        assert_eq!(QuitPath::from_code(QuitPath::Close.code()), Some(QuitPath::Close));
        assert_eq!(QuitPath::from_code(QuitPath::Quit.code()), Some(QuitPath::Quit));
        assert_eq!(QuitPath::from_code(NONE), None);
        assert_eq!(QuitPath::from_code(7), None);
    }
}
