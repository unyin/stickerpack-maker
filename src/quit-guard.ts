// The unsaved-changes guard on window close and app quit (SPM-115, SPEC §6):
// the front end's half.
//
// The interception is Rust's (src-tauri/src/quit_commands.rs) because two of
// the ways out cannot wait for a webview: on macOS, Cmd+Q, the app menu's Quit
// and the Dock's Quit send `-[NSApplication terminate:]`, which quits in the
// same call (and is NOT reported as Tauri's ExitRequested), and a window's
// close request has to be prevented or the window is already gone. So Rust
// holds the request, asks here, and performs it when told to.
//
// What this module does:
// - keeps Rust's copy of "a close or quit must be asked about" current: one
//   flag on every change (`quit_guard_set_guarded`) — set while the Editor has
//   unsaved changes or a CLEAN session edits an origin sticker, whose image may
//   be gone from the Library by now — so a session with nothing to ask about
//   closes and quits with no question and no IPC at all;
// - answers a held request (`spm://quit-requested`) with the very question the
//   Editor's own Close asks (owner 2026-12-09): the app's existing
//   unsaved-changes question when the session is dirty, otherwise, for a clean
//   session whose origin sticker no longer exists, "Sticker no longer exists",
//   or whose sticker's image file is missing from the Library folder, "Sticker
//   file is missing" (SPM-124) — closing or quitting discards that copy just
//   the same — and, with nothing gone, straight through with no question at
//   all. It reports the answer (`quit_guard_answer`): Discard (Close anyway)
//   closes or quits, Keep editing and Esc leave the app open;
// - tells Rust when that question is on screen (`quit_guard_shown`), because
//   from then on a second Cmd+Q or a second window close is the owner's
//   Discard: it closes or quits at once, with nothing more asked (owner
//   2026-12-09) — and, once at boot, that this page has just loaded
//   (`quit_guard_page_loaded`), which drops any request the page it replaced
//   was asked: a reloaded page is never handed the question that page lost.
//
// Installed once at app boot (src/main.ts), before the shell renders: the
// Editor's controller is module state, so the flag follows a session whether
// or not the Editor is the screen on show.

import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { editorController } from "./editor/app/editor-controller";
import { originCloseQuestion, type OriginCloseQuestion } from "./editor/save";
import { originNow } from "./editor/view/save-dialog";
import { quitGuardGuarded, quitGuardOutcome, quitQuestionShowsNote } from "./quit-guard-model";
import { setQuitNoteVisible } from "./shared/quit-note";

/** The event Rust sends when a close or quit is held (quit_commands.rs). */
export const QUIT_REQUESTED_EVENT = "spm://quit-requested";

/**
 * What Rust says about the held request: whether it is a quit. The note under
 * the buttons names ⌘Q, so only a quit's question carries it — a second close
 * discards just the same, but says nothing about a key (owner 2026-12-09).
 */
export interface QuitRequested {
  readonly quit: boolean;
}

/** Tell the Rust side whether a close or quit must be asked about. */
export function setQuitGuardGuarded(guarded: boolean): Promise<void> {
  return invoke<void>("quit_guard_set_guarded", { guarded });
}

/** Answer a held close or quit: true closes/quits, false keeps the app open. */
export function answerQuitGuard(proceed: boolean): Promise<void> {
  return invoke<void>("quit_guard_answer", { proceed });
}

/**
 * Tell Rust the question for its held request is on screen. From then on a
 * second close or quit is the user's Discard and performs the held request at
 * once (owner 2026-12-09); before it, a press is only another request, so a
 * page that never showed a question is asked again rather than quitted unseen
 * (until the 2 seconds Rust allows a page that cannot draw it at all).
 */
export function quitGuardShown(): Promise<void> {
  return invoke<void>("quit_guard_shown");
}

/**
 * Tell Rust this page has just loaded and has nothing on screen. A request the
 * page that was replaced was asked is dropped with it — the slot, its mark and
 * its 2 seconds — because this page never saw it: the next guarded press takes
 * a fresh slot and is announced here, so a reload can never hand a press the
 * discard of a question nothing showed. Sent once, at boot — never with a flag
 * report, which the same page sends while its question stays up.
 */
export function quitGuardPageLoaded(): Promise<void> {
  return invoke<void>("quit_guard_page_loaded");
}

/**
 * The app's two questions, as the guard asks them: the Editor's own, from
 * src/views/editor.ts, where their wording lives (and where the two share one
 * slot, so a question already up — of either kind — is joined rather than
 * stacked).
 */
