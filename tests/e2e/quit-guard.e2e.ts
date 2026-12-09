// SPM-115: the unsaved-changes guard on window close and app quit (SPEC §6).
//
// A page cannot close its own window or quit the app, so what is tested here is
// the front end's half: the answer it sends to a held request, and the flag it
// keeps Rust's copy of. Which native events reach the guard (the red close
// button, Alt+F4, the taskbar's close; macOS's Cmd+Q, the app menu's Quit and
// the Dock's Quit), and that the window and the app really do close and quit,
// are `src-tauri/src/quit_guard.rs`'s tests' and the owner's Mac check's to
// judge (the manual steps are in .agent-notes/SPM-115.md).
import { expect } from "bun:test";
import { e2e } from "./harness/test";
import { FIX, type Ed } from "./harness/editor";

/** A held close/quit request, exactly as Rust sends it (quit_commands.rs). */
async function request(e: Ed, path: "close" | "quit"): Promise<void> {
  await e.page.evaluate((p) => (window as any).__e2e.emit("spm://quit-requested", { path: p }), path);
  await e.settle(150);
}

/** The answers the page has sent Rust, in order: true closed/quit, false stayed. */
function answers(e: Ed): Promise<boolean[]> {
  return e.backend((b) => b.calls.filter((c: any) => c.cmd === "quit_guard_answer").map((c: any) => c.info.proceed));
}

/** The flags the page has reported to Rust, in order. */
function flags(e: Ed): Promise<boolean[]> {
  return e.backend((b) => b.calls.filter((c: any) => c.cmd === "quit_guard_set_dirty").map((c: any) => c.info.dirty));
}

const QUESTION = "The editor has unsaved changes. Do you want to discard these or continue editing?";

e2e("[SPM-115] a held close with unsaved changes asks the app's own question: Keep editing answers stay, Discard answers proceed", async (e) => {
  await e.openImage(FIX.square);
  await e.dragDoc([256, 256], [262, 258]); // one Move layer step: unsaved changes
  expect(await e.dirty(), "the session has unsaved changes").toBe(true);
  const dlg = e.page.locator("[data-slot=dialog-content]");

  // ---- the question, exactly the Editor's own ----
  await request(e, "close");
  await dlg.waitFor();
  expect(await dlg.locator("h2").innerText(), "the existing dialog, not a new one").toBe("Unsaved changes");
  expect(await dlg.locator("p").first().innerText()).toBe(QUESTION);
  expect((await dlg.locator("button").allInnerTexts()).map((t) => t.trim()), "action first, the safe choice last").toEqual([
    "Discard",
    "Keep editing",
  ]);

  // A second request while the question shows asks nothing more and answers nothing.
  await request(e, "quit");
  expect(await dlg.count(), "one question at a time").toBe(1);

  // ---- Keep editing: the app stays, the session untouched ----
  await dlg.locator("button:has-text('Keep editing')").click();
  await e.settle(250);
  expect(await dlg.count(), "the question closed").toBe(0);
  expect(await answers(e), "and Rust is told to stay").toEqual([false]);
  expect(await e.page.locator(".editor-workspace:not([hidden])").count(), "the session is still open").toBe(1);
  expect(await e.dirty(), "still unsaved").toBe(true);

  // ---- Discard: the close goes through, once ----
  await request(e, "close");
  await dlg.waitFor();
  await dlg.locator("button:has-text('Discard')").click();
  await e.settle(250);
  expect(await answers(e), "Discard lets it through").toEqual([false, true]);
  expect(await dlg.count(), "no second question follows the answer").toBe(0);
});

e2e("[SPM-115] a held quit asks the same question, and Esc (the safe choice) keeps the app open", async (e) => {
  await e.openImage(FIX.photo);
  await e.dragDoc([256, 256], [270, 250]);
  expect(await e.dirty()).toBe(true);
  const dlg = e.page.locator("[data-slot=dialog-content]");

  await request(e, "quit");
  await dlg.waitFor();
  expect(await dlg.locator("h2").innerText()).toBe("Unsaved changes");
  await e.page.keyboard.press("Escape");
  await e.until(() => dlg.count(), (n) => n === 0);
  await e.settle(150);
  expect(await answers(e), "Esc keeps editing, as the safe choice").toEqual([false]);
  expect(await e.dirty(), "and the changes are still there").toBe(true);

  await request(e, "quit");
  await dlg.waitFor();
  await dlg.locator("button:has-text('Discard')").click();
  await e.settle(250);
  expect(await answers(e)).toEqual([false, true]);
});

e2e("[SPM-115] nothing unsaved: a held close or quit is answered at once, with no question", async (e) => {
  await e.openImage(FIX.photo); // opened, nothing edited
  expect(await e.dirty(), "clean session").toBe(false);
  const dlg = e.page.locator("[data-slot=dialog-content]");
  await request(e, "quit");
  expect(await dlg.count(), "no question").toBe(0);
  expect(await answers(e), "straight through").toEqual([true]);

  // After Close there is no session at all, and the app still goes at once.
  await e.btn("Close").click();
  await e.page.waitForSelector(".editor-empty:not([hidden])");
  await e.settle(150);
  await request(e, "close");
  expect(await dlg.count()).toBe(0);
  expect(await answers(e)).toEqual([true, true]);
});

e2e("[SPM-115] the Editor's flag reaches Rust: unsaved after an edit, clean after the save and after Close", async (e) => {
  await e.openImage(FIX.square);
  expect(await flags(e), "a clean start, reported once").toEqual([false]);
  await e.dragDoc([256, 256], [262, 258]);
  expect(await flags(e), "the edit is reported").toEqual([false, true]);

  await e.openSave();
  await e.pickPack("Cats");
  await e.pressSave();
  expect(await e.dirty(), "the save clears the unsaved changes").toBe(false);
  expect(await flags(e), "and the save is reported too").toEqual([false, true, false]);

  await e.dragDoc([256, 256], [266, 262]);
  await e.btn("Close").click();
  await e.page.locator("[data-slot=dialog-content] button:has-text('Discard')").click();
  await e.page.waitForSelector(".editor-empty:not([hidden])");
  await e.settle(150);
  expect(await flags(e), "Close is no session, so no unsaved changes").toEqual([false, true, false, true, false]);
});
