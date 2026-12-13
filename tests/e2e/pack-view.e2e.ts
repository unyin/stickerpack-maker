// CHECKLIST "Pack view" (PV-01..PV-19, with PV-06b and PV-18b, plus the SPM-103 emoji-count leg), against the fake Library. Every test
// name starts with its id (tests/e2e/CHECKLIST.md). SPEC §5 is the reference for
// the behaviour asserted here; the fake models the Rust contracts.
import { expect } from "bun:test";
import { e2e } from "./harness/test";
import { CLICK_HINT, FILES } from "./harness/platform-text";
import type { Ed } from "./harness/editor";
import { callsOf, disk, Pm } from "./harness/pack-manager";
import cases from "../../src/shared/emoji-count-cases.json";

/** The pack view of "Cats" (the page's seed pack: 3 stickers, no thumbnail). */
async function openCats(e: Ed): Promise<Pm> {
  const pm = new Pm(e);
  await pm.showList();
  await pm.openByRowClick("Cats");
  return pm;
}

e2e("[PV-01] Title: Enter commits it; an empty or over-long Title is refused and the field reverts", async (e) => {
  const pm = await openCats(e);
  expect(await pm.titleInput.inputValue()).toBe("Cats");
  // A valid edit commits on Enter (the field blurs, its change event stores it).
  await pm.titleInput.fill("Cats Two");
  await pm.titleInput.press("Enter");
  await pm.settle(350);
  expect(await callsOf(pm, "set_pack_title")).toHaveLength(1);
  expect(await pm.titleInput.inputValue()).toBe("Cats Two");
  expect(await pm.message()).toBe("");
  // The tab names the pack it now shows.
  expect(await e.page.locator('button.nav-btn[data-active] .tab-pack').innerText()).toBe("Cats Two");

  // Empty: refused with the reason, and the stored Title is written back.
  await pm.titleInput.fill("");
  await pm.titleInput.press("Enter");
  await pm.settle(350);
  expect(await pm.message()).toBe("Enter a Title.");
  expect(await pm.titleInput.inputValue()).toBe("Cats Two");
  expect(await pm.titleInput.getAttribute("aria-invalid")).toBe("false");
  // The keystroke already flagged the field while it was invalid.
  await pm.titleInput.fill("");
  await pm.settle(150);
  expect(await pm.titleInput.getAttribute("aria-invalid")).toBe("true");

  // Over the 64-character limit: refused with the count.
  await pm.titleInput.fill("x".repeat(70));
  await pm.titleInput.press("Enter");
  await pm.settle(350);
  expect(await pm.message()).toBe("The Title is 70 characters; the limit is 64.");
  expect(await pm.titleInput.inputValue()).toBe("Cats Two");
  expect(await callsOf(pm, "set_pack_title")).toHaveLength(1);
});

e2e("[PV-02] Short Name: editable in Draft (it renames the pack folder), refused when the slug is invalid", async (e) => {
  const pm = await openCats(e);
  expect(await pm.shortNameInput.isEnabled()).toBe(true);
  expect(await pm.lockNote.innerText()).toBe("");
  expect(await pm.title(pm.shortNameInput)).toBe("Editable while Draft; renames the pack folder");
  await pm.shortNameInput.fill("cats_2");
  await pm.shortNameInput.press("Enter");
  await pm.settle(350);
  expect(await callsOf(pm, "set_pack_short_name")).toHaveLength(1);
  expect(await pm.shortNameInput.inputValue()).toBe("cats_2");
  expect(await pm.message()).toBe("");

  // The core's slug rules are stricter than the field's length check: a space is
  // refused by the command, and the stored name is written back.
  await pm.shortNameInput.fill("cats two");
  await pm.shortNameInput.press("Enter");
  await pm.settle(350);
  expect(await pm.message()).toBe("Short Name may only contain letters, digits, and underscores");
  expect(await pm.shortNameInput.inputValue()).toBe("cats_2");
  // The folder moved on disk, files and all.
  expect(Object.keys(await disk(pm, "cats_2"))).toEqual(["001.png", "002.png", "003.png"]);
  expect(await disk(pm, "cats")).toEqual({});
});

e2e("[PV-02] Short Name: a folder that is in use elsewhere is refused; a blocked folder rename stays pending until Refresh", async (e) => {
  const pm = await openCats(e);
  const files = await disk(pm, "cats");
  // A folder of that name holding someone else's files is taken, though no pack owns it.
  await pm.run((b) => b.writeJunk("C:\\Library\\kittens\\notes.txt", 10), null);
  await pm.shortNameInput.fill("kittens");
  await pm.shortNameInput.press("Enter");
  await pm.settle(350);
  expect(await pm.message()).toBe(
    "cannot change Short Name: C:\\Library\\kittens already exists and is not an empty folder; it does not belong to this pack, so move or remove it first",
  );
  expect(await pm.shortNameInput.inputValue()).toBe("cats");
  expect(await disk(pm, "cats")).toEqual(files);

  // The folder is open elsewhere: the name changes, the files wait in the old folder, and the notice says so.
  await pm.run((b) => void b.blockedPaths.set("C:\\Library\\cats", "Access is denied. (os error 5)"), null);
  await pm.shortNameInput.fill("cats_two");
  await pm.shortNameInput.press("Enter");
  await pm.settle(350);
  expect(await pm.shortNameInput.inputValue()).toBe("cats_two");
  expect(await pm.notice()).toBe(
    FILES.renameNotice,
  );
  expect(await disk(pm, "cats")).toEqual(files);
  // Once it is free, Refresh finishes the rename.
  await pm.run((b) => void b.blockedPaths.clear(), null);
  await pm.refreshButton.click();
  await pm.settle(350);
  expect(await disk(pm, "cats")).toEqual({});
  expect(await disk(pm, "cats_two")).toEqual(files);
});

e2e("[PV-01] a Title the Library cannot save is reported in the core's words and the field reverts", async (e) => {
  const pm = await openCats(e);
  const id = await pm.run((b) => b.packs[0].id, null);
  await pm.run((b) => void b.dbFailures.set("updatePack", "database is locked"), null);
  await pm.titleInput.fill("Cats Two");
  await pm.titleInput.press("Enter");
  await pm.settle(350);
  expect(await pm.message()).toBe(`cannot update pack ${id}: database is locked`);
  expect(await pm.titleInput.inputValue()).toBe("Cats");
  expect(await pm.run((b) => b.packs[0].title, null)).toBe("Cats");
});

e2e("[PV-03] a Go Live the Library cannot save is reported and the pack stays a Draft", async (e) => {
  const pm = await openCats(e);
  const id = await pm.run((b) => b.packs[0].id, null);
  await pm.run((b) => void b.dbFailures.set("updatePack", "database is locked"), null);
  await pm.statusButton.click();
  await pm.page.waitForSelector("[data-slot=dialog-content]");
  await pm.settle(200);
  await pm.clickDialog("Go Live");
  await pm.settle(300);
  expect(await pm.message()).toBe(`cannot update pack ${id}: database is locked`);
  expect(await pm.phaseBadge()).toBe("Draft");
  expect(await pm.shortNameInput.isEnabled()).toBe(true);
  expect(await pm.run((b) => b.packs[0].status, null)).toBe("draft");
});

