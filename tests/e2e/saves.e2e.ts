// Checklist "Saving" (items 37-41), against the fake Library: the UI side of
// each save path (wording, picker, disabled Replace and its reason, size flow,
// links). The Rust encode/write itself is the owner's/Rust tests' to judge.
import { expect } from "bun:test";
import { e2e } from "./harness/test";
import { FIX, formatSize, type Ed } from "./harness/editor";

const lastSave = (e: Ed) => e.backend((b) => b.lastSave);

e2e("[#37a] save as a new sticker: the pack picker, the format default, the note, and the file it writes", async (e) => {
  const cats = (await e.packRow("Cats"))!;
  await e.openImage(FIX.square);
  await e.dragDoc([256, 256], [262, 258]); // a change, so "unsaved" means something
  expect(await e.dirty(), "the session has unsaved changes before the save").toBe(true);
  await e.openSave();
  expect(await e.checkedFormat(), "PNG by default").toBe("png");
  // no pack chosen yet: Save is blocked and says why
  const save = e.saveButton;
  expect(await save.isDisabled()).toBe(true);
  expect(await e.title(save)).toBe("Choose a pack to save into");
  expect(await e.saveDialog.innerText()).toContain("The sticker goes to the end of the pack, without emoji.");
  await e.pickPack("Cats");
  expect(await save.isEnabled()).toBe(true);
  await e.pressSave();
  expect(await e.page.locator("[data-slot=dialog-content]").count()).toBe(0);
  // what the core was asked for, and what it left on disk: the appended sticker, its file, its bytes
  const sticker = await e.lastSticker();
  expect(sticker, "a sticker was appended").toMatchObject({ packId: cats.id, position: 4, format: "png", emojiString: "" });
  const file = await e.storedAt(`C:\\Library\\cats\\${sticker!.fileName}`);
  expect(file, "the appended file is in the pack's folder").not.toBeNull();
  expect(file!.png, "the stored bytes are a real PNG").toBe(true);
  expect([file!.width, file!.height], "the stored image is the 512 canvas").toEqual([512, 512]);
  expect(await e.note(), "the note names the file, the slot, the pack and the bytes' size").toBe(
    `Saved as ${sticker!.fileName}, sticker #4 of “Cats” (${formatSize(file!.size)}). Give it an Emoji String in the Emoji tab or the Pack Manager.`,
  );
  expect(await e.page.locator("p.editor-message button.editor-link").innerText()).toBe("Show in Pack Manager");
  expect(await lastSave(e)).toMatchObject({ format: "png", target: { kind: "append", packId: cats.id }, emojiString: "" });
  expect(await e.dirty(), "the save clears the unsaved changes").toBe(false);
  // the session now edits the saved sticker: the next save offers to replace it
  await e.openSave();
  expect(await e.saveDialog.innerText()).toContain("Replace #4 in “Cats”");
  await e.saveDialog.locator("button:has-text('Cancel')").click();
});

e2e("[#37b] save as new carries the staged Emoji String", async (e) => {
  await e.openImage(FIX.square);
  await e.layerTab("Emoji");
  await e.page.locator("textarea.editor-emoji-input").fill("🎉😎");
  await e.page.keyboard.press("Enter");
  await e.settle(150);
  await e.openSave();
  expect(await e.saveDialog.innerText()).toContain("The sticker goes to the end of the pack, with its emoji.");
  await e.pickPack("Cats");
  await e.pressSave();
  expect(await lastSave(e)).toMatchObject({ emojiString: "🎉😎" });
  expect(await e.note()).not.toContain("Give it an Emoji String");
});

e2e("[#37c] replace the origin sticker: Replace is the default, the note says Replaced, the Library keeps one sticker per slot", async (e) => {
  await e.openPack("Cats");
  await e.editSticker(102);
  const before = await e.backend((b) => b.stickers.length);
  await e.openSave();
  const dlg = e.saveDialog;
  expect(await dlg.innerText()).toContain("Replace #2 in “Cats”");
  expect(await dlg.locator("input[name=save-target][value=replace]").isChecked()).toBe(true);
  // the pack picker is hidden while replacing
  expect(await dlg.locator(".editor-save-pack").isVisible()).toBe(false);
  await e.pressSave();
  expect(await e.note()).toBe("Replaced #2 in “Cats”.");
  expect(await lastSave(e)).toMatchObject({ target: { kind: "replace", stickerId: 102 } });
  expect(await e.backend((b) => b.stickers.length)).toBe(before);
  expect(await e.page.locator("p.editor-message button.editor-link").count()).toBe(1);
  // "Save as a new sticker" instead: picker shows, Save blocked until a pack is chosen
  await e.openSave();
  await dlg.locator("label:has-text('Save as a new sticker')").click();
  expect(await dlg.locator(".editor-save-pack").isVisible()).toBe(true);
});

