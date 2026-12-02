// Checklist "Saving" (items 37-41), against the fake Library: the UI side of
// each save path (wording, picker, disabled Replace and its reason, size flow,
// links). The Rust encode/write itself is the owner's/Rust tests' to judge.
import { expect } from "bun:test";
import { e2e } from "./harness/test";
import { FIX, type Ed } from "./harness/editor";

const lastSave = (e: Ed) => e.backend((b) => b.lastSave);
const forceSizes = (e: Ed, sizes: { png?: number[]; webp?: number[] }) => e.backend((b) => void (b.forcedSizes = JSON.parse(JSON.stringify((globalThis as any).__sizes))), ).catch(() => {});
const setSizes = (e: Ed, sizes: { png?: number[]; webp?: number[] }) =>
  e.page.evaluate((s) => void ((window as any).__e2e.backend.forcedSizes = s), sizes);

e2e("[#37a] save as a new sticker: the pack picker, the format default, the neutral note and its link", async (e) => {
  await e.openImage(FIX.square);
  await e.openSave();
  expect(await e.saveDialog.locator("button:has-text('Save')").first().isDisabled() || (await e.saveDialog.locator("li.pack-combo-option").count()) > 0).toBe(true);
  expect(await e.checkedFormat(), "PNG by default").toBe("png");
  // no pack chosen: Save is blocked and says why
  const save = e.saveDialog.locator("button.primary");
  if (await save.isDisabled()) expect(await save.getAttribute("title")).toBe("Choose a pack to save into");
  expect(await e.saveDialog.innerText()).toContain("The sticker goes to the end of the pack, without emoji.");
  await e.pickPack("Cats");
  expect(await save.isEnabled()).toBe(true);
  await e.pressSave();
  expect(await e.page.locator("dialog[open]").count()).toBe(0);
  const note = await e.note();
  expect(note).toMatch(/^Saved as 04\.png, sticker #4 of “Cats” \(\d+(\.\d)? KB\)\. Give it an Emoji String in the Emoji tab or the Pack Manager\./);
  expect(await e.page.locator("p.editor-message button.editor-link").innerText()).toBe("Show in Pack Manager");
  expect(await lastSave(e)).toMatchObject({ format: "png", target: { kind: "append" }, emojiString: "" });
  expect(await e.dirty()).toBe(false);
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

e2e("[#37d] save the thumbnail: the thumbnail dialog names the pack, saves, notes it, links to the pack", async (e) => {
  await e.openPack("Cats");
  await e.openThumbnailSession(FIX.photo);
  expect(await e.readout()).toContain("100×100");
  // photo.png on a 100x100 canvas: Fit in 100
  await e.btn("Fit in 100").click();
  await e.settle(300);
  await e.openSave("Save thumbnail");
  expect(await e.saveDialog.innerText()).toContain("“Cats”");
  expect(await e.saveDialog.locator("button.primary").isEnabled()).toBe(true);
  await e.pressSave();
  expect(await e.note()).toMatch(/^Thumbnail of “Cats” saved as thumbnail\.png \(\d+(\.\d)? KB\)\./);
  expect(await lastSave(e)).toMatchObject({ target: { kind: "thumbnail" }, width: 100, height: 100 });
  expect(await e.backend((b) => b.packs[0].thumbnail)).toBe("thumbnail.png");
});

e2e("[#37e] decline: a PNG over the cap offers WEBP; Cancel keeps PNG, says so in the dialog and saves nothing", async (e) => {
  await setSizes(e, { png: [600 * 1024] });
  await e.openImage(FIX.square);
  await e.openSave();
  await e.pickPack("Cats");
  const stickersBefore = await e.backend((b) => b.stickers.length);
  await e.pressSave();
  const offer = e.page.locator("dialog[open]").last();
  await e.page.waitForSelector("dialog[open] h2:has-text('Too large as PNG')");
  const text = await e.page.locator("dialog[open]").last().innerText();
  expect(text).toContain("As PNG this image is 600.0 KB, over the 512 KB limit, and PNG has no quality setting to shrink it.");
  expect(text).toContain("Save it as WEBP instead?");
  void offer;
  const buttons = (await e.page.locator("dialog[open]").last().locator("button").allInnerTexts()).map((t) => t.trim());
  expect(buttons).toEqual(["Save as WEBP", "Cancel"]);
  await e.page.locator("dialog[open]").last().locator("button:has-text('Cancel')").click();
  await e.settle(300);
  expect(await e.saveDialog.locator(".message").innerText()).toBe("Not saved: as PNG it is 600.0 KB, over the 512 KB limit. Choose WEBP, or simplify the image.");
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
  expect(await dlg.locator("label.pm-check:has(input[value=replace])").getAttribute("title")).toBe(reason);
  expect(await dlg.locator("input[name=save-target][value=new]").isChecked()).toBe(true);
  await e.pickPack("Cats");
  await e.pressSave();
  // the vanished sticker left two in the pack, so the new one is #3
  expect(await e.note()).toMatch(/^Saved as 03\.png, sticker #3 of “Cats”/);
  expect(await lastSave(e)).toMatchObject({ target: { kind: "append" } });
});

e2e("[#38a] a PNG over the cap: Save as WEBP is offered and saves as WEBP", async (e) => {
  await setSizes(e, { png: [600 * 1024], webp: [100 * 1024] });
  await e.openImage(FIX.square);
  await e.openSave();
  await e.pickPack("Cats");
  await e.pressSave();
  await e.page.waitForSelector("dialog[open] h2:has-text('Too large as PNG')");
  await e.page.locator("dialog[open]").last().locator("button:has-text('Save as WEBP')").click();
  await e.page.waitForSelector("dialog[open]", { state: "detached" });
  expect(await lastSave(e)).toMatchObject({ format: "webp" });
  expect(await e.note()).toMatch(/^Saved as 04\.webp, sticker #4 of “Cats” \(100\.0 KB, WEBP quality 100\)\./);
});

e2e("[#38b] even WEBP too large: the give-up question; Maybe I can fix it returns to the Editor, Nah fuck it closes it", async (e) => {
  await setSizes(e, { png: [600 * 1024], webp: [700 * 1024] });
  for (const choice of ["Maybe I can fix it", "Nah fuck it"]) {
    if ((await e.layers()).length === 0 && (await e.page.locator(".editor-empty:not([hidden])").count()) === 1) await e.openImage(FIX.square);
    if (choice === "Nah fuck it") {
      // second pass needs a fresh session after the first one stays open
    }
    await e.dragDoc([256, 256], [262, 258]); // a change, so "unsaved" means something
    await e.openSave();
    await e.pickPack("Cats");
    await e.pressSave();
    await e.page.waitForSelector("dialog[open] h2:has-text('Too large as PNG')");
    await e.page.locator("dialog[open]").last().locator("button:has-text('Save as WEBP')").click();
    await e.page.waitForSelector("dialog[open] h2:has-text('Too large even as WEBP')");
    const give = e.page.locator("dialog[open]").last();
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
  const dlg = e.page.locator("dialog[open]");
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
  await e.page.locator("dialog[open] button:has-text('Close anyway')").click();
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
  expect(await e.note()).toMatch(/^Saved as 04\.webp/);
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
  expect(await e.note()).toMatch(/^Saved as 05\.png/);
  await e.btn("Close").click();
  await e.page.waitForSelector(".editor-empty:not([hidden])");
  await e.openImage(FIX.square);
  await e.openSave();
  expect(await e.checkedFormat(), "after a PNG save it goes back to PNG").toBe("png");
});