e2e("[PV-03] Go Live asks first (Keep Draft is the safe default) and locks the Short Name", async (e) => {
  const pm = await openCats(e);
  expect(await pm.phaseBadge()).toBe("Draft");
  await pm.statusButton.click();
  await pm.page.waitForSelector("[data-slot=dialog-content]");
  await pm.settle(200);
  expect(await pm.dialogTitle()).toBe("Go Live?");
  expect(await pm.dialogBody()).toContain("Going Live locks the Short Name");
  expect(await pm.dialogButtons()).toEqual(["Go Live", "Keep Draft"]);
  expect(await pm.focusedLabel()).toBe("Keep Draft");
  // Esc keeps the Draft.
  await pm.esc();
  expect(await pm.phaseBadge()).toBe("Draft");
  expect(await callsOf(pm, "set_pack_status")).toHaveLength(0);

  await pm.statusButton.click();
  await pm.page.waitForSelector("[data-slot=dialog-content]");
  await pm.settle(200);
  await pm.clickDialog("Go Live");
  await pm.settle(300);
  expect(await pm.phaseBadge()).toBe("Live");
  expect(await callsOf(pm, "set_pack_status")).toHaveLength(1);
  // Live locks the Short Name, and the lock note says why.
  expect(await pm.shortNameInput.isDisabled()).toBe(true);
  expect(await pm.lockNote.innerText()).toBe("🔒 Locked");
  expect(await pm.title(pm.shortNameInput)).toBe(
    "Locked: a Live pack's Short Name cannot change (Telegram short names are permanent).",
  );
});

e2e("[PV-04] Revert to Draft asks first, keeps Live on a failed write, and unlocks the Short Name on retry", async (e) => {
  const pm = await openCats(e);
  await pm.run((b) => void (b.packs[0].status = "live"), null);
  await pm.refreshButton.click(); // an open check re-reads the row
  await pm.settle(400);
  expect(await pm.phaseBadge()).toBe("Live");
  expect(await pm.shortNameInput.isDisabled()).toBe(true);

  await pm.statusButton.click();
  await pm.page.waitForSelector("[data-slot=dialog-content]");
  await pm.settle(200);
  expect(await pm.dialogTitle()).toBe("Revert to Draft?");
  expect(await pm.dialogBody()).toContain("a Live pack's Telegram short name can never change");
  expect(await pm.dialogButtons()).toEqual(["Make Draft", "Keep Live"]);
  expect(await pm.focusedLabel()).toBe("Keep Live");
  await pm.esc();
  expect(await pm.phaseBadge()).toBe("Live");

  await pm.run((b) => void b.dbFailures.set("updatePack", "database is locked"), null);
  const packId = await pm.run((b) => b.packs[0].id, null);
  await pm.statusButton.click();
  await pm.clickDialog("Make Draft");
  expect(await pm.message()).toBe(`cannot update pack ${packId}: database is locked`);
  expect(await pm.phaseBadge()).toBe("Live");
  expect(await pm.shortNameInput.isDisabled()).toBe(true);
  expect(await pm.run((b) => b.packs[0].status, null)).toBe("live");

  await pm.statusButton.click();
  await pm.page.waitForSelector("[data-slot=dialog-content]");
  await pm.settle(200);
  await pm.clickDialog("Make Draft");
  await pm.settle(300);
  expect(await pm.phaseBadge()).toBe("Draft");
  expect(await pm.shortNameInput.isEnabled()).toBe(true);
  expect(await pm.lockNote.innerText()).toBe("");
});

e2e("[PV-05] a Missing sticker: the tile flag, the panel banner, disabled Edit/Send with reasons, and Refresh finds it", async (e) => {
  const pm = await openCats(e);
  const ids = await pm.run((b) => b.stickerIds(b.packs[0].id), null);
  // The file vanishes behind the app's back: nothing re-scans until Refresh.
  await pm.run((b, id: number) => b.dropStickerFile(id), ids[1]);
  // A write reloads the view without a scan (SPEC §4: operations never re-scan): delete #3.
  await pm.tile(ids[2]).click();
  await pm.settle(200);
  await pm.panelButton("Delete").click();
  await pm.page.waitForSelector("[data-slot=dialog-content]");
  await pm.settle(250);
  await pm.clickDialog("Delete sticker");
  await pm.settle(500);
  expect(await pm.stickerCount()).toBe("2 stickers");
  expect((await pm.tiles())[1].missing).toBe(false);
  expect(await pm.countWarns()).toBe(false);

  await pm.refreshButton.click();
  await pm.settle(400);
  const tiles = await pm.tiles();
  expect(tiles[1].missing).toBe(true);
  expect(tiles[1].flags).toEqual(["⚠ Missing"]);
  expect(await pm.notice()).toBe("Checked the pack folder: 1 Missing.");
  // The count carries the short Missing warning as its tooltip.
  expect(await pm.countWarns()).toBe(true);
  expect(await pm.title(pm.page.locator(".pm-sticker-count"))).toBe("1 Missing.");

  await pm.tile(ids[1]).click();
  await pm.settle(200);
  expect(await pm.panelBanner()).toContain("Missing: the file for this sticker is not in the pack folder");
  const reason = "This sticker's file is Missing; replace it first.";
  expect(await pm.panelButton("Edit").isDisabled()).toBe(true);
  expect(await pm.title(pm.panelButton("Edit"))).toBe(reason);
  expect(await pm.panelButton("Send to pack…").isDisabled()).toBe(true);
  expect(await pm.title(pm.panelButton("Send to pack…"))).toBe(reason);
  expect(await pm.panelButton(FILES.button).isDisabled()).toBe(true);
  // Replace and Delete stay available: they are how a Missing slot is fixed.
  expect(await pm.panelButton("Replace…").isEnabled()).toBe(true);
  expect(await pm.panelButton("Delete slot").isEnabled()).toBe(true);
});

e2e("[PV-06] Add images… imports the valid files, reports every rejected one with its own reason under Show…", async (e) => {
  const pm = await openCats(e);
  expect(await pm.stickerCount()).toBe("3 stickers");
  // A third file the core refuses for a different reason: a 512×512 PNG of 600 KB on disk.
  await pm.run((b) => {
    const wide = b.files.get("C:\\fixtures\\wide.png");
    b.files.set("C:\\fixtures\\big.png", { ...wide, width: 512, height: 512, size: 600 * 1024 });
  }, null);
  await e.answerDialog(["C:\\fixtures\\small.png", "C:\\fixtures\\wide.png", "C:\\fixtures\\big.png"]);
  await pm.addImagesButton.click();
  await pm.settle(600);
  expect(await pm.stickerCount()).toBe("4 stickers");
  const notice = "Added 1 sticker without emoji; give each its Emoji String. 2 files are not valid stickers (PNG or WEBP, one side exactly 512 px and the other at most 512 px, at most 512 KB).";
  expect(await pm.notice()).toBe(notice);
  // The new sticker carries the empty-emoji flag until its Emoji String is set.
  const tiles = await pm.tiles();
  expect(tiles[3].flags).toEqual(["No emoji"]);
  // Only the valid file arrived, as #4, with wide.png's bytes.
  const files = await disk(pm, "cats");
  expect(Object.keys(files)).toEqual(["001.png", "002.png", "003.png", "004.png"]);
  const wideFingerprint = await pm.run((b) => b.fingerprintOf("C:\\fixtures\\wide.png"), null);
  expect(files["004.png"]).toBe(wideFingerprint);

  await pm.showRejected.click();
  await pm.page.waitForSelector("[data-slot=dialog-content]");
  await pm.settle(250);
  expect(await pm.dialogTitle()).toBe("Not added");
  // Each rejected file, in the import's file-name order, with its own reason (the core's words).
  expect((await pm.page.locator(".pm-rejected-list > li").allInnerTexts()).map((t) => t.trim())).toEqual([
    "big.png is 600 KB; stickers must be at most 512 KB. Open in editor",
    "small.png is 64×48 px; one side must be exactly 512 px and the other at most 512 px. Open in editor",
  ]);
  expect(await pm.dialogButtons()).toEqual(["Close"]);
  await pm.clickDialog("Close");
  expect(await pm.page.locator("[data-slot=dialog-content]").count()).toBe(0);
});

