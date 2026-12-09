//! The close/quit guard on window close and app quit (SPM-115, SPEC §6).
//!
//! One session can be lost by leaving the app, and until this module nothing
//! held a close or a quit: the window went away and the work with it. The guard
//! is three facts and one decision, plus one clock:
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
//!   second close or a second quit a Discard: the owner's rule (2026-12-09) is
//!   that pressing again under the question performs the held request exactly
//!   as Discard does, whichever of the two questions it is asking. Before the
//!   report a press is only another request, because a page that lost its
//!   question must be told again — never have the session quitted under it
//!   unseen — until `SHOWN_GRACE` has passed since the request was held
//!   (`held_at`): a page that froze or never rendered cannot report, and the
//!   window controls alone must still let the owner close the app, without
//!   Force Quit (owner 2026-12-09). A freshly loaded page drops a held request
//!   altogether (`quit_guard_page_loaded`): the page that could answer it is
//!   gone, and the new one was never told to ask, so the next guarded press
//!   takes a fresh slot and is announced to the page that is running now.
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
use std::sync::Mutex;
use std::time::{Duration, Instant};

/// How long a held request waits for the page's report that its question is on
/// screen before a second press may discard it anyway (owner 2026-12-09). A
/// page that froze or never rendered cannot report, and the window's own
/// controls are then all the owner has: without this, the app could only be
/// left with Force Quit. 2 s is far longer than a page needs to paint the
/// question (the dialog's own open animation is 100 ms) and shorter than
/// anyone would wait on a broken one.
pub const SHOWN_GRACE: Duration = Duration::from_secs(2);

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
/// already being asked about an earlier request, or perform it here because
/// the user pressed again under the question that request raised.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Hold {
    /// Nothing to ask about: the request goes through now.
    Through,
    /// Something to ask about and no question up: hold it and ask.
    Ask,
    /// A question is already up but not yet discarded by a press: hold this one
    /// too, without asking a second one (the wiring still tells the front end
    /// about it, so a request the page never saw is repeated by the user's next
    /// press).
    AlreadyAsking,
    /// The user pressed a close or quit again while the question for the held
    /// request was on screen (or unreported for `SHOWN_GRACE`): perform the
    /// held request now, exactly as Discard does — the slot is cleared and
    /// nothing is left to ask about, so there is nothing more to ask. The path
    /// is the one that was held, which need not be the one just pressed.
    Discard(QuitPath),
}

/// The guard's state, shared by the event loop's close handler, the macOS quit
/// hook and the commands. Managed once in `run()`.
pub struct QuitGuard {
    guarded: AtomicBool,
    pending: AtomicU8,
    shown: AtomicBool,
    /// When the pending slot was taken: the clock `SHOWN_GRACE` runs on. An
    /// `Instant` is not an atomic, so this one fact is behind a mutex — every
    /// caller runs on the main thread, and the critical section is a copy.
    held_at: Mutex<Option<Instant>>,
}

