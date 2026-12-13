// Save errors (SPM-107, checklist #37k–#37o, audit G8): what the Editor's save dialogs do when
// the core refuses — the pack list, the pack read, the write — and the guard
// that keeps a thumbnail from being written into a pack that is gone. Each
// failure is the core's own shape: Tauri rejects the command with Rust's
// `Err(String)`, which `errorMessage` passes through as it stands, so the
// tests assert the core's wording, never a rewording of it.
//
// The three stages fail differently, and the tests keep them apart:
//  - the LIST (list_packs) leaves the dialog with no pack to choose, so Save
//    stays blocked on the dialog's own reason and the core's message shows;
//  - the READ (load_pack_view) is folded into "gone" by design: the sticker
//    dialog's Replace (originNow → resolveOrigin(origin, null)) and the
//    thumbnail dialog's catch both word a failed read exactly like a deleted
//    pack, so an unreadable Library looks like a deleted sticker. That is the
//    actual behavior, not a gap this test can close (save-dialog.tsx);
//  - the WRITE (editor_save_image) throws out of `submit`, so the dialog stays
//    up with the reason, its format and its pack, and the Editor keeps the
//    session and its unsaved change.
import { expect } from "bun:test";
import { e2e } from "./harness/test";
import { FIX, type Ed } from "./harness/editor";

/** What `library::open` reports when the Library's database cannot be read (a plausible list failure). */
const DB_CLOSED = "cannot open database C:\\Library\\library.db: unable to open database file";

/** What `save_commands.rs`'s TempFile::write reports when the temp file cannot be written. */
const WRITE_FAILED = "cannot write the image to a temporary file: Access is denied. (os error 5)";

/** A pack read failing with the pack there (a locked or unreadable pack folder). */
const READ_FAILED = "cannot read the pack folder C:\\Library\\cats: The device is not ready. (os error 21)";

/** The thumbnail dialog's line: the pack is gone (`save-dialog.tsx`, ThumbnailSaveBody). */
const thumbnailGone = (title: string) => `The pack “${title}” no longer exists, so the thumbnail cannot be saved.`;

/** The Replace line: the sticker is gone — and a pack that cannot be read is worded the same (resolveOrigin). */
const replaceGone =
  "Sticker #2 of “Cats” no longer exists (it was deleted or moved since it was opened), so it cannot be replaced. Save it as a new sticker instead.";

/** Whether the fake disk holds a file at `path` (a refused write leaves none). */
const stored = (e: Ed, path: string) => e.page.evaluate((p) => (window as any).__e2e.backend.files.has(p), path);

/**
 * How many calls of `cmd` the fake received. Read through one page argument named
 * `c`, because a closure the page runs cannot see the test's own variables.
 */
const calls = (e: Ed, cmd: string) =>
  e.page.evaluate((name) => (window as any).__e2e.backend.calls.filter((c: any) => c.cmd === name).length, cmd);

/** Make the pack's read fail: the fake's own lever for a failed open/load check (checkFailures). */
const failPackRead = (e: Ed, title: string, reason: string) =>
  e.page.evaluate(
    ([t, why]) => {
      const b = (window as any).__e2e.backend;
      b.checkFailures.set(b.packs.find((p: any) => p.title === t)!.id, why);
    },
    [title, reason],
  );

/** Delete the pack through the core, as a delete in another window would while the session holds it. */
const deletePack = (e: Ed, title: string) =>
  e.page.evaluate(
    (t) =>
      (window as any).__e2e.backend.handle(
        "delete_pack",
        { packId: (window as any).__e2e.backend.packs.find((p: any) => p.title === t)!.id },
        undefined,
      ),
    title,
  );

