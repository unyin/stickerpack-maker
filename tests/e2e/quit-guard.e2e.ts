// SPM-115: the close/quit guard on window close and app quit (SPEC §6).
//
// A page cannot close its own window or quit the app, and the native events
// that do (the red close button, Alt+F4 and the taskbar's close; macOS's
// Cmd+Q, the app menu's Quit and the Dock's Quit) are not events a page can
// send. So what is tested here is the front end's half only: the answer it
// sends to a held request, the flag it keeps Rust's copy of, its report that
// the question it asks is on screen (what lets a second Cmd+Q or a second
// window close count as a Discard), the note under the buttons, the two
// questions it decides between
// (unsaved changes, and a clean session whose origin sticker is gone or whose
// image file is missing from the Library folder — the same three the Editor's
// own Close asks), and a held request raised under the
// Editor's own unsaved-changes question, which joins that question instead of
// opening a second copy of it. Whether a real close or quit is held, still
// closes and quits once discarded, counts a second press as that Discard (and
// waits 2 s for a page that never reports its question), is the native hook's
// and is covered by the owner's Mac check.
import { expect } from "bun:test";
import { e2e } from "./harness/test";
import { FIX, type Ed } from "./harness/editor";
import { Pm } from "./harness/pack-manager";
import { textContrast } from "./harness/measure";

/**
 * A held close/quit request, as Rust sends it (quit_commands.rs): one field,
 * whether the request waiting under the question is a quit.
 */
async function request(e: Ed, quit = false): Promise<void> {
  await e.page.evaluate((q) => (window as any).__e2e.emit("spm://quit-requested", { quit: q }), quit);
  await e.settle(150);
}

/** The note under the question's buttons (owner 2026-12-09). */
function note(e: Ed) {
  return e.page.locator("[data-slot=dialog-content] [data-slot=quit-note]");
}

/**
 * The cut region the view holds, in the shape the Editor's own Esc would
 * change (it clears a region first): null when there is none.
 */
function cutRegion(e: Ed) {
  return e.page.evaluate(() => {
    const region = (globalThis as any).__spmController.session.region;
    if (!region) return null;
    if (region.kind === "compose") return { kind: "compose", contributions: region.contributions.length };
    return { kind: region.kind, points: region.points.map((p: any) => [p.x, p.y]) };
  });
}

/** The answers the page has sent Rust, in order: true closed/quit, false stayed. */
function answers(e: Ed): Promise<boolean[]> {
  return e.backend((b) => b.calls.filter((c: any) => c.cmd === "quit_guard_answer").map((c: any) => c.info.proceed));
}

/** The flags the page has reported to Rust, in order: held, or not held at all. */
function flags(e: Ed): Promise<boolean[]> {
  return e.backend((b) => b.calls.filter((c: any) => c.cmd === "quit_guard_set_guarded").map((c: any) => c.info.guarded));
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
/** The gone-origin question's body (src/views/editor.ts, the owner's copy). */
const GONE_QUESTION =
  "The sticker this session was editing is no longer in the Library. Closing the editor discards this copy of the image.";

/** The missing-file question's body (src/views/editor.ts, the owner's copy, SPM-124). */
const MISSING_FILE_QUESTION =
  "The image file of the sticker this session was editing is no longer in the Library folder. " +
  "Closing the editor discards this copy of the image. To put the file back, keep editing and save with Replace.";

/**
 * Open the first sticker of `pack` with Edit, in the Pack Manager, and — when
 * `erase` is set — delete that sticker behind the app's back, as the sheet's
 * gone-origin slot does. Leaves a CLEAN session whose origin sticker is gone,
 * or still there. Returns the sticker's id.
 */
async function editFirstSticker(e: Ed, pack: string, erase: boolean): Promise<number> {
  const pm = new Pm(e);
  await e.openPack(pack);
  const id = await pm.run((b, title: string) => b.stickerIds(b.packs.find((p: any) => p.title === title).id)[0], pack);
  await e.editSticker(id);
  if (erase) await pm.run((b, sid: number) => b.deleteSticker(sid), id);
  return id;
}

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

  // A second request while the question shows opens no second question and answers nothing.
  await request(e);
  expect(await dlg.count(), "one question at a time").toBe(1);
  expect(await shown(e), "and the page does not report a second question on screen").toBe(1);
  expect(await note(e).count(), "a close's question is no quit: no ⌘Q note under the buttons").toBe(0);

  // ---- Keep editing: the app stays, the session untouched ----
  await dlg.locator("button:has-text('Keep editing')").click();
  await e.settle(250);
  expect(await dlg.count(), "the question closed").toBe(0);
  expect(await answers(e), "and Rust is told to stay").toEqual([false]);
  expect(
    await guardTraffic(e),
    "the page reported itself loaded, then the flag at boot and the edit, then the question on screen, then the answer — in that order",
  ).toEqual(["page_loaded", "set_guarded", "set_guarded", "shown", "answer"]);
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
  await request(e, true);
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
  await request(e, true);
  expect(await dlg.count(), "one question again, not two").toBe(1);
  await dlg.locator("button:has-text('Discard')").click();
  await e.settle(250);
  expect(await answers(e), "Discard answers the held quit").toEqual([false, true]);
  expect(await dlg.count(), "and no second question follows").toBe(0);
});