impl QuitGuard {
    pub const fn new() -> Self {
        Self {
            guarded: AtomicBool::new(false),
            pending: AtomicU8::new(NONE),
            shown: AtomicBool::new(false),
            held_at: Mutex::new(None),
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
    /// A page that went away leaves no stale slot either: it is dropped by the
    /// new page's boot report (`page_loaded`), and while the app has nothing to
    /// be asked about a request passes anyway (`begin`), so the next request
    /// once it is guarded again takes a fresh slot and is announced.
    pub fn set_guarded(&self, guarded: bool) {
        self.guarded.store(guarded, Ordering::SeqCst);
    }

    /// A freshly loaded page is reporting in: whatever the page it replaced was
    /// asked is void, because this page has nothing on screen and was never
    /// told to show anything. So a held request is dropped whole — the slot,
    /// its shown mark and its clock — and the next guarded press takes a fresh
    /// slot and is announced to the page that is running now. Keeping the slot
    /// would leave the new page holding a question it never received, which the
    /// grace would then let a press discard unseen; re-announcing it here would
    /// be worse, because a page with no session yet answers `proceed` at once
    /// and the app would quit during boot. A flag report is not this: the same
    /// page keeps its question up while the flag changes under it.
    pub fn page_loaded(&self) {
        self.pending.store(NONE, Ordering::SeqCst);
        self.shown.store(false, Ordering::SeqCst);
        if let Ok(mut at) = self.held_at.lock() {
            *at = None;
        }
    }

    /// Whether a close or quit must be asked about right now.
    pub fn guarded(&self) -> bool {
        self.guarded.load(Ordering::SeqCst)
    }

    /// The page's report that the question for the pending request is on
    /// screen. Only then can a second press mean Discard. Nothing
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
    /// (there is nothing to ask about), or — a press under the question the
    /// held request raised — perform that request here, as Discard performs it.
    /// `now` is the caller's clock, so a unit test needs no sleeping.
    pub fn begin(&self, path: QuitPath, now: Instant) -> Hold {
        if !self.guarded() {
            // A session with nothing to ask about — nothing unsaved, and no
            // origin sticker to lose — closes and quits exactly as it did
            // before the guard existed: at once, with nothing asked.
            return Hold::Through;
        }
        // At most one request is asked about. A press that repeats it under the
        // question is the user's Discard once the page has reported that
        // question on screen — or once `SHOWN_GRACE` has passed without that
        // report, because a page that cannot paint the question would otherwise
        // leave no way to close the app. Before either, that press is held —
        // never let through — and the wiring repeats the announcement instead,
        // so a page that never saw the first one is still told.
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
                self.hold_from(now);
                Hold::Ask
            }
            // The owner's second press (2026-12-09): the question that request
            // raised is on screen, and the user pressed a close or a quit again
            // — that is Discard, at once, for the request that was held (the
            // answer clears the slot and the flag, so the teardown's own close
            // passes and nothing asks a second time). A close counts like a
            // quit: with the question unanswerable, the window controls must
            // still end the app.
            Some(held) if self.discardable(now) => {
                self.answer(true);
                Hold::Discard(held)
            }
            // A quit joining a held close's question is the FIRST quit press,
            // and it takes the slot over: a quit ends everything a close would
            // (the accepted answer exits, window and all), so the question on
            // screen now ends in a quit, and the press after it discards.
            Some(QuitPath::Close) if path == QuitPath::Quit => {
                self.pending.store(QuitPath::Quit.code(), Ordering::SeqCst);
                Hold::AlreadyAsking
            }
            Some(_) => Hold::AlreadyAsking,
        }
    }

    /// Whether a press may discard the pending request: the page has said its
    /// question is on screen, or it has had `SHOWN_GRACE` to say so and has not.
    fn discardable(&self, now: Instant) -> bool {
        self.shown() || self.held_for(now) >= SHOWN_GRACE
    }

    /// How long the pending request has been waiting for its question to be
    /// reported. No clock (nothing held, or a poisoned mutex) reads as no time
    /// at all: never discard on a guess.
    fn held_for(&self, now: Instant) -> Duration {
        self.held_at
            .lock()
            .ok()
            .and_then(|at| *at)
            .map_or(Duration::ZERO, |at| now.saturating_duration_since(at))
    }