e2e("[#37k] the pack list fails: Save stays blocked, the dialog shows the core's message, Cancel still closes it", async (e) => {
  await e.openImage(FIX.square);
  // Every list_packs on this page fails, so the dialog mounts into a Library it cannot read.
  await e.fault("list_packs", DB_CLOSED, 99);
  await e.openSave();
  const save = e.saveButton;
  expect(await save.isDisabled(), "with no pack to choose, Save is blocked").toBe(true);
  expect(await e.title(save)).toBe("Choose a pack to save into");
  expect(await e.saveDialog.locator(".message").innerText(), "the cause is the core's own message").toBe(DB_CLOSED);
  // The field has nothing to offer: the failed list is empty, not stale.
  expect(await e.packField.getAttribute("placeholder")).toBe("No packs yet: create one.");
  expect(await e.refused("list_packs"), "the failure really came from the fault").toBeGreaterThan(0);
  // The block is Save's alone: the dialog still cancels, and nothing was written.
  await e.saveDialog.locator("button:has-text('Cancel')").click();
  await e.page.waitForSelector("[data-slot=dialog-content]", { state: "detached" });
  expect(await calls(e, "editor_save_image"), "nothing was sent to the core").toBe(0);
  expect(await e.backend((b) => b.stickers.length), "and no sticker was appended").toBe(3);
  expect(await e.page.locator("p.editor-message button.editor-link").count()).toBe(0);
});