// The saved note's link (the thumbnail slot, and the pack gone afterwards) is
// #39's and #40a's; this one owns what the thumbnail save itself did.
e2e("[#37d] save the thumbnail: the dialog names the pack and the save writes the pack's own thumbnail file", async (e) => {
  const cats = (await e.packRow("Cats"))!;
  await e.openPack("Cats");
  await e.openThumbnailSession(FIX.photo);
  expect(await e.readout()).toContain("100×100");
  // photo.png on a 100x100 canvas: Fit in 100
  await e.btn("Fit in 100").click();
  await e.settle(300);
  await e.openSave("Save thumbnail");
  expect(await e.saveDialog.innerText()).toContain("“Cats”");
  expect(await e.checkedFormat()).toBe("png");
  expect(await e.saveButton.isEnabled()).toBe(true);
  await e.pressSave();
  const file = await e.storedAt("C:\\Library\\cats\\thumbnail.png");
  expect(file, "the thumbnail file is in the pack's folder").not.toBeNull();
  expect(file!.png, "the stored bytes are a real PNG").toBe(true);
  expect([file!.width, file!.height], "the stored image is 100x100").toEqual([100, 100]);
  expect((await e.packRow("Cats"))!.thumbnail, "the pack points at the new file").toBe("thumbnail.png");
  expect(await e.note(), "the note names the pack, the file and the bytes' size").toBe(
    `Thumbnail of “Cats” saved as thumbnail.png (${formatSize(file!.size)}).`,
  );
  expect(await lastSave(e)).toMatchObject({ target: { kind: "thumbnail", packId: cats.id }, width: 100, height: 100, format: "png" });
});

e2e("[#37e] decline: a PNG over the cap offers WEBP; Cancel keeps the PNG radio selected, says so in the dialog and saves nothing", async (e) => {
  await e.setSizes({ png: [600 * 1024] });
  await e.openImage(FIX.square);
  await e.openSave();
  await e.pickPack("Cats");
  const stickersBefore = await e.backend((b) => b.stickers.length);
  await e.pressSave();
  await e.page.waitForSelector("[data-slot=dialog-content] h2:has-text('Too large as PNG')");
  const text = await e.page.locator("[data-slot=dialog-content]").last().innerText();
  expect(text).toContain("As PNG this image is 600.0 KB, over the 512 KB limit, and PNG has no quality setting to shrink it.");
  expect(text).toContain("Save it as WEBP instead?");
  const buttons = (await e.page.locator("[data-slot=dialog-content]").last().locator("button").allInnerTexts()).map((t) => t.trim());
  expect(buttons).toEqual(["Save as WEBP", "Cancel"]);
  await e.page.locator("[data-slot=dialog-content]").last().locator("button:has-text('Cancel')").click();
  await e.settle(300);
  expect(await e.saveDialog.locator(".message").innerText()).toBe("Not saved: as PNG it is 600.0 KB, over the 512 KB limit. Choose WEBP, or simplify the image.");
  // the dialog came back still on PNG: declining did not switch the format
  expect(await e.checkedFormat(), "the PNG half is still the selected format").toBe("png");
  expect(await e.saveDialog.locator("input[name=save-format][value=webp]").isChecked()).toBe(false);
  expect(await e.backend((b) => b.stickers.length)).toBe(stickersBefore);
  expect(await e.page.locator("p.editor-message button.editor-link").count(), "no saved note").toBe(0);
});