    /// Start the grace's clock at `now`.
    fn hold_from(&self, now: Instant) {
        if let Ok(mut at) = self.held_at.lock() {
            *at = Some(now);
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
    /// screen any more, and its shown mark and its clock go with it.
    pub fn answer(&self, proceed: bool) -> Option<QuitPath> {
        let waiting = QuitPath::from_code(self.pending.swap(NONE, Ordering::SeqCst));
        self.shown.store(false, Ordering::SeqCst);
        if let Ok(mut at) = self.held_at.lock() {
            *at = None;
        }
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

    /// The tests' clock: a request held at `base` is pressed again at a chosen
    /// offset from it, so nothing sleeps. `SHOWN_GRACE` is 2 s, and the tests
    /// step either side of it by a millisecond.
    fn after(base: Instant, millis: u64) -> Instant {
        base + Duration::from_millis(millis)
    }

    #[test]
    fn nothing_to_ask_about_never_holds_a_request() {
        let guard = QuitGuard::new();
        let t = Instant::now();
        assert_eq!(
            guard.begin(QuitPath::Close, t),
            Hold::Through,
            "nothing to ask about: close straight away"
        );
        assert_eq!(
            guard.begin(QuitPath::Quit, t),
            Hold::Through,
            "nothing to ask about: quit straight away"
        );
        assert_eq!(guard.pending(), None, "and nothing was announced");
    }

    #[test]
    fn a_guarded_session_holds_the_request_and_asks_once() {
        let guard = QuitGuard::new();
        let t = Instant::now();
        guard.set_guarded(true);
        assert_eq!(guard.begin(QuitPath::Close, t), Hold::Ask, "the window's close is held and asked");
        assert_eq!(guard.pending(), Some(QuitPath::Close));
        assert_eq!(
            guard.begin(QuitPath::Close, after(t, 10)),
            Hold::AlreadyAsking,
            "a second close asks nothing more"
        );
        assert_eq!(
            guard.begin(QuitPath::Quit, after(t, 20)),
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
        let t = Instant::now();
        guard.set_guarded(true);
        assert_eq!(guard.begin(QuitPath::Quit, t), Hold::Ask);
        assert_eq!(guard.answer(false), None, "keep editing: nothing to perform");
        assert_eq!(guard.pending(), None);
        assert!(guard.guarded(), "there is still something to ask about");
        assert_eq!(
            guard.begin(QuitPath::Quit, after(t, 100)),
            Hold::Ask,
            "and the next attempt asks again"
        );
    }

    #[test]
    fn discard_performs_the_request_and_leaves_nothing_to_ask_about() {
        let guard = QuitGuard::new();
        let t = Instant::now();
        guard.set_guarded(true);
        assert_eq!(guard.begin(QuitPath::Quit, t), Hold::Ask);
        assert_eq!(guard.answer(true), Some(QuitPath::Quit), "the quit the user accepted");
        assert!(!guard.guarded(), "the user let the app go");
        assert_eq!(
            guard.begin(QuitPath::Close, after(t, 10)),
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
        let t = Instant::now();
        guard.set_guarded(true);
        guard.set_guarded(false);
        assert_eq!(
            guard.begin(QuitPath::Close, t),
            Hold::Through,
            "nothing to ask about: close at once"
        );
        guard.set_guarded(true);
        assert_eq!(guard.begin(QuitPath::Close, after(t, 10)), Hold::Ask, "guarded again: asked again");
    }

    #[test]
    fn a_save_under_the_question_still_lets_its_discard_through() {
        // The save can finish while the question is up (its dialog opens over
        // it), and the page then reports its new flag under the dialog. The
        // slot is kept, so the Discard the user picks next still does what it
        // says: with nothing left to ask about, closing or quitting is the
        // unguarded app's own behaviour.
        let guard = QuitGuard::new();
        let t = Instant::now();
        guard.set_guarded(true);
        assert_eq!(guard.begin(QuitPath::Quit, t), Hold::Ask);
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
        // The new page's boot report drops that slot, so nothing stale is left
        // waiting: with nothing to ask about a request passes anyway, and the
        // first request after the new page is guarded is a fresh one, held and
        // announced, so the new page asks.
        let guard = QuitGuard::new();
        let t = Instant::now();
        guard.set_guarded(true);
        assert_eq!(guard.begin(QuitPath::Quit, t), Hold::Ask);
        guard.set_guarded(false);
        assert_eq!(
            guard.begin(QuitPath::Close, after(t, 10)),
            Hold::Through,
            "nothing to ask about: close straight away"
        );
        guard.set_guarded(true);
        // The fresh page reports in as it loads, which drops the stale slot.
        guard.page_loaded();
        assert_eq!(
            guard.begin(QuitPath::Quit, after(t, 1_100)),
            Hold::Ask,
            "a fresh question, announced to the page that is running now"
        );
    }

    #[test]
    fn a_second_quit_under_the_question_quits() {
        // The owner's rule (2026-12-09): the quit's question is up and Cmd+Q
        // comes again — Discard, at once, with nothing more asked.
        let guard = QuitGuard::new();
        let t = Instant::now();
        guard.set_guarded(true);
        assert_eq!(guard.begin(QuitPath::Quit, t), Hold::Ask, "the first press asks");
        assert_eq!(
            guard.begin(QuitPath::Quit, after(t, 100)),
            Hold::AlreadyAsking,
            "before the page reports the question on screen, a press just re-announces it"
        );
        guard.set_shown();
        assert_eq!(
            guard.begin(QuitPath::Quit, after(t, 200)),
            Hold::Discard(QuitPath::Quit),
            "now the second press quits"
        );
        assert!(!guard.guarded(), "as Discard does: nothing is left to ask about");
        assert_eq!(guard.pending(), None, "and the slot is clear");
        assert_eq!(
            guard.begin(QuitPath::Close, after(t, 300)),
            Hold::Through,
            "so the teardown's own close passes"
        );
    }

    #[test]
    fn a_second_close_under_the_question_closes_the_window() {
        // The owner's rule applies to the red button too (2026-12-09): with the
        // question on screen and the page unable to answer it, a second close is
        // the Discard — the window is destroyed and the app exits, which is what
        // the held close would have done anyway.
        let guard = QuitGuard::new();
        let t = Instant::now();
        guard.set_guarded(true);
        assert_eq!(guard.begin(QuitPath::Close, t), Hold::Ask);
        guard.set_shown();
        assert_eq!(
            guard.begin(QuitPath::Close, after(t, 100)),
            Hold::Discard(QuitPath::Close),
            "the same close it held, performed as its Discard performs it"
        );
        assert!(!guard.guarded(), "nothing is left to ask about");
        assert_eq!(guard.pending(), None);
        assert!(!guard.shown(), "and the question's mark is gone with the slot");
        assert_eq!(
            guard.begin(QuitPath::Close, after(t, 200)),
            Hold::Through,
            "so the teardown's own close passes, with no second question"
        );
    }

    #[test]
    fn a_close_under_the_quits_question_performs_the_quit() {
        // Whichever control is pressed again under the question, it is the
        // held request that is performed — here a quit, so the app exits rather
        // than merely closing its window.
        let guard = QuitGuard::new();
        let t = Instant::now();
        guard.set_guarded(true);
        assert_eq!(guard.begin(QuitPath::Quit, t), Hold::Ask);
        guard.set_shown();
        assert_eq!(
            guard.begin(QuitPath::Close, after(t, 100)),
            Hold::Discard(QuitPath::Quit),
            "the held quit, not the close just asked for"
        );
        assert!(!guard.guarded());
        assert_eq!(guard.pending(), None);
    }

    #[test]
    fn a_quit_under_the_closes_question_is_the_first_press() {
        // The red button's question is up and Cmd+Q arrives before the page has
        // reported it (the gap between the hold and the report): one quit is
        // joining it, not a second press — held, and the slot taken over, so the
        // answer's exit closes the window too. The next press discards it.
        let guard = QuitGuard::new();
        let t = Instant::now();
        guard.set_guarded(true);
        assert_eq!(guard.begin(QuitPath::Close, t), Hold::Ask);
        assert_eq!(
            guard.begin(QuitPath::Quit, after(t, 100)),
            Hold::AlreadyAsking,
            "the first quit press under a close's question asks nothing newer"
        );
        assert_eq!(guard.pending(), Some(QuitPath::Quit), "and the question on screen now ends in a quit");
        guard.set_shown();
        assert_eq!(
            guard.begin(QuitPath::Quit, after(t, 200)),
            Hold::Discard(QuitPath::Quit),
            "so the press after it quits"
        );
        assert!(!guard.guarded());
    }

    #[test]
    fn a_press_before_the_question_is_shown_is_only_another_request() {
        // An accidental double-click, or a second press while the page is still
        // painting: nothing has reported the question, and the grace has not run
        // out, so the press is held and re-announced rather than discarding a
        // question nobody saw.
        let guard = QuitGuard::new();
        let t = Instant::now();
        guard.set_guarded(true);
        assert_eq!(guard.begin(QuitPath::Quit, t), Hold::Ask);
        assert_eq!(
            guard.begin(QuitPath::Close, after(t, 40)),
            Hold::AlreadyAsking,
            "a fast double press: held, so the page is asked again"
        );
        assert_eq!(
            guard.begin(QuitPath::Quit, after(t, 80)),
            Hold::AlreadyAsking,
            "and no time has passed either"
        );
        assert!(guard.guarded(), "the session is still the one to ask about");
    }

    #[test]
    fn a_press_after_the_grace_without_a_shown_report_discards() {
        // The owner's broken-page fallback (2026-12-09): a frozen or unrendered
        // page never reports its question, so after SHOWN_GRACE a second press
        // must still close the window or quit — otherwise only Force Quit is
        // left. Either control counts, and the held request is the one performed.
        let quit = QuitGuard::new();
        let t = Instant::now();
        quit.set_guarded(true);
        assert_eq!(quit.begin(QuitPath::Quit, t), Hold::Ask);
        assert_eq!(
            quit.begin(QuitPath::Quit, after(t, 1_999)),
            Hold::AlreadyAsking,
            "a millisecond short of the grace: held and re-announced"
        );
        assert_eq!(
            quit.begin(QuitPath::Quit, after(t, 2_000)),
            Hold::Discard(QuitPath::Quit),
            "the grace is up with nothing reported on screen: the press is a Discard"
        );
        assert!(!quit.guarded());

        let close = QuitGuard::new();
        close.set_guarded(true);
        assert_eq!(close.begin(QuitPath::Close, t), Hold::Ask);
        assert_eq!(
            close.begin(QuitPath::Quit, after(t, 5_000)),
            Hold::Discard(QuitPath::Close),
            "and the window's own close is performed for it — the app exits"
        );
        assert!(!close.guarded());
    }

    #[test]
    fn a_reload_drops_the_question_the_new_page_never_saw() {
        // The page that could answer the question is gone; the page that
        // replaced it was never told to ask anything. Keeping the slot would
        // make it discardable once the grace ran out, and the next guarded
        // press would quit a session nobody was asked about — so the reload
        // drops the slot, and however long ago the reload was, the press after
        // it takes a fresh slot and asks.
        let guard = QuitGuard::new();
        let t = Instant::now();
        guard.set_guarded(true);
        assert_eq!(guard.begin(QuitPath::Quit, t), Hold::Ask);
        guard.set_shown();
        guard.page_loaded();
        assert_eq!(guard.pending(), None, "the slot went with the page that held it");
        assert!(!guard.shown(), "and its mark with it");
        guard.set_guarded(false);
        guard.set_guarded(true);
        assert_eq!(
            guard.begin(QuitPath::Quit, after(t, 30_000)),
            Hold::Ask,
            "a minute later the new page's first press is asked afresh, never discarded"
        );
    }

    #[test]
    fn a_reload_drops_a_held_request_that_was_never_shown() {
        // The same with nothing reported at all: a held close whose page was
        // reloaded before it could draw the question is gone too, so a press on
        // the new page asks rather than performs the close unseen.
        let guard = QuitGuard::new();
        let t = Instant::now();
        guard.set_guarded(true);
        assert_eq!(guard.begin(QuitPath::Close, t), Hold::Ask);
        guard.page_loaded();
        assert_eq!(guard.pending(), None, "nothing is left waiting for an answer");
        assert_eq!(
            guard.begin(QuitPath::Close, after(t, 10_000)),
            Hold::Ask,
            "so the window's own close is asked, not performed on the strength of the old slot"
        );
    }

    #[test]
    fn the_shown_mark_lives_with_the_slot() {
        let guard = QuitGuard::new();
        let t = Instant::now();
        guard.set_guarded(true);
        guard.set_shown();
        assert!(!guard.shown(), "nothing is waiting, so nothing can be shown");
        assert_eq!(guard.begin(QuitPath::Quit, t), Hold::Ask);
        guard.set_shown();
        assert_eq!(guard.answer(false), None, "keep editing");
        assert_eq!(guard.pending(), None);
        assert!(!guard.shown(), "its question is gone with it");
        assert_eq!(
            guard.begin(QuitPath::Quit, after(t, 100)),
            Hold::Ask,
            "the next press asks again"
        );
        assert_eq!(
            guard.begin(QuitPath::Quit, after(t, 200)),
            Hold::AlreadyAsking,
            "and is not a discard: the question it asks has not been shown yet"
        );
    }

    #[test]
    fn a_page_loaded_report_clears_the_mark_so_a_lost_question_is_asked_again() {
        // The page can reload under the question; the fresh page reports in at
        // boot with nothing on screen, and neither the mark of the page that is
        // gone nor the request it was asked may survive it — the next quit press
        // has to be asked on this page, not quitted unseen.
        let guard = QuitGuard::new();
        let t = Instant::now();
        guard.set_guarded(true);
        assert_eq!(guard.begin(QuitPath::Quit, t), Hold::Ask);
        guard.set_shown();
        assert!(guard.shown());
        guard.page_loaded();
        assert!(!guard.shown(), "the reloaded page showed nothing");
        assert_eq!(
            guard.begin(QuitPath::Quit, after(t, 200)),
            Hold::Ask,
            "so the press is asked on the new page — never discarded unseen"
        );
    }

    #[test]
    fn a_save_and_an_edit_under_the_question_keep_its_second_press() {
        // The flag can change under a question that never left the screen
        // (Cmd+S, then Cmd+Z, with the dialog still up). The question is the
        // same one, so its second press stays its Discard: only a freshly
        // loaded page clears the mark, never a flag report.
        let guard = QuitGuard::new();
        let t = Instant::now();
        guard.set_guarded(true);
        assert_eq!(guard.begin(QuitPath::Quit, t), Hold::Ask);
        guard.set_shown();
        guard.set_guarded(false);
        assert!(guard.shown(), "a save under the question keeps it on screen");
        guard.set_guarded(true);
        assert!(guard.shown(), "and so does the edit after it");
        assert_eq!(
            guard.begin(QuitPath::Quit, after(t, 100)),
            Hold::Discard(QuitPath::Quit),
            "the second press still quits"
        );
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