e2e("[PV-06b] Add images… lists the Editor's formats; a picked JPEG is rejected, with Open in editor (SPM-113)", async (e) => {
  const pm = await openCats(e);
  await pm.run(async (b) => {
    await b.addFile("C:\\fixtures\\photo.jpg", 512, 512, "image/jpeg");
  }, null);
  await e.answerDialog(["C:\\fixtures\\photo.jpg"]);
  await pm.addImagesButton.click();
  await pm.settle(600);
  // The native picker offered every Editor-importable format, not just PNG and WEBP.
  const opens = await e.backend((b: any) => b.calls.filter((c: any) => c.cmd === "plugin:dialog|open").map((c: any) => c.info.options));
  expect(opens).toHaveLength(1);
  expect(opens[0].filters).toEqual([{ name: "Images", extensions: ["jpg", "jpeg", "jfif", "png", "webp"] }]);
  expect(await pm.stickerCount()).toBe("3 stickers");
  await pm.showRejected.click();
  await pm.page.waitForSelector("[data-slot=dialog-content]");
  await pm.settle(250);
  expect(await pm.dialogTitle()).toBe("Not added");
  expect((await pm.page.locator(".pm-rejected-list > li").allInnerTexts()).map((t) => t.trim())).toEqual([
    'photo.jpg has an unsupported extension "jpg"; expected .png or .webp. Open in editor',
  ]);
});

/** A fresh pack "Colors" whose three stickers are solid red, green and blue (files you can tell apart), opened. */
async function openColors(e: Ed, paints = ["#ff0000", "#00ff00", "#0000ff"]): Promise<{ pm: Pm; ids: number[] }> {
  const pm = new Pm(e);
  const ids = await pm.run(async (b, list: string[]) => {
    const id = b.addPackRow("Colors", "colors");
    for (const paint of list) await b.addSticker(id, 512, 512, "🎨", "png", paint);
    return b.stickerIds(id);
  }, paints);
  await pm.showList();
  await pm.openByRowClick("Colors");
  return { pm, ids };
}


e2e("[PV-07] Reorder mode: the toggle, a drag that moves one sticker and its file, Esc exits, selection is off", async (e) => {
  const { pm, ids } = await openColors(e);
  const before = await disk(pm, "colors");
  const [red, green, blue] = [before["001.png"], before["002.png"], before["003.png"]];
  expect(new Set([red, green, blue]).size).toBe(3);
  expect(await pm.title(pm.reorderButton)).toBe("Drag stickers into a new order (Esc to finish)");
  await pm.reorderButton.click();
  await pm.settle(200);
  expect(await pm.reorderButton.innerText()).toBe("Done reordering");
  expect(await pm.reorderButton.getAttribute("aria-pressed")).toBe("true");
  // Selection is off in Reorder mode, and the panel says what the mode does.
  expect(await pm.panel()).toContain("Reorder mode: drag a sticker to its new place");
  await pm.tile(ids[0]).click();
  await pm.settle(150);
  expect((await pm.tiles())[0].selected).toBe(false);

  // Drag #1 past #3: it lands at position 3, and the files are renamed to match.
  await pm.dragTile(ids[0], ids[2], { half: "right" });
  expect(await callsOf(pm, "reorder_sticker")).toHaveLength(1);
  expect(await pm.notice()).toBe("Moved sticker #1 to #3; files renamed to match.");
  const positions = (await pm.tiles()).map((t) => [t.id, t.position]);
  expect(positions).toEqual([
    [ids[1], "1"],
    [ids[2], "2"],
    [ids[0], "3"],
  ]);
  // On disk: each file now carries its sticker's new position, every byte intact, nothing else left.
  expect(await disk(pm, "colors")).toEqual({ "001.png": green, "002.png": blue, "003.png": red });

  // Esc leaves Reorder mode and brings selection back.
  await pm.page.keyboard.press("Escape");
  await pm.settle(250);
  expect(await pm.reorderButton.innerText()).toBe("Reorder");
  expect(await pm.reorderButton.getAttribute("aria-pressed")).toBe("false");
  expect(await pm.panel()).toContain("Click a sticker to see its details");
  await pm.tile(ids[1]).click();
  await pm.settle(150);
  expect((await pm.tiles())[0].selected).toBe(true);
});

e2e("[PV-08] selection: click, Ctrl+click, Shift+click and Esc pick the panel", async (e) => {
  const pm = await openCats(e);
  const ids = await pm.run((b) => b.stickerIds(b.packs[0].id), null);
  // One sticker: the detail panel.
  await pm.tile(ids[0]).click();
  await pm.settle(150);
  expect((await pm.tiles()).filter((t) => t.selected).map((t) => t.id)).toEqual([ids[0]]);
  expect(await pm.meta()).toContain("Position");
  expect(await pm.panelButton("Edit").isVisible()).toBe(true);

  // Ctrl+click adds one: the aggregate panel, with just Send and Delete.
  await pm.tile(ids[1]).click({ modifiers: ["ControlOrMeta"] });
  await pm.settle(150);
  expect((await pm.tiles()).filter((t) => t.selected)).toHaveLength(2);
  expect(await pm.panel()).toContain("2 stickers selected");
  const aggregateButtons = (await pm.page.locator(".pm-aggregate .pm-panel-actions button").allInnerTexts()).map((t) => t.trim());
  expect(aggregateButtons).toEqual(["Send to pack…", "Delete"]);
  expect(await pm.panel()).toContain(FILES.oneStickerHint);

  // Shift+click extends from the anchor (the last plain or Ctrl click).
  await pm.tile(ids[2]).click({ modifiers: ["Shift"] });
  await pm.settle(150);
  expect((await pm.tiles()).filter((t) => t.selected).map((t) => t.id)).toEqual([ids[1], ids[2]]);

  // Esc clears the selection.
  await pm.page.keyboard.press("Escape");
  await pm.settle(200);
  expect((await pm.tiles()).filter((t) => t.selected)).toHaveLength(0);
  expect(await pm.panel()).toContain(CLICK_HINT);

  // The thumbnail slot is selected on its own and shows its own panel.
  await pm.thumbTile.click();
  await pm.settle(200);
  expect(await pm.panel()).toContain("This pack has no thumbnail.");
  expect((await pm.tiles()).filter((t) => t.selected)).toHaveLength(0);
});

e2e("[PV-09] the Emoji String box: the live count, both warnings, and what is stored", async (e) => {
  const pm = await openCats(e);
  const ids = await pm.run((b) => b.stickerIds(b.packs[0].id), null);
  await pm.tile(ids[0]).click();
  await pm.settle(200);
  expect(await pm.emojiCount()).toBe("1 / 20");
  expect(await pm.page.locator(".pm-warning-text").isHidden()).toBe(true);

  // Empty: warns, and the tile flags the empty string once it is stored.
  await pm.emojiBox.fill("");
  await pm.settle(150);
  expect(await pm.emojiCount()).toBe("0 / 20");
  expect(await pm.emojiWarning()).toBe("No emoji yet: Telegram needs 1–20.");
  await pm.emojiBox.press("Enter");
  await pm.settle(350);
  expect((await pm.tiles())[0].flags).toEqual(["No emoji"]);
  await pm.tile(ids[0]).click();
  await pm.settle(200);
  await pm.tile(ids[0]).locator(".pm-flag").hover();
  await pm.settle(700);
  expect((await pm.page.locator("[data-slot=tooltip-content]").last().innerText()).trim()).toBe("No emoji yet: Telegram needs 1–20.");

  // Over 20: warns without blocking, and the tile says Emoji.
  await pm.emojiBox.fill("😀".repeat(21));
  await pm.settle(150);
  expect(await pm.emojiCount()).toBe("21 / 20");
  expect(await pm.emojiWarning()).toBe("21 emoji: Telegram allows at most 20.");
  await pm.emojiBox.press("Enter");
  await pm.settle(350);
  expect((await pm.tiles())[0].flags).toEqual(["Emoji"]);

  // The core strips everything that is not an emoji on save; the box shows the stored string.
  await pm.tile(ids[0]).click();
  await pm.settle(200);
  await pm.emojiBox.fill("🎉 party 🎈");
  await pm.emojiBox.press("Enter");
  await pm.settle(400);
  expect(await pm.emojiBox.inputValue()).toBe("🎉🎈");
  expect(await pm.emojiCount()).toBe("2 / 20");
});

