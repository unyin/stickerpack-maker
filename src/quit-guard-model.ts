// The unsaved-changes guard on window close and app quit (SPM-115, SPEC §6):
// its decisions, pure and free of Tauri/DOM so they are unit-tested
// (tests/quit-guard.test.ts). src/quit-guard.ts wires them to the Rust side
// and to the Editor's existing questions.
import type { OriginCloseQuestion } from "./editor/save";

/** What an incoming close/quit request needs from the front end. */
export type QuitRequestOutcome =
  /** Ask: show the app's Unsaved changes question, and answer Rust with it. */
  | { readonly kind: "ask" }
  /** Ask: the question a clean session whose origin sticker is gone gets. */
  | { readonly kind: "askGoneOrigin" }
  /** Ask: the question a clean session whose origin sticker's image file is missing gets (SPM-124). */
  | { readonly kind: "askMissingOriginFile" }
  /** Nothing is unsaved (or the request is stale): let Rust close or quit at once. */
  | { readonly kind: "proceed" }
  /** A question is already up for an earlier request: this one changes nothing. */
  | { readonly kind: "ignore" };

/**
 * The flag Rust holds: whether a close or quit must be asked about, which is
 * more than whether the session has unsaved changes. Two things ask — unsaved
 * changes, and a CLEAN session that edits an origin sticker, whose image may
 * have been deleted from the Library since it was opened. That existence check
 * is asynchronous and goes to the Library, so it is made when the request
 * comes (src/quit-guard.ts), never mirrored here: this flag only says the
 * session is worth asking about. A session without an origin, or with none
 * open, closes and quits at once, exactly as it did before the guard existed.
 */
export function quitGuardGuarded(
  session: { readonly isDirty: boolean } | null,
  origin: { readonly stickerId: number } | null,
): boolean {
  return session !== null && (session.isDirty || origin !== null);
}

/**
 * What the guard does with one held request from Rust. Rust only holds a
 * request while it believes there is something to ask about, but that belief
 * is coarse (see quitGuardGuarded) and reaches it asynchronously, so the front
 * end decides again from the session in front of it — the same two questions
 * the Editor's Close asks, in the same order: unsaved changes first, then, for
 * a clean session, whether its origin sticker is still in the Library.
 * `originQuestion` is that lookup's verdict (the originNow the Close asks, read
 * by originCloseQuestion): the origin sticker is gone, or still there with its
 * image file missing (SPM-124, each with its own question), or neither. With
 * nothing unsaved and the origin still there with its file, a request that
 * arrives after the changes were saved or discarded proceeds without a question.
 */
export function quitGuardOutcome(dirty: boolean, asking: boolean, originQuestion: OriginCloseQuestion | null): QuitRequestOutcome {
  if (asking) return { kind: "ignore" };
  if (dirty) return { kind: "ask" };
  if (originQuestion === "gone") return { kind: "askGoneOrigin" };
  return originQuestion === "fileMissing" ? { kind: "askMissingOriginFile" } : { kind: "proceed" };
}

/**
 * Whether the question on screen carries the note under its buttons — "Press
 * ⌘Q a second time to quit" (owner 2026-12-09). Only when the request waiting
 * under that question is a quit: a second close discards just the same, but the
 * note names the key a quit is pressed with, so a question raised by the red
 * close button alone must not promise it. A request that proceeds asks nothing,
 * so it has no question to put the note on. Either question can carry it — the
 * gone-origin and missing-file ones too, when they stand for a quit (their
 * Close anyway is the Discard a second ⌘Q gives).
 */
export function quitQuestionShowsNote(held: { readonly quit: boolean }, outcome: QuitRequestOutcome): boolean {
  return held.quit && outcome.kind !== "proceed";
}
