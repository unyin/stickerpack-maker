// SPM-115: the unsaved-changes guard on window close and app quit (SPEC §6).
//
// A page cannot close its own window or quit the app, and the native events
// that do (the red close button, Alt+F4 and the taskbar's close; macOS's
// Cmd+Q, the app menu's Quit and the Dock's Quit) are not events a page can
// send. So what is tested here is the front end's half only: the answer it
// sends to a held request, the flag it keeps Rust's copy of, its report that
// the question it asks is on screen (what makes a second Cmd+Q a Discard), and
// a held request raised under the Editor's own unsaved-changes question, which
// joins that question instead of opening a second copy of it. Whether a
// real close or quit is held, still closes and quits once discarded, and quits
// on a second Cmd+Q, is the native hook's and is covered by the owner's Mac
// check.
import { expect } from "bun:test";
import { e2e } from "./harness/test";
import { FIX, type Ed } from "./harness/editor";

/** A held close/quit request, as Rust sends it (quit_commands.rs): no payload. */
async function request(e: Ed): Promise<void> {
  await e.page.evaluate(() => (window as any).__e2e.emit("spm://quit-requested", null));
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

/** How many times the page has told Rust its question is on screen. */
function shown(e: Ed): Promise<number> {
  return e.backend((b) => b.calls.filter((c: any) => c.cmd === "quit_guard_shown").length);
}

/** The page's guard traffic in order, without the command prefix. */
function guardTraffic(e: Ed): Promise<string[]> {
  return e.backend((b) =>
    b.calls
      .filter((c: any) => c.cmd.startsWith("quit_guard_"))
      .map((c: any) => c.cmd.slice("quit_guard_".length)),
  );
}

const QUESTION = "The editor has unsaved changes. Do you want to discard these or continue editing?";

e2e("[SPM-115] a held close with unsaved changes asks the app's own question: Keep editing answers stay, Discard answers proceed", async (e) => {
  await e.openImage(FIX.square);
  await e.dragDoc([256, 256], [262, 258]); // one Move layer step: unsaved changes
  expect(await e.dirty(), "the session has unsaved changes").toBe(true);
  const dlg = e.page.locator("[data-slot=dialog-content]");

  // ---- the question, exactly the Editor's own ----
  await request(e);
  await dlg.waitFor();
  expect(await dlg.locator("h2").innerText(), "the existing dialog, not a new one").toBe("Unsaved changes");
  expect(await dlg.locator("p").first().innerText()).toBe(QUESTION);
  expect((await dlg.locator("button").allInnerTexts()).map((t) => t.trim()), "action first, the safe choice last").toEqual([
    "Discard",
    "Keep editing",
  ]);

  // A second request while the question shows asks nothing more and answers nothing.
  await request(e);
  expect(await dlg.count(), "one question at a time").toBe(1);
  expect(await shown(e), "and the page does not report a second question on screen").toBe(1);

  // ---- Keep editing: the app stays, the session untouched ----
  await dlg.locator("button:has-text('Keep editing')").click();
  await e.settle(250);
  expect(await dlg.count(), "the question closed").toBe(0);
  expect(await answers(e), "and Rust is told to stay").toEqual([false]);
  expect(
    await guardTraffic(e),
    "the page reported itself loaded, then the flag at boot and the edit, then the question on screen, then the answer — in that order",
  ).toEqual(["page_loaded", "set_dirty", "set_dirty", "shown", "answer"]);
  expect(await e.page.locator(".editor-workspace:not([hidden])").count(), "the session is still open").toBe(1);
  expect(await e.dirty(), "still unsaved").toBe(true);

  // ---- Discard: the close goes through, once ----
  await request(e);
  await dlg.waitFor();
  expect(await shown(e), "the second question is reported on screen too").toBe(2);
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

  await request(e);
  await dlg.waitFor();
  expect(await dlg.locator("h2").innerText()).toBe("Unsaved changes");
  expect(await shown(e), "a held quit reports its question on screen the same way").toBe(1);
  await e.page.keyboard.press("Escape");
  await e.until(() => dlg.count(), (n) => n === 0);
  await e.settle(150);
  expect(await answers(e), "Esc keeps editing, as the safe choice").toEqual([false]);
  expect(await e.dirty(), "and the changes are still there").toBe(true);

  await request(e);
  await dlg.waitFor();
  await dlg.locator("button:has-text('Discard')").click();
  await e.settle(250);
  expect(await answers(e)).toEqual([false, true]);
});

e2e("[SPM-115] a held quit joins the Editor's own unsaved-changes question: one question on screen, and its one answer answers both", async (e) => {
  await e.openImage(FIX.square);
  await e.dragDoc([256, 256], [262, 258]); // one Move layer step: unsaved changes
  expect(await e.dirty()).toBe(true);
  const dlg = e.page.locator("[data-slot=dialog-content]");

  // ---- The Editor's own question, from its Close ----
  await e.btn("Close").click();
  await dlg.waitFor();
  expect(await dlg.count(), "the Editor's question").toBe(1);

  // A held quit raised under it joins that question instead of stacking a second copy.
  await request(e);
  expect(await dlg.count(), "still exactly one question").toBe(1);
  expect(await dlg.locator("h2").innerText()).toBe("Unsaved changes");
  expect(
    await shown(e),
    "the joined question is already on screen, so the page reports it at once",
  ).toBe(1);

  // ---- Keep editing: every asker gets "keep" — the Editor stays, the quit is dropped ----
  await dlg.locator("button:has-text('Keep editing')").click();
  await e.settle(250);
  expect(await dlg.count(), "the one question closed").toBe(0);
  expect(await answers(e), "the held quit is dropped").toEqual([false]);
  expect(await e.page.locator(".editor-workspace:not([hidden])").count(), "the session is still open").toBe(1);
  expect(await e.dirty(), "with its unsaved changes").toBe(true);

  // ---- Discard: the Editor discards, and the held quit goes through ----
  await e.btn("Close").click();
  await dlg.waitFor();
  await request(e);
  expect(await dlg.count(), "one question again, not two").toBe(1);
  await dlg.locator("button:has-text('Discard')").click();
  await e.settle(250);
  expect(await answers(e), "Discard answers the held quit").toEqual([false, true]);
  expect(await dlg.count(), "and no second question follows").toBe(0);
});

e2e("[SPM-115] nothing unsaved: a held close or quit is answered at once, with no question", async (e) => {
  await e.openImage(FIX.photo); // opened, nothing edited
  expect(await e.dirty(), "clean session").toBe(false);
  const dlg = e.page.locator("[data-slot=dialog-content]");
  await request(e);
  expect(await dlg.count(), "no question").toBe(0);
  expect(await answers(e), "straight through").toEqual([true]);

  // After Close there is no session at all, and the app still goes at once.
  await e.btn("Close").click();
  await e.page.waitForSelector(".editor-empty:not([hidden])");
  await e.settle(150);
  await request(e);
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