e2e("[#37f] gone origin: Replace is disabled with the reason, Save as a new sticker still works", async (e) => {
  await e.openPack("Cats");
  await e.backend((b) => b.vanishOnImport.add(102));
  await e.editSticker(102);
  await e.openSave();
  const dlg = e.saveDialog;
  const replace = dlg.locator("input[name=save-target][value=replace]");
  expect(await replace.isDisabled()).toBe(true);
  const reason = "Sticker #2 of “Cats” no longer exists (it was deleted or moved since it was opened), so it cannot be replaced. Save it as a new sticker instead.";
  expect(await dlg.locator(".message").innerText()).toBe(reason);
  expect(await e.title(dlg.locator("label.pm-check:has(input[value=replace])"))).toBe(reason);
  expect(await dlg.locator("input[name=save-target][value=new]").isChecked()).toBe(true);
  await e.pickPack("Cats");
  await e.pressSave();
  // the vanished sticker left two in the pack, so the new one is #3
  expect(await e.note()).toMatch(/^Saved as 003\.png, sticker #3 of “Cats”/);
  expect(await lastSave(e)).toMatchObject({ target: { kind: "append" } });
});

e2e("[#38a] a PNG over the cap: Save as WEBP is offered and saves as WEBP", async (e) => {
  await e.setSizes({ png: [600 * 1024], webp: [100 * 1024] });
  await e.openImage(FIX.square);
  await e.openSave();
  await e.pickPack("Cats");
  await e.pressSave();
  await e.page.waitForSelector("[data-slot=dialog-content] h2:has-text('Too large as PNG')");
  await e.page.locator("[data-slot=dialog-content]").last().locator("button:has-text('Save as WEBP')").click();
  await e.page.waitForSelector("[data-slot=dialog-content]", { state: "detached" });
  expect(await lastSave(e)).toMatchObject({ format: "webp" });
  expect(await e.note()).toMatch(/^Saved as 004\.webp, sticker #4 of “Cats” \(100\.0 KB, WEBP quality 100\)\./);
});

e2e("[#38b] even WEBP too large: the give-up question; Maybe I can fix it returns to the Editor, Nah fuck it closes it", async (e) => {
  await e.setSizes({ png: [600 * 1024], webp: [700 * 1024] });
  for (const choice of ["Maybe I can fix it", "Nah fuck it"]) {
    if ((await e.layers()).length === 0 && (await e.page.locator(".editor-empty:not([hidden])").count()) === 1) await e.openImage(FIX.square);
    await e.dragDoc([256, 256], [262, 258]); // a change, so "unsaved" means something
    await e.openSave();
    await e.pickPack("Cats");
    await e.pressSave();
    await e.page.waitForSelector("[data-slot=dialog-content] h2:has-text('Too large as PNG')");
    await e.page.locator("[data-slot=dialog-content]").last().locator("button:has-text('Save as WEBP')").click();
    await e.page.waitForSelector("[data-slot=dialog-content] h2:has-text('Too large even as WEBP')");
    const give = e.page.locator("[data-slot=dialog-content]").last();
    expect(await give.innerText()).toContain(
      "Congratulations, you've somehow managed to make an image so weird that even WEBP at its lowest quality won't save below 512 KB. Go back to the editor and try to fix it, or fuck it all and start over. Up to you.",
    );
    expect((await give.locator("button").allInnerTexts()).map((t) => t.trim())).toEqual(["Maybe I can fix it", "Nah fuck it"]);
    await give.locator(`button:has-text("${choice}")`).click();
    await e.settle(400);
    if (choice === "Maybe I can fix it") {
      expect(await e.page.locator(".editor-workspace:not([hidden])").count(), "back in the Editor, session intact").toBe(1);
      expect(await e.dirty()).toBe(true);
    } else {
      expect(await e.page.locator(".editor-empty:not([hidden])").count(), "the session is closed at once").toBe(1);
    }
  }
});

e2e("[#38c] the import cap question: an image over 2000 px offers Scale to fit or Cancel", async (e) => {
  await e.answerDialog(FIX.huge);
  await e.page.locator(".editor-empty button.primary").click();
  const dlg = e.page.locator("[data-slot=dialog-content]");
  await dlg.waitFor();
  expect(await dlg.locator("h2").innerText()).toBe("Image too large");
  expect(await dlg.innerText()).toContain("This image is 2100×300, larger than 2000×2000.");
  await dlg.locator("button:has-text('Cancel')").click();
  await e.settle(300);
  expect((await e.layers()).length).toBe(0);
  await e.answerDialog(FIX.huge);
  await e.page.locator(".editor-empty button.primary").click();
  await dlg.waitFor();
  await dlg.locator("button:has-text('Scale to fit')").click();
  await e.page.waitForSelector(".editor-workspace:not([hidden])");
  await e.settle(300);
  const doc = await e.sessionDoc();
  expect(doc.layers[0].w).toBe(2000);
  expect(doc.layers[0].h).toBe(286);
});

e2e("[#39] the saved note's link opens the Pack Manager at the sticker, and at the thumbnail", async (e) => {
  await e.openImage(FIX.square);
  await e.openSave();
  await e.pickPack("Cats");
  await e.pressSave();
  await e.page.locator("p.editor-message button.editor-link").click();
  await e.page.waitForSelector(".pm-grid");
  expect(await e.activeTab()).toContain("Pack Manager");
  const id = await e.backend((b) => b.stickers.at(-1)!.id);
  expect(await e.page.locator(`.pm-tile[data-id='${id}']`).getAttribute("aria-selected")).toBe("true");
  expect(await e.page.locator(".pm-detail").innerText()).toContain("#4");
  // thumbnail variant
  await e.tab("Editor");
  await e.btn("Close").click();
  await e.page.waitForSelector(".editor-empty:not([hidden])");
  await e.openPack("Cats");
  await e.openThumbnailSession(FIX.photo);
  await e.btn("Fit in 100").click();
  await e.settle(300);
  await e.openSave("Save thumbnail");
  await e.pressSave();
  expect(await e.page.locator("p.editor-message button.editor-link").innerText()).toBe("Show in Pack Manager");
  await e.page.locator("p.editor-message button.editor-link").click();
  await e.page.waitForSelector(".pm-grid");
  expect(await e.activeTab()).toContain("Pack Manager");
  expect(await e.page.locator(".pm-thumb-slot").getAttribute("aria-selected")).toBe("true");
});

/** Settings -> "Re-point to another Library…": answers the db picker and waits for the re-boot. */
async function repoint(e: Ed): Promise<void> {
  await e.backend((b) => b.addLibraryDir("D:\\Restored")); // the fake core validates the folder it is pointed at
  await e.tab("Settings");
  await e.answerDialog("D:\\Restored\\library.db");
  await e.page.locator("button:has-text('Re-point to another Library')").click();
  await e.settle(800);
}

e2e("[#40a] after a Settings re-point the saved note's links report the sticker gone (sticker and thumbnail)", async (e) => {
  await e.openImage(FIX.square);
  await e.openSave();
  await e.pickPack("Cats");
  await e.pressSave();
  const link = e.page.locator("p.editor-message button.editor-link");
  expect(await link.count()).toBe(1);
  await repoint(e);
  await e.tab("Editor");
  // the session is still open; its note and link are still on screen
  expect(await link.count()).toBe(1);
  await link.click();
  await e.settle(250);
  expect(await e.activeTab()).toBe("Editor");
  expect(await e.say()).toBe("Sticker #4 of “Cats” no longer exists (it was saved into the Library used before).");

  // thumbnail variant (closing a clean session whose origin is gone asks first)
  await e.btn("Close").click();
  await e.page.locator("[data-slot=dialog-content] button:has-text('Close anyway')").click();
  await e.page.waitForSelector(".editor-empty:not([hidden])");
  await e.openPack("Cats");
  await e.openThumbnailSession(FIX.photo);
  await e.btn("Fit in 100").click();
  await e.settle(300);
  await e.openSave("Save thumbnail");
  await e.pressSave();
  await repoint(e);
  await e.tab("Editor");
  await e.page.locator("p.editor-message button.editor-link").click();
  await e.settle(250);
  expect(await e.activeTab()).toBe("Editor");
  expect(await e.say()).toBe("The pack “Cats” no longer exists (it belongs to the Library used before).");
});

e2e("[#40b] re-pointing while an Edit session is off screen: switching back finds the Emoji box disabled and Replace refused at once", async (e) => {
  await e.openPack("Cats");
  await e.editSticker(102);
  await repoint(e);
  await e.tab("Editor");
  await e.layerTab("Emoji");
  const box = e.page.locator("textarea.editor-emoji-input");
  expect(await box.isDisabled()).toBe(true);
  expect(await e.title(box)).toBe("Emoji String — This sticker belongs to the Library used before, so its Emoji String cannot be edited.");
  await e.openSave();
  const dlg = e.saveDialog;
  expect(await dlg.locator("input[name=save-target][value=replace]").isDisabled()).toBe(true);
  expect(await dlg.locator(".message").innerText()).toBe(
    "Sticker #2 of “Cats” belongs to the Library used before, so it cannot be replaced. Save it as a new sticker instead.",
  );
});

e2e("[#41] after saving as WEBP the next save dialog starts on WEBP (also for a fresh session)", async (e) => {
  await e.openImage(FIX.square);
  await e.openSave();
  expect(await e.checkedFormat()).toBe("png");
  await e.pickPack("Cats");
  await e.chooseFormat("webp");
  await e.pressSave();
  expect(await e.note()).toMatch(/^Saved as 004\.webp/);
  // same session: it now edits the saved WEBP sticker; its dialog starts on WEBP
  await e.openSave();
  expect(await e.checkedFormat()).toBe("webp");
  await e.saveDialog.locator("button:has-text('Cancel')").click();
  // a brand-new session (no origin): the format memory, not the sticker, decides
  await e.btn("Close").click();
  await e.page.waitForSelector(".editor-empty:not([hidden])");
  await e.openImage(FIX.square);
  await e.openSave();
  expect(await e.checkedFormat()).toBe("webp");
  await e.chooseFormat("png");
  await e.pickPack("Cats");
  await e.pressSave();
  expect(await e.note()).toMatch(/^Saved as 005\.png/);
  await e.btn("Close").click();
  await e.page.waitForSelector(".editor-empty:not([hidden])");
  await e.openImage(FIX.square);
  await e.openSave();
  expect(await e.checkedFormat(), "after a PNG save it goes back to PNG").toBe("png");
});