e2e("[SPM-115] the quit question says a second ⌘Q quits — a close's question carries no such note, and a quit joining the Editor's own question puts it there", async (e) => {
  const pm = new Pm(e);
  await pm.switchTheme("light");
  await e.tab("Editor");
  const dlg = e.page.locator("[data-slot=dialog-content]");
  await e.openImage(FIX.square);
  await e.dragDoc([256, 256], [262, 258]); // one Move layer step: unsaved changes
  expect(await e.dirty()).toBe(true);

  // ---- The Editor's own question, raised by its Close: no quit in it, no note ----
  await e.btn("Close").click();
  await dlg.waitFor();
  expect(await dlg.locator("h2").innerText()).toBe("Unsaved changes");
  expect(await note(e).count(), "a close's question is no quit: no ⌘Q note under the buttons").toBe(0);

  // ---- A quit joins that very question: the note appears on it, in place ----
  await request(e, true);
  expect(await dlg.count(), "the question already open, not a second copy").toBe(1);
  expect(await note(e).count(), "the note the quit brings").toBe(1);
  expect(await note(e).innerText(), "the owner's wording, ⌘ and all").toBe("Press ⌘Q a second time to quit");
  // The owner's contrast rule for text: at least 3:1 on the dialog, in both
  // themes. The note is the app's muted token, so it clears it easily.
  const light = await textContrast(e.page, "[data-slot=dialog-content] [data-slot=quit-note]");
  expect(light, "the note on the Light dialog").toBeGreaterThanOrEqual(3);

  // ---- Keep editing drops the quit, and the note with it ----
  await dlg.locator("button:has-text('Keep editing')").click();
  await e.settle(250);
  expect(await dlg.count()).toBe(0);
  expect(await e.dirty(), "the session kept its changes").toBe(true);

  // ---- Dark, a quit on its own: the same note, against the dark dialog ----
  await pm.switchTheme("dark");
  await e.tab("Editor");
  await request(e, true);
  await dlg.waitFor();
  expect(await note(e).innerText()).toBe("Press ⌘Q a second time to quit");
  const dark = await textContrast(e.page, "[data-slot=dialog-content] [data-slot=quit-note]");
  expect(dark, "the note on the Dark dialog").toBeGreaterThanOrEqual(3);

  await e.page.keyboard.press("Escape");
  await e.until(() => dlg.count(), (n) => n === 0);
  await e.settle(150);
  expect(await answers(e), "Esc keeps editing, as the safe choice").toEqual([false, false]);
  expect(await note(e).count(), "and the note went with the question").toBe(0);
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

e2e("[SPM-115] a clean session whose origin sticker is gone: a held close or quit asks \"Sticker no longer exists\", Keep editing answers stay, Close anyway answers proceed", async (e) => {
  const dlg = e.page.locator("[data-slot=dialog-content]");
  await editFirstSticker(e, "Cats", true);
  expect(await e.dirty(), "the session was never edited").toBe(false);
  expect(
    await flags(e),
    "but it edits a real sticker, so it is held: only the Library can say the sticker went",
  ).toEqual([false, true]);

  // ---- A held quit: the Editor's own gone-origin question, word for word ----
  await request(e, true);
  await dlg.waitFor();
  expect(await dlg.locator("h2").innerText(), "the gone-origin question, not the unsaved-changes one").toBe(
    "Sticker no longer exists",
  );
  expect(await dlg.locator("p").first().innerText()).toBe(GONE_QUESTION);
  expect((await dlg.locator("button").allInnerTexts()).map((t) => t.trim()), "Close anyway first, Keep editing the default").toEqual([
    "Close anyway",
    "Keep editing",
  ]);
  expect(await note(e).innerText(), "the quit's question promises the second press").toBe(
    "Press ⌘Q a second time to quit",
  );
  expect(await shown(e), "and it reports the question on screen").toBe(1);

  // ---- Keep editing: the app stays, the session with it ----
  await dlg.locator("button:has-text('Keep editing')").click();
  await e.settle(250);
  expect(await dlg.count(), "the question closed").toBe(0);
  expect(await answers(e), "Rust is told to stay").toEqual([false]);
  expect(await e.page.locator(".editor-workspace:not([hidden])").count(), "the session is still open").toBe(1);

  // ---- A held close: the same question, and no note (the note names ⌘Q) ----
  await request(e);
  await dlg.waitFor();
  expect(await dlg.locator("h2").innerText(), "the red button asks it too").toBe("Sticker no longer exists");
  expect(await note(e).count(), "a close's question is no quit: no ⌘Q note under the buttons").toBe(0);
  await dlg.locator("button:has-text('Keep editing')").click();
  await e.settle(250);
  expect(await answers(e)).toEqual([false, false]);

  // ---- Close anyway: the quit goes through, once ----
  await request(e, true);
  await dlg.waitFor();
  await dlg.locator("button:has-text('Close anyway')").click();
  await e.settle(250);
  expect(await answers(e), "Close anyway lets the quit through").toEqual([false, false, true]);
  expect(await dlg.count(), "with no second question after it").toBe(0);
});

e2e("[SPM-124] a clean session whose origin sticker's file was deleted from the Library folder: the Editor's Close, a held close and a held quit ask \"Sticker file is missing\", Keep editing stays, Close anyway proceeds", async (e) => {
  const dlg = e.page.locator("[data-slot=dialog-content]");
  const id = await editFirstSticker(e, "Cats", false);
  const pm = new Pm(e);
  // The file goes behind the app's back; the sticker row is still in its pack.
  await pm.run((b, sid: number) => b.dropStickerFile(sid), id);
  expect(await e.dirty(), "the session was never edited").toBe(false);

  // ---- The Editor's own Close: its own question, not the gone-sticker one ----
  await e.btn("Close").click();
  await dlg.waitFor();
  expect(await dlg.locator("h2").innerText(), "the missing-file question, not 'Sticker no longer exists'").toBe("Sticker file is missing");
  expect(await dlg.locator("p").first().innerText()).toBe(MISSING_FILE_QUESTION);
  expect((await dlg.locator("button").allInnerTexts()).map((t) => t.trim()), "the same buttons as the other questions").toEqual([
    "Close anyway",
    "Keep editing",
  ]);
  await dlg.locator("button:has-text('Keep editing')").click();
  await e.settle(250);
  expect(await dlg.count()).toBe(0);
  expect(await e.page.locator(".editor-workspace:not([hidden])").count(), "Keep editing keeps the session").toBe(1);

  // ---- A held quit: the same question, with the ⌘Q note ----
  await request(e, true);
  await dlg.waitFor();
  expect(await dlg.locator("h2").innerText()).toBe("Sticker file is missing");
  expect(await dlg.locator("p").first().innerText()).toBe(MISSING_FILE_QUESTION);
  expect(await note(e).innerText(), "a quit's question promises the second press").toBe("Press ⌘Q a second time to quit");
  expect(await shown(e), "and reports the question on screen").toBe(1);
  await dlg.locator("button:has-text('Keep editing')").click();
  await e.settle(250);
  expect(await answers(e), "Keep editing keeps the app open").toEqual([false]);

  // ---- A held close: the same question, no note ----
  await request(e);
  await dlg.waitFor();
  expect(await dlg.locator("h2").innerText(), "the red button asks it too").toBe("Sticker file is missing");
  expect(await note(e).count(), "a close's question is no quit: no ⌘Q note").toBe(0);
  await dlg.locator("button:has-text('Keep editing')").click();
  await e.settle(250);
  expect(await answers(e)).toEqual([false, false]);

  // ---- Close anyway on a held quit lets it through, once ----
  await request(e, true);
  await dlg.waitFor();
  await dlg.locator("button:has-text('Close anyway')").click();
  await e.settle(250);
  expect(await answers(e)).toEqual([false, false, true]);
  expect(await dlg.count(), "no second question after it").toBe(0);

  // ---- The Editor's own Close, Close anyway: ends the session ----
  await e.btn("Close").click();
  await dlg.waitFor();
  expect(await dlg.locator("h2").innerText()).toBe("Sticker file is missing");
  await dlg.locator("button:has-text('Close anyway')").click();
  await e.page.waitForSelector(".editor-empty:not([hidden])");
});

e2e("[SPM-124] Replace puts a missing file back: the question is no longer asked, and a deleted sticker asks the original gone question", async (e) => {
  const dlg = e.page.locator("[data-slot=dialog-content]");
  const id = await editFirstSticker(e, "Cats", false);
  const pm = new Pm(e);
  await pm.run((b, sid: number) => b.dropStickerFile(sid), id);
  // The file is replaced by a Replace save from this very session: the question is not asked any more.
  await e.openSave();
  expect(await e.saveDialog.locator("input[name=save-target][value=replace]").isDisabled(), "Replace stays allowed for a missing file").toBe(false);
  expect(await e.saveDialog.locator("input[name=save-target][value=replace]").isChecked()).toBe(true);
  await e.pressSave();
  expect(await e.note()).toMatch(/^Replaced #1 in “Cats”/);
  expect(await pm.run((b, sid: number) => b.files.has(b.stickerPath(b.sticker(sid))), id), "the file is back").toBe(true);
  await request(e, true);
  expect(await e.until(() => answers(e), (a) => a.length === 1), "with the file back it is answered at once").toEqual([true]);
  expect(await dlg.count(), "and no question").toBe(0);

  // The sticker itself is deleted: the gone question takes over.
  await pm.run((b, sid: number) => b.deleteSticker(sid), id);
  await e.btn("Close").click();
  await dlg.waitFor();
  expect(await dlg.locator("h2").innerText(), "a deleted sticker is 'gone'").toBe("Sticker no longer exists");
  await dlg.locator("button:has-text('Close anyway')").click();
  await e.page.waitForSelector(".editor-empty:not([hidden])");
});

e2e("[SPM-115] a clean session whose origin sticker is still there is answered at once, with no question", async (e) => {
  const dlg = e.page.locator("[data-slot=dialog-content]");
  await editFirstSticker(e, "Cats", false);
  expect(await e.dirty()).toBe(false);
  expect(await flags(e), "a clean origin session is held: the Library is asked when the request comes").toEqual([false, true]);

  await request(e, true);
  expect(await e.until(() => answers(e), (a) => a.length === 1), "answered at once").toEqual([true]);
  expect(await dlg.count(), "and no question at all: the sticker is still there").toBe(0);
  expect(await e.page.locator(".editor-workspace:not([hidden])").count(), "the session stays open").toBe(1);
});

e2e("[SPM-115] the held flag reaches Rust: guarded after an edit, still guarded by a saved origin, unguarded once Close ends the session", async (e) => {
  await e.openImage(FIX.square);
  expect(await flags(e), "nothing to ask about, reported once").toEqual([false]);
  await e.dragDoc([256, 256], [262, 258]);
  expect(await flags(e), "the edit is reported").toEqual([false, true]);

  await e.openSave();
  await e.pickPack("Cats");
  await e.pressSave();
  expect(await e.dirty(), "the save clears the unsaved changes").toBe(false);
  // The save also makes the session edit the sticker it just wrote, so the flag
  // stays up: that sticker may be deleted before the session is closed, and
  // only the Library can say. Nothing changed, so nothing was reported.
  expect(await flags(e), "a session that now edits a real sticker is still held").toEqual([false, true]);

  await e.dragDoc([256, 256], [266, 262]);
  await e.btn("Close").click();
  await e.page.locator("[data-slot=dialog-content] button:has-text('Discard')").click();
  await e.page.waitForSelector(".editor-empty:not([hidden])");
  await e.settle(150);
  expect(await flags(e), "Close leaves no session, so nothing to ask about").toEqual([false, true, false]);
});

e2e("[SPM-115] the Editor's own Close question takes Cmd+S too: Save opens above it, one dialog at a time, and the save leaves Keep editing's session saved and Discard's close going through", async (e) => {
  await e.openImage(FIX.square);
  await e.dragDoc([256, 256], [262, 258]); // one Move layer step: unsaved changes
  expect(await e.dirty()).toBe(true);
  const dlg = e.page.locator("[data-slot=dialog-content]");

  // ---- The Close's own question (a Close is a busy command, which is what this is about) ----
  await e.btn("Close").click();
  await dlg.waitFor();
  expect(await dlg.locator("h2").innerText()).toBe("Unsaved changes");

  // ---- Ctrl+S opens the Save dialog above it, though the Close still holds the toolbar busy ----
  await e.page.keyboard.press("ControlOrMeta+s");
  await e.page.waitForSelector("[data-slot=dialog-content] h2:has-text('Save sticker')");
  expect(await e.page.locator("[data-slot=dialog-content] h2").allInnerTexts(), "the save above the question, in that order").toEqual([
    "Unsaved changes",
    "Save sticker",
  ]);

  // A second Ctrl+S under it starts no second save: one Save dialog, one question.
  await e.page.keyboard.press("ControlOrMeta+s");
  await e.settle(250);
  expect(await dlg.count(), "no second save dialog").toBe(2);

  // Cancelling the save leaves the question exactly as it was.
  await dlg.locator("button:has-text('Cancel')").click();
  await e.settle(250);
  expect(await dlg.count()).toBe(1);
  expect(await dlg.locator("h2").innerText()).toBe("Unsaved changes");
  expect(await e.dirty(), "cancelled: still unsaved").toBe(true);

  // ---- Save for real under the question: the session becomes clean, the question stays up ----
  await e.openSave();
  await e.pickPack("Cats");
  await e.pressSave();
  expect(await e.dirty(), "the save cleared the unsaved changes").toBe(false);
  expect(await e.note(), "and said so under the question still on screen").toContain("Saved");
  expect(await dlg.count(), "the question is still up over the saved session").toBe(1);
  expect(await dlg.locator("h2").innerText()).toBe("Unsaved changes");

  // ---- Keep editing keeps the session, now saved ----
  await dlg.locator("button:has-text('Keep editing')").click();
  await e.settle(250);
  expect(await dlg.count(), "the question closed").toBe(0);
  expect(await e.page.locator(".editor-workspace:not([hidden])").count(), "the session is still open").toBe(1);
  expect(await e.dirty(), "and it kept the save").toBe(false);

  // ---- A save under the question does not stop its Discard: the close still goes ----
  await e.dragDoc([256, 256], [270, 268]); // unsaved again
  expect(await e.dirty()).toBe(true);
  await e.btn("Close").click();
  await dlg.waitFor();
  await e.page.keyboard.press("ControlOrMeta+s");
  await e.page.waitForSelector("[data-slot=dialog-content] h2:has-text('Save sticker')");
  await e.pressSave(); // the session now edits the sticker it saved: Replace is the default
  expect(await e.dirty(), "saved under the question").toBe(false);
  expect(await dlg.count(), "with the question still up").toBe(1);
  await dlg.locator("button:has-text('Discard')").click();
  await e.page.waitForSelector(".editor-empty:not([hidden])");
  await e.settle(150);
  expect(await dlg.count(), "Discard after the save closed the session, asking nothing more").toBe(0);
});

e2e("[SPM-115] a dialog blocks the Editor's editing shortcuts and a paste under it: Cmd+Z and Ctrl+V leave the session, its undo trail and its layers alone, Ctrl+S still opens Save above the question, Esc closes the question and nothing behind it, and both keys are live once it is gone", async (e) => {
  await e.openImage(FIX.square);
  await e.dragDoc([256, 256], [262, 258]); // one Move layer step: unsaved changes
  expect(await e.dirty()).toBe(true);
  const moved = (await e.sessionDoc()).layers[0].transform;
  /** The tools pressed in the tools panel: the shortcut's own visible effect. */
  const pressed = (): Promise<string[]> =>
    e.page.$$eval(".editor-tool-list button[aria-pressed=true]", (bs) => bs.map((b) => (b.textContent ?? "").trim()));
  expect(await pressed(), "the session starts on Move").toEqual(["Move"]);
  const dlg = e.page.locator("[data-slot=dialog-content]");

  // ---- The question is up: no editing shortcut runs ----
  await request(e);
  await dlg.waitFor();
  expect(await dlg.locator("h2").innerText()).toBe("Unsaved changes");
  await e.page.keyboard.press("ControlOrMeta+z");
  await e.page.keyboard.press("r"); // the Rectangle tool's key
  await e.settle(200);
  expect(await e.dirty(), "still unsaved: the undo never ran").toBe(true);
  expect((await e.sessionDoc()).layers[0].transform, "the layer did not move back").toEqual(moved);
  expect(await e.undoEnabled(), "and the undo trail is where it was").toBe(true);
  expect(await e.redoEnabled(), "with nothing pushed onto its other side").toBe(false);
  expect(await pressed(), "the tool key did nothing either").toEqual(["Move"]);
  expect(await dlg.count(), "the question is still up").toBe(1);
  expect(await answers(e), "and nothing was answered for it").toEqual([]);

  // ---- Ctrl+V under the question adds no layer either (SPM-115 review r8) ----
  // A synthetic paste carrying a PNG, as canvas.e2e's and rightpanel.e2e's do;
  // the real clipboard belongs to the owner.
  const layersBefore = (await e.layers()).length;
  await e.page.evaluate(() => {
    const file = (window as any).__e2e.backend.files.get("C:\\fixtures\\small.png");
    const dt = new DataTransfer();
    dt.items.add(new File([file.bytes], "clip.png", { type: "image/png" }));
    document.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
  });
  await e.settle(250);
  expect(await e.layers(), "the paste under the question added nothing").toHaveLength(layersBefore);
  expect(await dlg.count(), "and the question is still up").toBe(1);
  expect(await e.dirty(), "with the session as unsaved as it was").toBe(true);

  // ---- Ctrl+S is the one key that still works under it (the owner's rule) ----
  await e.page.keyboard.press("ControlOrMeta+s");
  await e.page.waitForSelector("[data-slot=dialog-content] h2:has-text('Save sticker')");
  expect(await dlg.count(), "the save dialog opened above the question, which stays up").toBe(2);
  expect(await e.page.locator("[data-slot=dialog-content] h2").allInnerTexts(), "in that order").toEqual([
    "Unsaved changes",
    "Save sticker",
  ]);
  await e.page.locator("[data-slot=dialog-content] button:has-text('Cancel')").click();
  await e.settle(250);
  expect(await dlg.count(), "dismissed, with the question still underneath").toBe(1);
  expect(await dlg.locator("h2").innerText()).toBe("Unsaved changes");

  // ---- The question gone: the same two keys do what they always did ----
  await dlg.locator("button:has-text('Keep editing')").click();
  await e.settle(250);
  expect(await answers(e), "Keep editing answered the held close").toEqual([false]);
  await e.page.keyboard.press("ControlOrMeta+z");
  await e.settle(200);
  expect((await e.sessionDoc()).layers[0].transform, "now the move is undone").not.toEqual(moved);
  expect(await e.dirty(), "and the session is back to clean").toBe(false);
  await e.page.keyboard.press("r");
  await e.settle(150);
  expect(await pressed(), "and the tool key is live again").toEqual(["Rectangle"]);

  // ---- Esc under the question is the dialog's own, and stops there (SPM-115 review r8) ----
  // A cut region and its tool, which the Editor's own Esc would take: it clears
  // a cut region before anything else, so the region still being there is what
  // proves the key that dismissed the question never reached the ladder.
  await e.page.keyboard.press("v"); // Move, with no dialog: live again
  await e.settle(150);
  await e.dragDoc([256, 256], [270, 268]); // one more edit: unsaved again
  await e.page.keyboard.press("r"); // Rectangle, for a cut region
  await e.settle(150);
  await e.dragDoc([200, 200], [300, 300]);
  expect(await e.dirty(), "unsaved, so the close is held").toBe(true);
  const cut = await cutRegion(e);
  expect(cut, "a cut region to lose").not.toBeNull();

  await request(e);
  await dlg.waitFor();
  expect(await dlg.locator("h2").innerText(), "the unsaved-changes question").toBe("Unsaved changes");
  await e.page.keyboard.press("Escape");
  await e.settle(250);
  expect(await dlg.count(), "Esc closed the question, its own way").toBe(0);
  expect(await answers(e), "and answered Keep editing, the safe choice").toEqual([false, false]);
  expect(await cutRegion(e), "the region behind the question is untouched").toEqual(cut);
  expect(await pressed(), "and so is the tool").toEqual(["Rectangle"]);

  // With nothing open the same key does what it always did — so the region
  // above was really there to lose, and the assertion above is not vacuous.
  await e.page.keyboard.press("Escape");
  await e.settle(200);
  expect(await cutRegion(e), "with no dialog the Editor's own Esc clears it").toBeNull();
});
