// The close/quit guard on window close and app quit (SPM-115, SPEC §6): the
// front end's decisions (src/quit-guard-model.ts). What each close and quit
// path actually sends is Rust's to hold (src-tauri/src/quit_guard.rs and
// quit_commands.rs, unit-tested there); this file covers what the webview
// decides once a request reaches it, and what it tells Rust to hold for.
import { expect, test } from "bun:test";
import { quitGuardGuarded, quitGuardOutcome, quitQuestionShowsNote } from "../src/quit-guard-model";

test("the held flag covers both questions the Editor's Close asks", () => {
  // Unsaved changes: its own question.
  expect(quitGuardGuarded({ isDirty: true }, null)).toBe(true);
  // A clean session with an origin sticker: the sticker may have been deleted
  // since it was opened, and only the Library can say, so it is asked about.
  expect(quitGuardGuarded({ isDirty: false }, { stickerId: 4 })).toBe(true);
});

test("nothing to ask about: a clean session without an origin is never held", () => {
  // A plain file, and every Thumbnail mode session (whose origin is a pack):
  // closing or quitting loses no last copy, so the app goes at once.
  expect(quitGuardGuarded({ isDirty: false }, null)).toBe(false);
  expect(quitGuardGuarded(null, null), "and no session at all").toBe(false);
});

test("a held request with unsaved changes asks the unsaved-changes question", () => {
  // The origin is not looked up at all: a dirty session's own question decides.
  expect(quitGuardOutcome(true, false, null)).toEqual({ kind: "ask" });
  expect(quitGuardOutcome(true, false, "gone"), "even with a gone origin").toEqual({ kind: "ask" });
  expect(quitGuardOutcome(true, false, "fileMissing"), "even with a missing origin file").toEqual({ kind: "ask" });
});

test("a clean session whose origin sticker is gone asks the gone-origin question", () => {
  // Owner 2026-12-09: a quit discards that copy just as closing does, so it
  // asks what the Editor's Close asks.
  expect(quitGuardOutcome(false, false, "gone")).toEqual({ kind: "askGoneOrigin" });
});

test("a clean session whose origin sticker's file is missing asks its own question (SPM-124)", () => {
  // The sticker is still in its pack, so it is not "gone": a quit discards the
  // session's copy just the same, and asks with the missing-file wording.
  expect(quitGuardOutcome(false, false, "fileMissing")).toEqual({ kind: "askMissingOriginFile" });
});

test("a clean session whose origin sticker is still there proceeds without a question", () => {
  // Rust held it on the coarser flag (a clean origin session); the Library says
  // the sticker is there, so there is nothing to ask.
  expect(quitGuardOutcome(false, false, null)).toEqual({ kind: "proceed" });
});

test("a request while a question is up changes nothing, dirty or not", () => {
  expect(quitGuardOutcome(true, true, null)).toEqual({ kind: "ignore" });
  expect(quitGuardOutcome(false, true, "gone")).toEqual({ kind: "ignore" });
  expect(quitGuardOutcome(false, true, "fileMissing")).toEqual({ kind: "ignore" });
});

test("the ⌘Q note follows a held quit, and only a quit", () => {
  // Owner 2026-12-09: the question's Discard promises a second ⌘Q quits only
  // when a quit is what that question is asking about.
  const quit = { quit: true };
  const close = { quit: false };
  expect(quitQuestionShowsNote(quit, { kind: "ask" }), "a quit's own question").toBe(true);
  expect(quitQuestionShowsNote(quit, { kind: "askGoneOrigin" }), "a quit whose origin is gone").toBe(true);
  expect(quitQuestionShowsNote(quit, { kind: "askMissingOriginFile" }), "a quit whose origin file is missing").toBe(true);
  expect(quitQuestionShowsNote(quit, { kind: "ignore" }), "a quit joining the question already up").toBe(true);
  expect(quitQuestionShowsNote(close, { kind: "ask" }), "a red-button close's question").toBe(false);
  expect(quitQuestionShowsNote(close, { kind: "askGoneOrigin" }), "a close whose origin is gone").toBe(false);
  expect(quitQuestionShowsNote(close, { kind: "askMissingOriginFile" }), "a close whose origin file is missing").toBe(false);
  expect(quitQuestionShowsNote(close, { kind: "ignore" }), "a second close under it").toBe(false);
});

test("a request that asks nothing has no question to put the note on", () => {
  // Nothing left to lose: Rust held it on a flag that has since been cleared,
  // so the app goes at once and no question — and no note — appears.
  expect(quitQuestionShowsNote({ quit: true }, { kind: "proceed" })).toBe(false);
});