export interface QuitGuardPorts {
  /** The Editor's unsaved-changes question. */
  confirmDiscard(): Promise<boolean>;
  /** The clean session's question when its origin sticker is gone ("Sticker no longer exists"). */
  confirmCloseOriginGone(): Promise<boolean>;
  /** The clean session's question when its origin sticker's image file is missing ("Sticker file is missing", SPM-124). */
  confirmCloseOriginFileMissing(): Promise<boolean>;
}

/** The last flag Rust was told, so a notify that changed nothing sends nothing. */
let reported: boolean | null = null;

/**
 * Which question the clean session in front of us is due about its origin
 * sticker, if any: gone from the Library, or still there with its image file
 * missing (SPM-124). The same lookup and the same rule the Editor's Close
 * applies before it throws the last copy of the image away (`originNow` and
 * `originCloseQuestion`, from the save dialog and the save rules), so a close
 * and a quit can never disagree about which question is due. A session without
 * an origin (a plain file, and every Thumbnail mode session, whose origin is a
 * pack) never asks.
 */
async function originQuestion(): Promise<OriginCloseQuestion | null> {
  const origin = editorController.origin;
  return origin === null ? null : originCloseQuestion(origin, await originNow(origin));
}

function reportGuarded(): void {
  const guarded = quitGuardGuarded(editorController.session, editorController.origin);
  if (guarded === reported) return;
  reported = guarded;
  void setQuitGuardGuarded(guarded).catch(() => {});
}

/**
 * Install the guard's front end: the flag mirror and the answer to a held
 * request. Called once, at app boot; outside a webview (a unit test, a plain
 * page) the listen rejects and is ignored, and nothing else runs.
 */
export function installQuitGuard(ports: QuitGuardPorts): void {
  // A request is being answered: its question is up, so a second request
  // (a double Cmd+Q, a close while the question shows) changes nothing.
  let asking = false;

  async function handleRequest(held: QuitRequested): Promise<void> {
    // The decision the Editor's Close makes, from the session in front of us:
    // unsaved changes ask their own question; a clean session asks about its
    // origin sticker, which may have been deleted from the Library since it
    // was opened, or whose image file may have been deleted from the Library
    // folder (SPM-124). The lookup is the Editor's (originQuestion), and it is
    // skipped while a question is already up, which decides as an ignore anyway.
    const dirty = editorController.session?.isDirty === true;
    const due = !dirty && !asking ? await originQuestion() : null;
    const outcome = quitGuardOutcome(dirty, asking, due);
    // The note under the buttons describes the question on screen, so it follows
    // the request Rust is holding even when this one joins an open question
    // rather than raising it: a quit arriving under the Editor's question, or
    // under a close's, switches the note on in place (owner 2026-12-09). Set
    // before the question is asked, so a new question's first paint has it.
    setQuitNoteVisible(quitQuestionShowsNote(held, outcome));
    if (outcome.kind === "ignore") return;
    if (outcome.kind === "proceed") {
      // Nothing to lose (the changes were saved, discarded or never made, and
      // an origin sticker that is still there, with its file, needs no
      // warning): no question, straight to the close or quit the user asked
      // for.
      await answerQuitGuard(true).catch(() => {});
      return;
    }
    asking = true;
    try {
      // The question's own answer: Discard (Close anyway) lets the close or
      // quit happen, Keep editing (its safe default) and Esc keep the app
      // open. If the Editor's own question is already up (its Close, opening
      // another image, the Pack Manager's open), the port joins that question
      // instead of opening a second copy: the answer the owner gives there
      // answers both askers (SPM-115, owner 2026-12-09).
      const question =
        outcome.kind === "askGoneOrigin"
          ? ports.confirmCloseOriginGone()
          : outcome.kind === "askMissingOriginFile"
            ? ports.confirmCloseOriginFileMissing()
            : ports.confirmDiscard();
      // It is on screen as this returns — a new question is painted
      // synchronously (openDialog's flushSync), and a joined one was already
      // up — so Rust may count the owner's next Cmd+Q as a Discard from here.
      // Sent (and awaited) before the answer is, so the two cannot cross.
      await quitGuardShown().catch(() => {});
      const discard = await question;
      // The question is gone with the answer, and the note goes with it.
      setQuitNoteVisible(false);
      await answerQuitGuard(discard).catch(() => {});
    } finally {
      asking = false;
      setQuitNoteVisible(false);
    }
  }

  // This page is the running one from here: whatever the page it replaced left
  // on screen is gone, so Rust drops the mark before the flag is reported.
  void quitGuardPageLoaded().catch(() => {});
  editorController.subscribe(reportGuarded);
  reportGuarded();
  void listen<QuitRequested | null>(QUIT_REQUESTED_EVENT, (event) => void handleRequest(event.payload ?? { quit: false })).catch(() => {});
}