e2e("[PV-10] Send to pack… copies to another pack: picker and gate; fake contract checks append order, emoji and files", async (e) => {
  const { pm, ids } = await openColors(e);
  await pm.run((b, list: number[]) => ["🍎", "🍏", "🫐"].forEach((emoji, i) => b.setEmoji(list[i], emoji)), ids);
  const source = await disk(pm, "colors");
  await addDogs(pm);
  const dogsBefore = await disk(pm, "dogs");
  // Two stickers, picked last-first: the copies still follow the source pack's order.
  await pm.tile(ids[2]).click();
  await pm.settle(150);
  await pm.tile(ids[0]).click({ modifiers: ["ControlOrMeta"] });
  await pm.settle(200);
  await pm.panelButton("Send to pack…").click();
  await pm.page.waitForSelector("[data-slot=dialog-content]");
  await pm.settle(400);
  expect(await pm.dialogTitle()).toBe("Send 2 stickers to pack");
  // Nothing is chosen yet: Send is disabled and says why.
  expect(await pm.dialogButton("Send").isDisabled()).toBe(true);
  expect(await pm.title(pm.dialogButton("Send"))).toBe("Choose a pack to send to");
  // The pack being sent from is never offered.
  await pm.dialog.locator("[data-picker=pack] input").click();
  await pm.settle(200);
  const offered = (await pm.dialog.locator("[data-picker-popup=pack] [cmdk-item]").allInnerTexts()).map((t) => t.trim());
  expect(offered).toHaveLength(2);
  expect(offered.some((t) => t.includes("Colors"))).toBe(false);
  expect(offered.find((t) => t.includes("Dogs"))).toContain("1 sticker");
  await pm.dialog.locator("[data-picker-popup=pack] [cmdk-item]", { hasText: "Dogs" }).click();
  await pm.settle(200);
  expect(await pm.dialogButton("Send").isEnabled()).toBe(true);
  // Duplicate is the default.
  expect(await pm.dialog.locator("[data-slot=checkbox]").isChecked()).toBe(false);
  await pm.clickDialog("Send");
  await pm.settle(400);

  expect(await pm.notice()).toBe("Copied 2 stickers to “Dogs”.");
  // The copies went to the END of the target pack in source order, each with its Emoji String.
  const target = await pm.run((b) => {
    const dogs = b.packs.find((p: any) => p.title === "Dogs");
    return b.stickerIds(dogs.id).map((id: number) => {
      const s = b.stickers.find((x: any) => x.id === id);
      return [s.position, s.emojiString];
    });
  }, null);
  expect(target).toEqual([
    [1, "🐶"],
    [2, "🍎"],
    [3, "🫐"],
  ]);
  // On disk: the target's own file stays, red and blue land as 002 and 003; the source is untouched.
  expect(await disk(pm, "dogs")).toEqual({ "001.png": dogsBefore["001.png"], "002.png": source["001.png"], "003.png": source["003.png"] });
  expect(await disk(pm, "colors")).toEqual(source);
  // Duplicate keeps the originals in the open pack.
  expect(await pm.stickerCount()).toBe("3 stickers");
});

e2e("[PV-11] Send to pack… with Delete originals (Move): the target gains them, the source loses them and is renumbered", async (e) => {
  const { pm, ids } = await openColors(e);
  const source = await disk(pm, "colors");
  await addDogs(pm);
  const dogsBefore = await disk(pm, "dogs");
  await pm.tile(ids[0]).click();
  await pm.settle(200);
  await pm.panelButton("Send to pack…").click();
  await pm.page.waitForSelector("[data-slot=dialog-content]");
  await pm.settle(400);
  await pm.dialog.locator("[data-picker=pack] input").click();
  await pm.settle(150);
  await pm.dialog.locator("[data-picker-popup=pack] [cmdk-item]", { hasText: "Dogs" }).click();
  await pm.dialog.locator("label.pm-check [data-slot=checkbox]").click();
  await pm.settle(150);
  expect(await pm.dialog.locator("label.pm-check [data-slot=checkbox]").isChecked()).toBe(true);
  await pm.clickDialog("Send");
  await pm.settle(500);

  expect(await pm.notice()).toBe("Moved 1 sticker to “Dogs”.");
  expect(await pm.stickerCount()).toBe("2 stickers");
  expect((await pm.tiles()).map((t) => [t.id, t.position])).toEqual([
    [ids[1], "1"],
    [ids[2], "2"],
  ]);
  expect(await pm.page.locator(".pm-tile.missing").count()).toBe(0);
  // On disk: red is at the target's end; the source holds green and blue, renumbered, and nothing else.
  expect(await disk(pm, "dogs")).toEqual({ "001.png": dogsBefore["001.png"], "002.png": source["001.png"] });
  expect(await disk(pm, "colors")).toEqual({ "001.png": source["002.png"], "002.png": source["003.png"] });
  const dogsRows = await pm.run((b) => b.stickerIds(b.packs.find((p: any) => p.title === "Dogs").id).length, null);
  expect(dogsRows).toBe(2);
});

/** Open Send to pack… from the panel and pick "Dogs"; `move` ticks Delete originals. */
async function sendToDogs(pm: Pm, move = false): Promise<void> {
  await pm.panelButton("Send to pack…").click();
  await pm.page.waitForSelector("[data-slot=dialog-content]");
  await pm.settle(400);
  await pm.dialog.locator("[data-picker=pack] input").click();
  await pm.settle(150);
  await pm.dialog.locator("[data-picker-popup=pack] [cmdk-item]", { hasText: "Dogs" }).click();
  if (move) await pm.dialog.locator("label.pm-check [data-slot=checkbox]").click();
  await pm.settle(150);
  await pm.clickDialog("Send");
  await pm.settle(500);
}

const addDogs = (pm: Pm) =>
  pm.run(async (b) => {
    const id = b.addPackRow("Dogs", "dogs");
    await b.addSticker(id, 512, 512, "🐶", "png", "#888888");
    return id;
  }, null);