e2e("[#37l] the pack read fails while the pack is fine: Replace is disabled with the gone line, and a new sticker still saves", async (e) => {
  await e.openPack("Cats");
  await e.editSticker(102);
  // The pack is there; reading it fails (the same lever a failed pack check uses).
  await failPackRead(e, "Cats", READ_FAILED);
  await e.openSave();
  const dlg = e.saveDialog;
  const replace = dlg.locator("input[name=save-target][value=replace]");
  expect(await replace.isDisabled(), "a pack that cannot be read blocks Replace").toBe(true);
  // The actual behavior: an unreadable pack and a deleted sticker are one case in the dialog.
  expect(await dlg.locator(".message").innerText()).toBe(replaceGone);
  expect(await e.title(dlg.locator("label.pm-check:has(input[value=replace])"))).toBe(replaceGone);
  expect(await dlg.locator("input[name=save-target][value=new]").isChecked(), "the safe choice is taken for the user").toBe(true);
  // Only Replace is refused: the pack list still answers, so a new sticker saves.
  await e.pickPack("Cats");
  expect(await e.saveButton.isEnabled()).toBe(true);
  await e.pressSave();
  expect(await e.note()).toMatch(/^Saved as 004\.png, sticker #4 of “Cats”/);
  expect(await e.backend((b) => b.lastSave)).toMatchObject({ target: { kind: "append" } });
});

e2e("[#37m] the thumbnail's pack read fails: Save is blocked with the pack-gone line, and nothing is written", async (e) => {
  await e.openPack("Cats");
  await e.openThumbnailSession(FIX.photo);
  // A 100x100 canvas: the size rule is met, so the guard alone would keep this save back.
  await e.btn("Fit in 100").click();
  await e.settle(300);
  await failPackRead(e, "Cats", READ_FAILED);
  await e.openSave("Save thumbnail");
  const line = thumbnailGone("Cats");
  expect(await e.saveDialog.locator(".message").innerText(), "the core's failure reads as the pack being gone").toBe(line);
  expect(await e.saveButton.isDisabled(), "Save is blocked").toBe(true);
  expect(await e.title(e.saveButton)).toBe(line);
  expect(await e.saveDialog.innerText(), "the dialog still names the pack it cannot save into").toContain("“Cats”");
  // Nothing was sent, and the fake disk holds the pack exactly as it was: no thumbnail, no file.
  expect(await calls(e, "editor_save_image"), "no save was even attempted").toBe(0);
  expect(await e.backend((b) => b.lastSave)).toBeNull();
  expect(await stored(e, "C:\\Library\\cats\\thumbnail.png"), "no thumbnail file was written").toBe(false);
  expect((await e.packRow("Cats"))!.thumbnail, "the pack still points at no thumbnail").toBeNull();
});

e2e("[#37n] the thumbnail's pack is deleted after the session opened: Save is blocked, and forcing it writes nothing", async (e) => {
  await e.openPack("Cats");
  await e.openThumbnailSession(FIX.photo);
  await e.btn("Fit in 100").click();
  await e.settle(300);
  // The pack goes in the core while the session holds it, as a delete in another window would.
  await deletePack(e, "Cats");
  await e.openSave("Save thumbnail");
  const line = thumbnailGone("Cats");
  expect(await e.saveDialog.locator(".message").innerText()).toBe(line);
  expect(await e.saveButton.isDisabled()).toBe(true);
  expect(await e.title(e.saveButton)).toBe(line);
  // A press on the blocked button reaches no handler at all: a disabled control fires no click,
  // so the forced click (the only way past Playwright's own enabled check) changes nothing.
  await e.saveDialog.locator("button:has-text('Save')").first().click({ force: true });
  await e.settle(400);
  expect(await e.saveDialog.count(), "the dialog is still up").toBe(1);
  expect(await calls(e, "editor_save_image"), "the core was never asked to save").toBe(0);
  expect(await e.backend((b) => b.lastSave)).toBeNull();
  expect(await stored(e, "C:\\Library\\cats\\thumbnail.png")).toBe(false);
});

e2e("[#37o] the write fails: the reason stays in the dialog with the chosen format and pack, the Editor keeps its session, and a second Save writes it", async (e) => {
  await e.openImage(FIX.square);
  await e.dragDoc([256, 256], [262, 258]); // a change, so "unsaved" means something
  await e.openSave();
  await e.pickPack("Cats");
  await e.chooseFormat("webp");
  await e.fault("editor_save_image", WRITE_FAILED); // the write itself fails, once
  await e.pressSave();
  // The dialog stayed, with the core's reason on its own line.
  expect(await e.saveDialog.count(), "a failed save keeps the dialog up").toBe(1);
  expect(await e.saveDialog.locator(".message").innerText()).toBe(WRITE_FAILED);
  expect(await e.checkedFormat(), "the format picked for this save is kept").toBe("webp");
  expect(await e.packField.inputValue(), "and the pack it was going into").toBe("Cats");
  // The Editor behind it is untouched: the session is open with its unsaved change.
  expect(await e.page.locator(".editor-workspace:not([hidden])").count()).toBe(1);
  expect(await e.dirty()).toBe(true);
  // Nothing reached the fake: the refused call never left the page, so no row and no file.
  expect(await e.refused("editor_save_image"), "the write was attempted and refused").toBe(1);
  expect(await e.backend((b) => b.lastSave)).toBeNull();
  expect(await e.backend((b) => b.stickers.length)).toBe(3);
  expect(await stored(e, "C:\\Library\\cats\\004.webp"), "no file was written").toBe(false);
  expect(await e.page.locator("p.editor-message button.editor-link").count()).toBe(0);
  // The failure was the core's, not the dialog's state: the next Save goes through.
  await e.pressSave();
  expect(await e.page.locator("[data-slot=dialog-content]").count()).toBe(0);
  expect(await e.note()).toMatch(/^Saved as 004\.webp, sticker #4 of “Cats”/);
  expect(await e.backend((b) => b.lastSave)).toMatchObject({ format: "webp", target: { kind: "append" } });
  expect(await stored(e, "C:\\Library\\cats\\004.webp"), "the retry wrote the file").toBe(true);
  expect(await e.dirty(), "and cleared the unsaved change").toBe(false);
});

e2e("[#37p] the pack is full (999): Save is refused with the core's message in the dialog, and nothing is written", async (e) => {
  await e.backend((b) => b.addBigPack("Full", "full", 999));
  await e.openImage(FIX.square);
  await e.openSave();
  await e.pickPack("Full");
  await e.pressSave();
  expect(await e.saveDialog.count(), "a refused save keeps the dialog up").toBe(1);
  expect(await e.saveDialog.locator(".message").innerText()).toBe("You are 879 stickers over the 120-sticker limit; this pack can't take any more.");
  expect(await e.backend((b) => b.lastSave)).toMatchObject({ target: { kind: "append" } });
  expect(await stored(e, "C:\\Library\\full\\1000.png")).toBe(false);
  expect(await e.backend((b) => b.stickers.filter((s: any) => s.packId === b.packs.find((p: any) => p.title === "Full").id).length)).toBe(999);
});
