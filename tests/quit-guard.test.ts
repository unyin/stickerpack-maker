// The unsaved-changes guard on window close and app quit (SPM-115, SPEC §6):
// the front end's decisions (src/quit-guard-model.ts). What each close and
// quit path actually sends is Rust's to hold (src-tauri/src/quit_guard.rs and
// quit_commands.rs, unit-tested there); this file covers what the webview
// decides once a request reaches it.
import { expect, test } from "bun:test";
import { quitGuardAnswer, quitGuardDirty, quitGuardOutcome } from "../src/quit-guard-model";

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

test("Discard proceeds to the close or quit; Keep editing (and Esc) stays", () => {
  expect(quitGuardAnswer(true)).toBe("proceed");
  expect(quitGuardAnswer(false)).toBe("stay");
});