e2e("[PV-12] Send to pack… that cannot copy reports every failed file in the core's words, and changes nothing", async (e) => {
  const { pm, ids } = await openColors(e);
  await addDogs(pm);
  const colorsBefore = await disk(pm, "colors");
  const dogsBefore = await disk(pm, "dogs");
  // Two of the three copies fail (the middle one would succeed, and must be rolled back).
  await pm.run((b) => {
    b.copyFailures.set("C:\\Library\\colors\\001.png", "The device is not ready. (os error 21)");
    b.copyFailures.set("C:\\Library\\colors\\003.png", "The process cannot access the file because it is being used by another process. (os error 32)");
  }, null);
  await pm.tile(ids[0]).click();
  await pm.tile(ids[1]).click({ modifiers: ["ControlOrMeta"] });
  await pm.tile(ids[2]).click({ modifiers: ["ControlOrMeta"] });
  await pm.settle(200);
  await sendToDogs(pm);
  // The failure stays in the dialog, with one line per failed file (SendFailure).
  expect(await pm.dialogTitle()).toBe("Send 3 stickers to pack");
  expect(await pm.dialog.locator("p", { hasText: "copying failed" }).innerText()).toBe("copying failed; nothing was changed");
  const lines = (await pm.dialog.locator("li").allInnerTexts()).map((t) => t.trim());
  expect(lines).toHaveLength(2);
  expect(lines[0]).toMatch(
    /^001\.png: cannot copy C:\\Library\\colors\\001\.png to C:\\Library\\dogs\\\.spm-tmp-add-\d+-\d+: The device is not ready\. \(os error 21\)$/,
  );
  expect(lines[1]).toMatch(
    /^003\.png: cannot copy C:\\Library\\colors\\003\.png to C:\\Library\\dogs\\\.spm-tmp-add-\d+-\d+: The process cannot access the file because it is being used by another process\. \(os error 32\)$/,
  );
  await pm.esc();
  // Nothing changed: the source keeps all three, the target holds no copy and no leftover temp.
  expect(await pm.stickerCount()).toBe("3 stickers");
  expect(await pm.notice()).toBe("");
  expect(await disk(pm, "colors")).toEqual(colorsBefore);
  expect(await disk(pm, "dogs")).toEqual(dogsBefore);
  expect(await pm.run((b) => b.stickerIds(b.packs.find((p: any) => p.title === "Dogs").id).length, null)).toBe(1);
});

e2e("[PV-12b] Send to pack… (Move) whose delete phase cannot finish reports the final state, and the next open finishes it", async (e) => {
  const { pm, ids } = await openColors(e);
  await addDogs(pm);
  const before = await disk(pm, "colors");
  // The deletion commits and vacates its files, but removing the first temp fails in place().
  await pm.run((b) => void b.blockedPaths.set("C:\\Library\\colors\\.spm-tmp-0", "Access is denied. (os error 5)"), null);
  await pm.tile(ids[0]).click();
  await pm.settle(150);
  await sendToDogs(pm, true);
  expect(await pm.notice()).toBe(
    "Moved 1 sticker to “Dogs”. Not finished: cannot delete C:\\Library\\colors\\.spm-tmp-0: Access is denied. (os error 5); " +
      "the deletion is saved and finishes the next time the pack is opened.",
  );
  // The view's reload hits the same lock; its reason shows beside the report.
  expect(await pm.message()).toBe("cannot delete C:\\Library\\colors\\.spm-tmp-0: Access is denied. (os error 5)");
  // The copy is safe in the target, at its end, with the original's bytes.
  const dogs = await disk(pm, "dogs");
  expect(Object.keys(dogs)).toEqual(["001.png", "002.png"]);
  expect(dogs["002.png"]).toBe(before["001.png"]);

  // Once the lock is gone, opening the pack again finishes the deletion: two files, renumbered.
  await pm.run((b) => void b.blockedPaths.clear(), null);
  // Showing the Pack list already runs the pack's recovery before its facts are read.
  await pm.backToList();
  expect(await disk(pm, "colors")).toEqual({ "001.png": before["002.png"], "002.png": before["003.png"] });
  await pm.openByRowClick("Colors");
  expect(await pm.stickerCount()).toBe("2 stickers");
  expect(await disk(pm, "colors")).toEqual({ "001.png": before["002.png"], "002.png": before["003.png"] });
});

e2e("[PV-12c] Send to pack… whose append cannot be saved reports the core's reason, and changes nothing", async (e) => {
  const { pm, ids } = await openColors(e);
  await addDogs(pm);
  const dogsBefore = await disk(pm, "dogs");
  await pm.run((b) => void b.dbFailures.set("plan", "database is locked"), null);
  await pm.tile(ids[1]).click();
  await pm.settle(150);
  await sendToDogs(pm);
  expect(await pm.dialogTitle()).toBe("Send sticker #2 to pack");
  expect(await pm.dialog.locator("p", { hasText: "database is locked" }).innerText()).toBe(
    "cannot write rename journal: database is locked; nothing was changed",
  );
  await pm.esc();
  // The staged copy was removed again: the target is as it was.
  expect(await disk(pm, "dogs")).toEqual(dogsBefore);
  expect(await pm.stickerCount()).toBe("3 stickers");
});

e2e("[PV-12d] Move whose source deletion cannot commit reports originals kept and keeps both sets of files", async (e) => {
  const { pm, ids } = await openColors(e);
  await addDogs(pm);
  const source = await disk(pm, "colors");
  const target = await disk(pm, "dogs");
  await pm.run((b) => {
    const colors = b.packs.find((p: any) => p.shortName === "colors");
    b.dbFailures.set(`plan:${colors.id}`, "database is locked");
  }, null);
  await pm.tile(ids[0]).click();
  await sendToDogs(pm, true);
  expect(await pm.notice()).toBe(
    "Copied 1 sticker to “Dogs”. Not finished: cannot write rename journal: database is locked; the originals were kept.",
  );
  expect((await pm.tiles()).map((t) => t.id)).toEqual(ids);
  expect(await disk(pm, "colors")).toEqual(source);
  expect(await disk(pm, "dogs")).toEqual({ ...target, "002.png": source["001.png"] });
});

e2e("[PV-12e] Move whose target append commits but cannot place a copy reports saved copies and keeps originals", async (e) => {
  const { pm, ids } = await openColors(e);
  await addDogs(pm);
  const source = await disk(pm, "colors");
  const target = await disk(pm, "dogs");
  await pm.run((b) => void b.blockedPaths.set("C:\\Library\\dogs\\.spm-tmp-0", "Access is denied. (os error 5)"), null);
  await pm.tile(ids[0]).click();
  await sendToDogs(pm, true);
  expect(await pm.notice()).toBe(
    "Copied 1 sticker to “Dogs”. Not finished: cannot rename temp to C:\\Library\\dogs\\002.png: Access is denied. (os error 5); " +
      "the copies are saved and finish the next time the target pack is opened; originals were kept.",
  );
  expect((await pm.tiles()).map((t) => t.id)).toEqual(ids);
  expect(await disk(pm, "colors")).toEqual(source);
  expect(await disk(pm, "dogs")).toEqual({ ...target, ".spm-tmp-0": source["001.png"] });
  await pm.run((b) => b.blockedPaths.clear(), null);
  await pm.backToList();
  await pm.openByRowClick("Dogs");
  expect(await pm.stickerCount()).toBe("2 stickers");
  expect(await disk(pm, "dogs")).toEqual({ ...target, "002.png": source["001.png"] });
});

