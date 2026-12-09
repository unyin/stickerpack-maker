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
// - keeps Rust's copy of "the Editor has unsaved changes" current: one flag on
//   every change (`quit_guard_set_dirty`), so a clean app closes and quits with
//   no question and no IPC at all;
// - answers a held request (`spm://quit-requested`) with the app's existing
//   unsaved-changes question — the one Close and the Pack Manager's open use —
//   and reports the answer (`quit_guard_answer`): Discard closes or quits,
//   Keep editing and Esc leave the app open;
// - tells Rust when that question is on screen (`quit_guard_shown`), because
//   from then on a second Cmd+Q is the owner's Discard: it quits at once, with
//   nothing more asked (owner 2026-12-09), and — once at boot — that this page
//   has just loaded (`quit_guard_page_loaded`), so a page reloaded under the
//   question cannot inherit its mark.
//
// Installed once at app boot (src/main.ts), before the shell renders: the
// Editor's controller is module state, so the flag follows a session whether
// or not the Editor is the screen on show.

import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { editorController } from "./editor/app/editor-controller";
import { quitGuardDirty, quitGuardOutcome, quitQuestionShowsNote } from "./quit-guard-model";
import { setQuitNoteVisible } from "./shared/quit-note";

/** The event Rust sends when a close or quit is held (quit_commands.rs). */
export const QUIT_REQUESTED_EVENT = "spm://quit-requested";

/**
 * What Rust says about the held request: whether it is a quit. Only a quit can
 * be discarded by pressing again, so only a quit's question carries the note
 * under the buttons (owner 2026-12-09).
 */
export interface QuitRequested {
  readonly quit: boolean;
}

/** Tell the Rust side whether the Editor has unsaved changes. */
export function setQuitGuardDirty(dirty: boolean): Promise<void> {
  return invoke<void>("quit_guard_set_dirty", { dirty });
}

/** Answer a held close or quit: true closes/quits, false keeps the app open. */
export function answerQuitGuard(proceed: boolean): Promise<void> {
  return invoke<void>("quit_guard_answer", { proceed });
}

/**
 * Tell Rust the question for its held request is on screen. From then on a
 * second quit press is the user's Discard and quits at once (owner
 * 2026-12-09); before it, a press is only another request, so a page that
 * never showed a question is asked again rather than quitted unseen.
 */
export function quitGuardShown(): Promise<void> {
  return invoke<void>("quit_guard_shown");
}

/**
 * Tell Rust this page has just loaded and has nothing on screen: the mark a
 * page that reloaded under the question left must not survive it, or the next
 * quit press would quit a session nobody was asked about. Sent once, at boot —
 * never with a flag report, which the same page sends while its question stays
 * up.
 */
export function quitGuardPageLoaded(): Promise<void> {
  return invoke<void>("quit_guard_page_loaded");
}

/** What the guard asks of the app: the one question it shows. */
export interface QuitGuardPorts {
  /** The Editor's unsaved-changes question (src/views/editor.ts, the app's own). */
  confirmDiscard(): Promise<boolean>;
}

/** The last flag Rust was told, so a notify that changed nothing sends nothing. */
let reported: boolean | null = null;

function reportDirty(): void {
  const dirty = quitGuardDirty(editorController.session);
  if (dirty === reported) return;
  reported = dirty;
  void setQuitGuardDirty(dirty).catch(() => {});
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
    const outcome = quitGuardOutcome(quitGuardDirty(editorController.session), asking);
    // The note under the buttons describes the question on screen, so it follows
    // the request Rust is holding even when this one joins an open question
    // rather than raising it: a quit arriving under the Editor's question, or
    // under a close's, switches the note on in place (owner 2026-12-09). Set
    // before the question is asked, so a new question's first paint has it.
    setQuitNoteVisible(quitQuestionShowsNote(held, outcome));
    if (outcome.kind === "ignore") return;
    if (outcome.kind === "proceed") {
      // Nothing to lose (the changes were saved, discarded, or never made):
      // no question, straight to the close or quit the user asked for.
      await answerQuitGuard(true).catch(() => {});
      return;
    }
    asking = true;
    try {
      // The question's own answer: Discard lets the close or quit happen,
      // Keep editing (its safe default) and Esc keep the app open. If the
      // Editor's own question is already up (its Close, opening another
      // image, the Pack Manager's open), confirmDiscard joins that question
      // instead of opening a second copy: the answer the owner gives there
      // answers both askers (SPM-115, owner 2026-12-09).
      const question = ports.confirmDiscard();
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
  editorController.subscribe(reportDirty);
  reportDirty();
  void listen<QuitRequested | null>(QUIT_REQUESTED_EVENT, (event) => void handleRequest(event.payload ?? { quit: false })).catch(() => {});
}
