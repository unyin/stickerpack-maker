// The unsaved-changes guard on window close and app quit (SPM-115, SPEC §6):
// the front end's decisions (src/quit-guard-model.ts). What each close and
// quit path actually sends is Rust's to hold (src-tauri/src/quit_guard.rs and
// quit_commands.rs, unit-tested there); this file covers what the webview
// decides once a request reaches it.
import { expect, test } from "bun:test";
import { quitGuardDirty, quitGuardOutcome, quitQuestionShowsNote } from "../src/quit-guard-model";

test("no session means nothing to lose: a close or quit never asks", () => {
  expect(quitGuardDirty(null)).toBe(false);
});

test("the flag is the session's own unsaved-changes state", () => {
  expect(quitGuardDirty({ isDirty: true })).toBe(true);
  expect(quitGuardDirty({ isDirty: false })).toBe(false);
});

test("a held request with unsaved changes asks the question", () => {
  expect(quitGuardOutcome(true, false)).toEqual({ kind: "ask" });
});

test("a held request with nothing unsaved proceeds without a question", () => {
  // Rust held it on a flag that has since been cleared: a save, a discard or a
  // Close in the same breath as the request.
  expect(quitGuardOutcome(false, false)).toEqual({ kind: "proceed" });
});

test("a request while a question is up changes nothing, dirty or not", () => {
  expect(quitGuardOutcome(true, true)).toEqual({ kind: "ignore" });
  expect(quitGuardOutcome(false, true)).toEqual({ kind: "ignore" });
});

test("the ⌘Q note follows a held quit, and only a quit", () => {
  // Owner 2026-12-09: the question's Discard promises a second ⌘Q quits only
  // when a quit is what that question is asking about.
  const quit = { quit: true };
  const close = { quit: false };
  expect(quitQuestionShowsNote(quit, { kind: "ask" }), "a quit's own question").toBe(true);
  expect(quitQuestionShowsNote(quit, { kind: "ignore" }), "a quit joining the question already up").toBe(true);
  expect(quitQuestionShowsNote(close, { kind: "ask" }), "a red-button close's question").toBe(false);
  expect(quitQuestionShowsNote(close, { kind: "ignore" }), "a second close under it").toBe(false);
});

test("a request that asks nothing has no question to put the note on", () => {
  // Nothing unsaved: Rust held it on a flag that has since been cleared, so
  // the app goes at once and no question — and no note — appears.
  expect(quitQuestionShowsNote({ quit: true }, { kind: "proceed" })).toBe(false);
});