e2e("[PV-13] deleting one sticker and several: the confirmation, its safe default, the renumbered files and the notice", async (e) => {
  // Red, green, blue, yellow: files you can tell apart.
  const { pm, ids } = await openColors(e, ["#ff0000", "#00ff00", "#0000ff", "#ffff00"]);
  const before = await disk(pm, "colors");
  // Each sticker's Emoji String, read from the panel's own field while it is the one selected.
  const emojis: string[] = [];
  for (const id of ids) {
    await pm.tile(id).click();
    await pm.settle(200);
    emojis.push(await pm.emojiBox.inputValue());
  }
  await pm.tile(ids[1]).click();
  await pm.settle(200);
  await pm.panelButton("Delete").click();
  await pm.page.waitForSelector("[data-slot=dialog-content]");
  await pm.settle(250);
  expect(await pm.dialogTitle()).toBe("Delete sticker #2?");
  expect(await pm.dialogBody()).toContain("The sticker and its file are deleted permanently; the stickers after it move up.");
  expect(await pm.dialogButtons()).toEqual(["Delete sticker", "Cancel"]);
  // SPM-112 (owner 2026-12-04): the confirmation shows preview and position only, no Emoji String.
  // The sticker really has one (read from its own field), so the absence below can fail.
  expect(emojis[1], "the fixture sticker has an Emoji String").not.toBe("");
  expect(await pm.dialog.innerText(), "the confirmation does not show the sticker's Emoji String").not.toContain(emojis[1]);
  expect(await pm.focusedLabel()).toBe("Cancel");
  // Esc is the safe way out: nothing is deleted.
  await pm.esc();
  expect(await pm.page.locator("[data-slot=dialog-content]").count()).toBe(0);
  expect(await disk(pm, "colors")).toEqual(before);
  await pm.panelButton("Delete").click();
  await pm.page.waitForSelector("[data-slot=dialog-content]");
  await pm.settle(250);
  await pm.clickDialog("Delete sticker");
  await pm.settle(400);
  expect(await pm.notice()).toBe("Deleted 1 sticker.");
  expect((await pm.tiles()).map((t) => [t.id, t.position])).toEqual([
    [ids[0], "1"],
    [ids[2], "2"],
    [ids[3], "3"],
  ]);
  // Green's file is gone and the files after it moved up.
  expect(await disk(pm, "colors")).toEqual({ "001.png": before["001.png"], "002.png": before["003.png"], "003.png": before["004.png"] });

  // Two stickers (red and yellow): the bulk confirmation counts them, the Delete key opens it, Cancel is the default.
  await pm.tile(ids[0]).click();
  await pm.tile(ids[3]).click({ modifiers: ["ControlOrMeta"] });
  await pm.settle(150);
  await pm.page.keyboard.press("Delete");
  await pm.page.waitForSelector("[data-slot=dialog-content]");
  await pm.settle(250);
  expect(await pm.dialogTitle()).toBe("Delete 2 stickers?");
  expect(await pm.dialogBody()).toContain("the pack is renumbered to fill the gaps");
  expect(await pm.dialogButtons()).toEqual(["Delete 2 stickers", "Cancel"]);
  // SPM-112: no Emoji String of either sticker in the confirmation (both have one, so this can fail)
  expect(emojis[0], "the fixture sticker has an Emoji String").not.toBe("");
  expect(emojis[3], "the fixture sticker has an Emoji String").not.toBe("");
  const bulkText = await pm.dialog.innerText();
  expect(bulkText, "the confirmation does not show the first sticker's Emoji String").not.toContain(emojis[0]);
  expect(bulkText, "the confirmation does not show the second sticker's Emoji String").not.toContain(emojis[3]);
  expect(await pm.focusedLabel()).toBe("Cancel");
  await pm.clickDialog("Delete 2 stickers");
  await pm.settle(400);
  expect(await pm.notice()).toBe("Deleted 2 stickers.");
  expect(await pm.stickerCount()).toBe("1 sticker");
  expect((await pm.tiles()).map((t) => [t.id, t.position])).toEqual([[ids[2], "1"]]);
  // Only blue is left, as 001.png.
  expect(await disk(pm, "colors")).toEqual({ "001.png": before["003.png"] });
});

e2e("[PV-14] over 120 stickers: the count warns with the reason, not ready to go live", async (e) => {
  const pm = new Pm(e);
  await pm.run((b) => b.addBigPack("Big", "big", 121), null);
  await pm.showList();
  const row = (await pm.rows()).find((r) => r.title === "Big")!;
  expect(row.status).toBe("121 / 120");
  expect(row.statusTitle).toBe("You are 1 sticker over the 120-sticker limit. Remove it before uploading.");
  await pm.openByRowClick("Big");
  expect(await pm.stickerCount()).toBe("121 stickers");
  expect(await pm.countWarns()).toBe(true);
  const warn = "You are 1 sticker over the 120-sticker limit. Remove it before uploading.";
  expect(await pm.title(pm.page.locator(".pm-sticker-count"))).toBe(warn);
  // Upload stays available (the cap is a warning, not a block) but is not green.
  expect(await pm.uploadButton.isEnabled()).toBe(true);
  expect(await pm.uploadButton.getAttribute("class")).not.toContain("tone-success");
  expect(await pm.title(pm.uploadButton)).toBe("Upload… — Every sticker in order with its emoji, for uploading through @Stickers");
});

e2e("[PV-14b] Add images… past the 999 hard cap is refused whole with the core's message; the 999th still fits", async (e) => {
  const pm = new Pm(e);
  await pm.run((b) => b.addBigPack("Big", "big", 998), null);
  await pm.showList();
  await pm.openByRowClick("Big");
  expect(await pm.stickerCount()).toBe("998 stickers");
  // Two valid files do not fit (only one more does): nothing is added, not even the first.
  await e.answerDialog(["C:\\fixtures\\wide.png", "C:\\fixtures\\square.png"]);
  await pm.addImagesButton.click();
  await pm.settle(600);
  expect(await pm.message()).toBe("Adding 2 would put you 880 stickers over the 120-sticker limit; this pack can't take that many more.");
  expect(await pm.stickerCount()).toBe("998 stickers");
  expect(await pm.run((b) => b.stickers.filter((s: any) => s.packId === b.packs.find((p: any) => p.title === "Big").id).length, null)).toBe(998);
  // One file fits and reaches exactly 999; the 120 warning still shows.
  await e.answerDialog(["C:\\fixtures\\wide.png"]);
  await pm.addImagesButton.click();
  await pm.settle(600);
  expect(await pm.stickerCount()).toBe("999 stickers");
  expect(await pm.countWarns()).toBe(true);
  // A full pack refuses even one.
  await e.answerDialog(["C:\\fixtures\\square.png"]);
  await pm.addImagesButton.click();
  await pm.settle(600);
  expect(await pm.message()).toBe("You are 879 stickers over the 120-sticker limit; this pack can't take any more.");
  expect(await pm.stickerCount()).toBe("999 stickers");
});

e2e("[PV-14c] Send to pack… into a pack that cannot hold them all is refused in the dialog and changes nothing", async (e) => {
  const { pm, ids } = await openColors(e);
  await pm.run((b) => b.addBigPack("Dogs", "dogs", 998), null);
  const colorsBefore = await disk(pm, "colors");
  await pm.tile(ids[0]).click();
  await pm.tile(ids[1]).click({ modifiers: ["ControlOrMeta"] });
  await pm.settle(200);
  await sendToDogs(pm);
  // The refusal stays in the dialog, naming the target pack and how far over the limit it would go.
  expect(await pm.dialogTitle()).toBe("Send 2 stickers to pack");
  expect(await pm.dialog.locator("p", { hasText: "can't take" }).innerText()).toBe(
    "Adding 2 would put you 880 stickers over the 120-sticker limit; the target pack can't take that many more.",
  );
  await pm.esc();
  expect(await disk(pm, "colors")).toEqual(colorsBefore);
  expect(await pm.run((b) => b.stickerIds(b.packs.find((p: any) => p.title === "Dogs").id).length, null)).toBe(998);
});

e2e("[PV-15] the thumbnail slot: empty, present, deleted, and Missing", async (e) => {
  const pm = await openCats(e);
  await pm.thumbTile.click();
  await pm.settle(200);
  expect(await pm.panel()).toContain("This pack has no thumbnail.");
  expect(await pm.panelButton("Create…").isEnabled()).toBe(true);
  // A thumbnail the Library has: the slot previews it and the panel describes it.
  await pm.run(async (b) => b.addThumbnail(b.packs[0].id), null);
  await pm.refreshButton.click();
  await pm.settle(400);
  expect(await pm.page.locator(".pm-thumb-slot img").getAttribute("alt")).toBe("Thumbnail");
  await pm.thumbTile.click();
  await pm.settle(250);
  expect(await pm.panel()).toContain("thumbnail.png");
  expect(await pm.panelButton("Replace…").isVisible()).toBe(true);

  // Delete it: the confirmation, then the slot empties.
  await pm.panelButton("Delete").click();
  await pm.page.waitForSelector("[data-slot=dialog-content]");
  await pm.settle(250);
  expect(await pm.dialogTitle()).toBe("Delete thumbnail?");
  expect(await pm.dialogBody()).toContain("The thumbnail and its file are deleted permanently. The pack's stickers are kept.");
  await pm.clickDialog("Delete thumbnail");
  await pm.settle(400);
  expect(await pm.notice()).toBe("Thumbnail deleted.");
  expect((await pm.page.locator(".pm-thumb-slot .pm-thumb-empty").innerText()).trim()).toBe("No thumbnail");

  // A thumbnail whose file vanished: the slot and the panel both say Missing.
  await pm.run(async (b) => {
    await b.addThumbnail(b.packs[0].id);
    b.dropThumbnailFile(b.packs[0].id);
  }, null);
  await pm.refreshButton.click();
  await pm.settle(400);
  expect((await pm.page.locator(".pm-thumb-slot .pm-thumb-empty").innerText()).trim()).toBe("Missing");
  expect(await pm.page.locator(".pm-thumb-slot.missing .pm-flag").innerText()).toBe("⚠ Missing");
  await pm.thumbTile.click();
  await pm.settle(250);
  expect(await pm.panelBanner()).toContain("Missing: thumbnail.png is not in the pack folder.");
});

e2e("[PV-16] the copy button copies the Emoji String and flashes the result", async (e) => {
  const pm = await openCats(e);
  const ids = await pm.run((b) => b.stickerIds(b.packs[0].id), null);
  await pm.tile(ids[0]).click();
  await pm.settle(250);
  // A stored Emoji String of two emoji, typed in the box (the box is what is copied).
  await pm.emojiBox.fill("🎉😎");
  await pm.emojiBox.press("Enter");
  await pm.settle(400);
  const copy = pm.page.locator('button[aria-label="Copy the Emoji String to the clipboard"]');
  expect(await pm.title(copy)).toBe("Copy to clipboard");
  await copy.click();
  await pm.settle(300);
  expect(await pm.page.evaluate(() => navigator.clipboard.readText())).toBe("🎉😎");
  // The flash: a green button, the check icon, and the polite live region's text.
  expect(await copy.getAttribute("class")).toContain("tone-success");
  expect((await pm.page.locator(".pm-emoji-side [role=status]").innerText()).trim()).toBe("Copied");
  await copy.and(pm.page.locator(".tone-success")).waitFor({ state: "hidden", timeout: 5000 });
  expect(await copy.getAttribute("class")).not.toContain("tone-success");
  expect((await pm.page.locator(".pm-emoji-side [role=status]").innerText()).trim()).toBe("");
});

/** Wait until the Editor shows an opened image. */
async function editorOpened(e: Ed): Promise<void> {
  await e.page.waitForSelector(".editor-workspace:not([hidden]) .editor-layers-list li", { state: "attached" });
  await e.settle(300);
}

e2e("[PV-17] Edit asks Edit / Replace… / Cancel: Cancel is the safe default, Replace… swaps the file in its slot, Edit opens the Editor", async (e) => {
  const { pm, ids } = await openColors(e);
  await pm.run((b, id: number) => b.setEmoji(id, "🍏"), ids[1]);
  const before = await disk(pm, "colors");
  await pm.tile(ids[1]).click();
  await pm.settle(200);
  const openChoice = async () => {
    await pm.panelButton("Edit").click();
    await pm.page.waitForSelector("[data-slot=dialog-content]");
    await pm.settle(250);
  };
  await openChoice();
  expect(await pm.dialogTitle()).toBe("Edit sticker #2?");
  expect(await pm.dialogBody()).toContain("Edit opens this sticker in the Editor.");
  expect(await pm.dialogBody()).toContain("Replace puts another image file in this slot, keeping its position and emoji.");
  expect(await pm.dialogButtons()).toEqual(["Edit", "Replace…", "Cancel"]);
  expect(await pm.focusedLabel()).toBe("Cancel");
  // Esc and Cancel change nothing and stay in the Pack Manager.
  await pm.esc();
  expect(await pm.page.locator("[data-slot=dialog-content]").count()).toBe(0);
  await openChoice();
  await pm.clickDialog("Cancel");
  expect(await e.activeTab()).toMatch(/^Pack Manager\n›\n/);
  expect(await disk(pm, "colors")).toEqual(before);
  expect(await callsOf(pm, "pick_files")).toEqual([]);

  // Replace…: a valid file takes the slot; position and Emoji String stay, the other files are untouched.
  await openChoice();
  await e.answerDialog(["C:\\fixtures\\wide.png"]);
  await pm.clickDialog("Replace…");
  await pm.settle(600);
  expect(await pm.notice()).toBe("Sticker #2 replaced.");
  expect(await disk(pm, "colors")).toEqual({
    ...before,
    "002.png": await pm.run((b, path: string) => b.fingerprintOf(path), "C:\\fixtures\\wide.png"),
  });
  expect((await pm.tiles()).map((t) => [t.id, t.position])).toEqual([
    [ids[0], "1"],
    [ids[1], "2"],
    [ids[2], "3"],
  ]);
  expect(await pm.run((b, id: number) => b.stickers.find((s: any) => s.id === id).emojiString, ids[1])).toBe("🍏");

  // Edit: the Editor opens this sticker, and saving offers to replace it in its slot.
  await pm.tile(ids[1]).click();
  await pm.settle(200);
  await openChoice();
  await pm.clickDialog("Edit");
  await editorOpened(e);
  expect(await e.activeTab()).toBe("Editor");
  await e.openSave();
  expect(await e.saveDialog.innerText()).toContain("Replace #2 in “Colors”");
});

e2e("[PV-18] Replace… with a file that is not a valid sticker is hard-blocked: Cancel keeps the slot, Open in editor saves back into it", async (e) => {
  const { pm, ids } = await openColors(e);
  const before = await disk(pm, "colors");
  await pm.tile(ids[1]).click();
  await pm.settle(200);
  const pickSmall = async () => {
    await e.answerDialog(["C:\\fixtures\\small.png"]);
    await pm.panelButton("Replace…").click();
    await pm.page.waitForSelector("[data-slot=dialog-content]");
    await pm.settle(300);
  };
  await pickSmall();
  expect(await pm.dialogTitle()).toBe("Not a valid sticker");
  const body = await pm.dialogBody();
  expect(body).toContain("small.png is 64×48 px; one side must be exactly 512 px and the other at most 512 px.");
  expect(body).toContain("Open it in the Editor to make it one.");
  expect(await pm.dialogButtons()).toEqual(["Open in editor", "Cancel"]);
  expect(await pm.focusedLabel()).toBe("Cancel");
  await pm.clickDialog("Cancel");
  // Hard-blocked: nothing was replaced.
  expect(await e.activeTab()).toMatch(/^Pack Manager\n›\n/);
  expect(await disk(pm, "colors")).toEqual(before);
  expect(await callsOf(pm, "replace_sticker")).toEqual([]);

  // Open in editor: the picked file opens with this slot as its origin, so saving offers Replace #2.
  await pickSmall();
  await pm.clickDialog("Open in editor");
  await editorOpened(e);
  expect(await e.activeTab()).toBe("Editor");
  // The picked file is what opened: the session's one layer is small.png's.
  expect((await e.layers()).map((l) => l.name)).toEqual(["small.png"]);
  await e.openSave();
  expect(await e.saveDialog.innerText()).toContain("Replace #2 in “Colors”");
  expect(await callsOf(pm, "replace_sticker")).toEqual([]);
});

e2e("[PV-18b] Replace… lists the Editor's formats; a picked JPEG is hard-blocked, with Open in editor / Cancel (SPM-113)", async (e) => {
  const { pm, ids } = await openColors(e);
  const before = await disk(pm, "colors");
  await pm.run(async (b) => {
    await b.addFile("C:\\fixtures\\photo.jpg", 512, 512, "image/jpeg");
  }, null);
  await pm.tile(ids[1]).click();
  await pm.settle(200);
  await e.answerDialog(["C:\\fixtures\\photo.jpg"]);
  await pm.panelButton("Replace…").click();
  await pm.page.waitForSelector("[data-slot=dialog-content]");
  await pm.settle(300);
  const opens = await e.backend((b: any) => b.calls.filter((c: any) => c.cmd === "plugin:dialog|open").map((c: any) => c.info.options));
  expect(opens).toHaveLength(1);
  expect(opens[0].filters).toEqual([{ name: "Images", extensions: ["jpg", "jpeg", "jfif", "png", "webp"] }]);
  expect(await pm.dialogTitle()).toBe("Not a valid sticker");
  expect(await pm.dialogBody()).toContain('photo.jpg has an unsupported extension "jpg"; expected .png or .webp.');
  expect(await pm.dialogButtons()).toEqual(["Open in editor", "Cancel"]);
  await pm.clickDialog("Cancel");
  expect(await disk(pm, "colors")).toEqual(before);
  expect(await callsOf(pm, "replace_sticker")).toEqual([]);
});

e2e("[PV-19] the thumbnail slot's Create… asks where to start: Cancel is the default, an empty pack cannot copy, a copy opens Thumbnail mode", async (e) => {
  // An empty pack: copying a sticker is disabled with its reason.
  const pm = new Pm(e);
  await pm.run((b) => b.addPackRow("Empty", "empty"), null);
  await pm.showList();
  await pm.openByRowClick("Empty");
  await pm.page.locator(".pm-thumb-slot").click();
  await pm.settle(200);
  await pm.panelButton("Create…").click();
  await pm.page.waitForSelector("[data-slot=dialog-content]");
  await pm.settle(250);
  expect(await pm.dialogTitle()).toBe("Create a thumbnail?");
  expect(await pm.dialogBody()).toContain("A thumbnail is a 100×100 PNG or WEBP image, made in the Editor.");
  expect(await pm.dialogButtons()).toEqual(["From a new image…", "From a copy of a sticker…", "Cancel"]);
  expect(await pm.focusedLabel()).toBe("Cancel");
  expect(await pm.dialogButton("From a copy of a sticker…").isDisabled()).toBe(true);
  expect(await pm.title(pm.dialogButton("From a copy of a sticker…"))).toBe("This pack has no stickers yet");
  await pm.esc();
  expect(await pm.page.locator("[data-slot=dialog-content]").count()).toBe(0);
  expect(await e.activeTab()).toMatch(/^Pack Manager\n›\n/);

  // Colors, which has a thumbnail: the question says Replace, and a copy of #3 opens Thumbnail mode.
  const { ids } = await openColors(e);
  await pm.run((b) => b.addThumbnail(b.packs.find((p: any) => p.title === "Colors").id), null);
  await pm.refreshButton.click();
  await pm.settle(400);
  await pm.page.locator(".pm-thumb-slot").click();
  await pm.settle(200);
  await pm.panelButton("Replace…").click();
  await pm.page.waitForSelector("[data-slot=dialog-content]");
  await pm.settle(250);
  expect(await pm.dialogTitle()).toBe("Replace the thumbnail?");
  expect(await pm.dialogButton("From a copy of a sticker…").isEnabled()).toBe(true);
  await pm.clickDialog("From a copy of a sticker…");
  await pm.page.waitForSelector("[data-slot=dialog-content] .pm-thumb-picker");
  await pm.settle(300);
  expect(await pm.dialogTitle()).toBe("Copy which sticker?");
  expect(await pm.page.locator(".pm-thumb-picker .pm-confirm-card").count()).toBe(3);
  await pm.page.locator(".pm-thumb-picker .pm-confirm-card").nth(2).click();
  await editorOpened(e);
  expect(await e.activeTab()).toBe("Editor");
  expect(await e.readout()).toContain("100×100");
  // The copy's source is that sticker's file, and the save is the pack's thumbnail.
  const opened = await pm.run((b, id: number) => {
    const s = b.stickers.find((x: any) => x.id === id);
    return b.calls.filter((c: any) => c.cmd === "sticker_file_path").map((c: any) => c.info.stickerId).at(-1) === s.id;
  }, ids[2]);
  expect(opened).toBe(true);
  await e.openSave("Save thumbnail");
  expect(await e.saveDialog.innerText()).toContain("Colors");
});

// SPM-103: the e2e leg of the shared emoji-count fixture
// (src/shared/emoji-count-cases.json). The Rust core runs the same cases in
// stickers.rs and the webview's model layer in tests/emoji-count.test.ts, but
// bun's Intl data is not the browser's: this drives the REAL page's counter
// (the detail panel's "N / 20", Chromium's own grapheme segmentation) through
// the shared box, so the three cannot drift apart unnoticed (O-15's live
// fixture parity; the SPM-104 FEFF/NEL cases included).
interface EmojiCase {
  name: string;
  text: string;
  repeat?: number;
  count: number;
}

e2e("[SPM-103] the pack view's live emoji counter agrees with every shared emoji-count case", async (e) => {
  const pm = await openCats(e);
  const ids = await pm.run((b) => b.stickerIds(b.packs[0].id), null);
  await pm.tile(ids[0]).click();
  await pm.settle(250);
  for (const c of cases.cases as EmojiCase[]) {
    const text = c.text.repeat(c.repeat ?? 1);
    await pm.emojiBox.fill(text);
    expect(await pm.emojiCount(), `${c.name}: ${JSON.stringify(text)}`).toBe(`${c.count} / 20`);
  }
});

e2e("[PV-20] the pack view is not a web page: a mouse drag across it selects nothing, and message text stays selectable", async (e) => {
  const pm = await openCats(e);
  const grid = (await e.page.locator(".pm-grid").boundingBox())!;
  await e.page.mouse.move(grid.x + 2, grid.y + 2);
  await e.page.mouse.down();
  await e.page.mouse.move(grid.x + grid.width - 2, grid.y + grid.height + 120, { steps: 8 });
  await e.page.mouse.up();
  expect(await e.page.evaluate(() => window.getSelection()?.toString() ?? "")).toBe("");
  // An error line (a refused empty Title) can be selected and copied.
  await pm.titleInput.fill("");
  await pm.titleInput.press("Enter");
  await pm.settle(350);
  expect(await pm.message()).toBe("Enter a Title.");
  const style = await e.page.locator(".pm-notices p.message").evaluate((el) => {
    const cs = getComputedStyle(el) as any;
    return cs.userSelect ?? cs.webkitUserSelect;
  });
  expect(style).toBe("text");
});
