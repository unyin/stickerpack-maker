// CHECKLIST "Pack list" (PL-01..PL-11), against the fake Library. Every test
// name starts with its id (tests/e2e/CHECKLIST.md). The fake models the Rust
// commands' contracts (tests/e2e/fake/backend.ts), so what these tests exercise
// is the view's own behaviour: filtering, the create and delete flows, the
// one-issue badge rule, the grip drag, and what a failed check reports.
//
// The page's seed already holds one pack ("Cats", 3 stickers), so a test's own
// packs avoid that Title.
import { expect } from "bun:test";
import { e2e } from "./harness/test";
import { filesIn, Pm } from "./harness/pack-manager";

/** Seed packs straight into the Library (no files: the list reads facts only). */
const seed = (pm: Pm, ...packs: [string, string][]) =>
  pm.run((b, list: [string, string][]) => list.map(([title, shortName]) => b.addPackRow(title, shortName)), packs);

const titles = async (pm: Pm) => (await pm.rows()).map((r) => r.title);

/** The id of the pack with this Title (the page's seed pack included). */
const idOf = (pm: Pm, title: string) =>
  pm.run((b, t: string) => b.packs.find((p: any) => p.title === t).id, title);

e2e("[PL-01] search filters by Title or Short Name, counts the matches, and hides the grips", async (e) => {
  const pm = new Pm(e);
  await seed(pm, ["Dogs", "dogs"], ["Birds", "birds"], ["Sea Lions", "sea_lions"]);
  await pm.showList();
  expect(await pm.count()).toBe("4 packs");
  expect(await titles(pm)).toEqual(["Cats", "Dogs", "Birds", "Sea Lions"]);

  // By Title, case-insensitively.
  await pm.search("dO");
  expect(await pm.count()).toBe("1 of 4 packs");
  expect((await pm.rows()).filter((r) => !r.hidden).map((r) => r.title)).toEqual(["Dogs"]);
  // The grips go while the search filters (a hidden row makes a drop position ambiguous):
  // the matching, visible Dogs row shows none.
  expect(await pm.row("Dogs").isVisible()).toBe(true);
  expect(await pm.row("Dogs").locator(".pm-grip").count()).toBe(1);
  expect(await pm.row("Dogs").locator(".pm-grip").isVisible()).toBe(false);

  // By Short Name, since the query need not match the Title.
  await pm.search("sea_lio");
  expect((await pm.rows()).filter((r) => !r.hidden).map((r) => r.title)).toEqual(["Sea Lions"]);

  // A blank query (spaces only) shows everything and brings the grips back.
  await pm.search("   ");
  expect(await pm.count()).toBe("4 packs");
  expect((await pm.rows()).every((r) => !r.hidden)).toBe(true);
  expect(await pm.row("Dogs").locator(".pm-grip").isVisible()).toBe(true);

  // No match: the one empty item names the query, and no row shows.
  await pm.search("zzz");
  expect(await pm.count()).toBe("0 of 4 packs");
  expect((await pm.rows()).every((r) => r.hidden)).toBe(true);
  const empty = pm.page.locator("li.pm-empty-item", { hasText: "No packs match" });
  expect(await empty.isVisible()).toBe(true);
  expect(await empty.innerText()).toBe("No packs match “zzz”.");
});

e2e("[PL-02] the search text and its filter survive leaving the Pack Manager and coming back", async (e) => {
  const pm = new Pm(e);
  await seed(pm, ["Dogs", "dogs"]);
  await pm.showList();
  await pm.search("cat");
  expect(await pm.count()).toBe("1 of 2 packs");
  // The Editor in between: the list keeps its state, and a re-show re-reads the Library.
  await e.tab("Editor");
  await pm.showList();
  expect(await pm.searchBox.inputValue()).toBe("cat");
  expect(await pm.count()).toBe("1 of 2 packs");
  expect((await pm.rows()).filter((r) => !r.hidden).map((r) => r.title)).toEqual(["Cats"]);
});

e2e("[PL-03] New pack… derives the Short Name from the Title and opens the new Draft pack", async (e) => {
  const pm = new Pm(e);
  await pm.showList();
  await pm.page.locator('section.pm-list button:has-text("New pack…")').click();
  await pm.page.waitForSelector("[data-slot=dialog-content]");
  await pm.settle(250);
  expect(await pm.dialogTitle()).toBe("New pack");
  expect(await pm.dialogBody()).toContain("New packs start as Draft.");
  // The empty Title cannot be submitted, and the disabled Create button says why.
  expect(await pm.dialogButton("Create").isDisabled()).toBe(true);
  expect(await pm.title(pm.dialogButton("Create"))).toBe("Enter a Title.");

  await pm.dialog.locator('input[aria-label="Title"]').fill("My New Pack");
  await pm.settle(300);
  // The Short Name previews the Title's derived slug before any keystroke in it.
  expect(await pm.dialog.locator('input[aria-label="Short Name"]').inputValue()).toBe("my_new_pack");
  expect(await pm.dialogButton("Create").isEnabled()).toBe(true);
  await pm.clickDialog("Create");

  // The new pack opens at once: a Draft, empty.
  await pm.waitForPack();
  expect(await pm.phaseBadge()).toBe("Draft");
  expect(await pm.stickerCount()).toBe("0 stickers");
  expect(await pm.titleInput.inputValue()).toBe("My New Pack");
  expect(await pm.shortNameInput.inputValue()).toBe("my_new_pack");
  // New packs go to the top of the list.
  await pm.showList();
  expect(await titles(pm)).toEqual(["My New Pack", "Cats"]);
});

e2e("[PL-04] New pack… refuses a taken Short Name with the core's message; an edited Short Name is not derived again until it is cleared", async (e) => {
  const pm = new Pm(e);
  await pm.showList();
  await pm.page.locator('section.pm-list button:has-text("New pack…")').click();
  await pm.page.waitForSelector("[data-slot=dialog-content]");
  await pm.settle(250);
  const title = pm.dialog.locator('input[aria-label="Title"]');
  const short = pm.dialog.locator('input[aria-label="Short Name"]');
  await title.fill("Cats");
  await pm.settle(300);
  // The Library already holds "cats", so the derived name is made unique (packs::unique_auto_short_name).
  expect(await short.inputValue()).toBe("cats_2");
  expect(await pm.dialog.locator(".pm-hint").innerText()).toContain("Derived from the Title");
  // Typing the taken name itself is refused by the core, in its own words.
  await short.fill("cats");
  await pm.settle(150);
  await pm.clickDialog("Create");
  expect(await pm.dialog.locator("p.message").innerText()).toBe('Short Name "cats" is already used by another pack in this Library');
  expect(await pm.dialogTitle()).toBe("New pack");

  // Typing in the Short Name makes it the user's: the Title no longer derives it.
  await short.fill("my_cats");
  await pm.settle(150);
  expect(await pm.dialog.locator(".pm-hint").innerText()).toContain("Your Short Name");
  await title.fill("Cats Two");
  await pm.settle(300);
  expect(await short.inputValue()).toBe("my_cats");
  // Clearing it derives it from the Title again.
  await short.fill("");
  await pm.settle(300);
  expect(await short.inputValue()).toBe("cats_two");
  await pm.clickDialog("Create");
  await pm.waitForPack();
  expect(await pm.shortNameInput.inputValue()).toBe("cats_two");
});

e2e("[PL-03] a pack the Library cannot create is reported in the dialog, and nothing is created", async (e) => {
  const pm = new Pm(e);
  await pm.showList();
  await pm.run((b) => void b.dbFailures.set("createPack", "database is locked"), null);
  await pm.page.locator('section.pm-list button:has-text("New pack…")').click();
  await pm.page.waitForSelector("[data-slot=dialog-content]");
  await pm.settle(250);
  await pm.dialog.locator('input[aria-label="Title"]').fill("Dogs");
  await pm.settle(300);
  await pm.clickDialog("Create");
  await pm.settle(300);
  expect(await pm.dialog.locator("p.message").innerText()).toBe("cannot make room at the top of the pack order: database is locked");
  expect(await pm.dialogTitle()).toBe("New pack");
  await pm.esc();
  expect(await titles(pm)).toEqual(["Cats"]);
  expect(await pm.run((b) => b.folders.has("dogs"), null)).toBe(false);
});

e2e("[PL-04] New pack… treats a folder holding someone else's files as taken: typed, it is refused; derived, it is skipped", async (e) => {
  const pm = new Pm(e);
  await pm.run((b) => b.writeJunk("C:\\Library\\dogs\\notes.txt", 10), null);
  await pm.showList();
  await pm.page.locator('section.pm-list button:has-text("New pack…")').click();
  await pm.page.waitForSelector("[data-slot=dialog-content]");
  await pm.settle(250);
  const title = pm.dialog.locator('input[aria-label="Title"]');
  const short = pm.dialog.locator('input[aria-label="Short Name"]');
  await title.fill("Dogs");
  await pm.settle(300);
  // No pack is called "dogs", but its folder is not empty: the derived name moves on.
  expect(await short.inputValue()).toBe("dogs_2");
  await short.fill("dogs");
  await pm.settle(150);
  await pm.clickDialog("Create");
  await pm.settle(300);
  expect(await pm.dialog.locator("p.message").innerText()).toBe(
    "cannot create pack: C:\\Library\\dogs already exists and is not an empty folder; it does not belong to this pack, so move or remove it first",
  );
  await pm.esc();
  expect(await titles(pm)).toEqual(["Cats"]);
  // The foreign file is untouched.
  expect(await filesIn(pm, "C:\\Library\\dogs")).toEqual(["notes.txt"]);
});

e2e("[PL-05] Delete asks first: Cancel is the safe default, and Esc keeps the pack", async (e) => {
  const pm = new Pm(e);
  await pm.showList();
  await pm.row("Cats").locator('button:has-text("Delete")').click();
  await pm.page.waitForSelector("[data-slot=dialog-content]");
  await pm.settle(250);
  expect(await pm.dialogTitle()).toBe("Delete this pack?");
  expect(await pm.dialogBody()).toBe("Delete “Cats”? Its folder and 3 stickers are permanently deleted.");
  expect(await pm.dialogButtons()).toEqual(["Delete pack", "Cancel"]);
  // The safe choice holds the focus, and Esc chooses it.
  expect(await pm.focusedLabel()).toBe("Cancel");
  await pm.esc();
  expect(await pm.page.locator("[data-slot=dialog-content]").count()).toBe(0);
  expect(await titles(pm)).toEqual(["Cats"]);
  expect((await pm.calls()).includes("delete_pack")).toBe(false);
});

e2e("[PL-06] deleting a pack removes its row, its folder and files; a folder that cannot be removed is reported", async (e) => {
  const pm = new Pm(e);
  await pm.run(async (b) => {
    const dogs = b.addPackRow("Dogs", "dogs");
    for (let i = 0; i < 2; i++) await b.addSticker(dogs, 512, 512, "🐶");
    // Birds' Short Name edit is still pending: its files sit in the old folder, which is locked.
    const birds = b.addPackRow("Birds", "birds");
    b.packs.find((p: any) => p.id === birds).folderRenameFrom = "old_birds";
    await b.addFile("C:\\Library\\old_birds\\001.png", 512, 512);
    b.blockedPaths.set("C:\\Library\\old_birds", "Access is denied. (os error 5)");
  }, null);
  await pm.showList();
  expect(await filesIn(pm, "C:\\Library\\cats")).toEqual(["001.png", "002.png", "003.png"]);
  await pm.row("Cats").locator('button:has-text("Delete")').click();
  await pm.page.waitForSelector("[data-slot=dialog-content]");
  await pm.settle(150);
  await pm.clickDialog("Delete pack");
  expect(await titles(pm)).toEqual(["Dogs", "Birds"]);
  expect(await pm.listNotice()).toBe("Deleted “Cats”.");
  // The folder and every file in it are gone from the disk.
  expect(await filesIn(pm, "C:\\Library\\cats")).toEqual([]);
  expect(await pm.run((b) => b.folders.has("cats"), null)).toBe(false);

  // A locked folder: the row still goes, the notice names the path to remove, and the files stay.
  await pm.run((b) => void b.blockedPaths.set("C:\\Library\\dogs", "Access is denied. (os error 5)"), null);
  await pm.row("Dogs").locator('button:has-text("Delete")').click();
  await pm.page.waitForSelector("[data-slot=dialog-content]");
  await pm.settle(150);
  await pm.clickDialog("Delete pack");
  expect(await titles(pm)).toEqual(["Birds"]);
  expect(await pm.listNotice()).toBe(
    "“Dogs” is gone from the Library, but its folder could not be removed (Access is denied. (os error 5)). Delete C:\\Library\\dogs yourself.",
  );
  expect(await filesIn(pm, "C:\\Library\\dogs")).toEqual(["001.png", "002.png"]);

  // A pending folder rename: the leftover is the OLD folder, the one that still holds the files.
  await pm.row("Birds").locator('button:has-text("Delete")').click();
  await pm.page.waitForSelector("[data-slot=dialog-content]");
  await pm.settle(150);
  await pm.clickDialog("Delete pack");
  expect(await titles(pm)).toEqual([]);
  expect(await pm.listNotice()).toBe(
    "“Birds” is gone from the Library, but its folder could not be removed (Access is denied. (os error 5)). Delete C:\\Library\\old_birds yourself.",
  );
  expect(await filesIn(pm, "C:\\Library\\old_birds")).toEqual(["001.png"]);
});

e2e("[PL-06] deleting a pack whose folder is already absent succeeds without a warning", async (e) => {
  const pm = new Pm(e);
  await pm.showList();
  await pm.run((b) => {
    for (const path of b.files.keys()) if (path.startsWith("C:\\Library\\cats\\")) b.files.delete(path);
    b.folders.delete("cats");
  }, null);
  await pm.row("Cats").getByRole("button", { name: "Delete" }).click();
  await pm.clickDialog("Delete pack");
  expect(await titles(pm)).toEqual([]);
  expect(await pm.listNotice()).toBe("Deleted “Cats”.");
  expect(await pm.listMessage()).toBe("");
});

e2e("[PL-06] the remove-dir fault seam reports a blocked parent even when the pack folder is absent", async (e) => {
  const pm = new Pm(e);
  await pm.showList();
  // files.rs engine_remove_dir_all checks the cfg(test) fault before touching the filesystem.
  await pm.run((b) => {
    for (const k of [...b.files.keys()]) if (k.startsWith("C:\\Library\\cats\\")) b.files.delete(k);
    b.folders.delete("cats");
    b.blockedPaths.set("C:\\Library", "Access is denied. (os error 5)");
  }, null);
  await pm.row("Cats").locator('button:has-text("Delete")').click();
  await pm.page.waitForSelector("[data-slot=dialog-content]");
  await pm.settle(150);
  await pm.clickDialog("Delete pack");
  expect(await titles(pm)).toEqual([]);
  expect(await pm.listNotice()).toBe(
    "“Cats” is gone from the Library, but its folder could not be removed (Access is denied. (os error 5)). Delete C:\\Library\\cats yourself.",
  );
});

e2e("[PL-06b] deleting a Live pack warns that Telegram keeps it, asks first, and deletes only the local folder", async (e) => {
  const pm = new Pm(e);
  await pm.run((b) => void (b.packs[0].status = "live"), null);
  await pm.showList();
  const before = await filesIn(pm, "C:\\Library\\cats");
  expect(before).toEqual(["001.png", "002.png", "003.png"]);
  await pm.row("Cats").locator('button:has-text("Delete")').click();
  await pm.page.waitForSelector("[data-slot=dialog-content]");
  await pm.settle(250);
  expect(await pm.dialogTitle()).toBe("Delete this Live pack locally?");
  const paragraphs = (await pm.dialog.locator("p").allInnerTexts()).map((t) => t.trim());
  expect(paragraphs).toContain(
    "Delete “Cats” from this Library? Its local folder and 3 stickers are deleted from this computer only. The pack stays on Telegram: remove it there via @Stickers.",
  );
  expect(paragraphs).toContain("This does not delete the pack on Telegram.");
  expect(await pm.dialogButtons()).toEqual(["Delete locally", "Cancel"]);
  // Cancel is the safe default: Esc keeps the pack and every file.
  expect(await pm.focusedLabel()).toBe("Cancel");
  await pm.esc();
  expect(await titles(pm)).toEqual(["Cats"]);
  expect((await pm.calls()).includes("delete_pack")).toBe(false);
  expect(await filesIn(pm, "C:\\Library\\cats")).toEqual(before);

  // Confirmed: the local folder and files go.
  await pm.row("Cats").locator('button:has-text("Delete")').click();
  await pm.page.waitForSelector("[data-slot=dialog-content]");
  await pm.settle(250);
  await pm.clickDialog("Delete locally");
  expect(await titles(pm)).toEqual([]);
  expect(await pm.listNotice()).toBe("Deleted “Cats”.");
  expect(await filesIn(pm, "C:\\Library\\cats")).toEqual([]);
});

e2e("[PL-07] a row's badge is the most severe issue plus the others, each as a tooltip line", async (e) => {
  const pm = new Pm(e);
  await pm.run(async (b) => {
    const id = b.addPackRow("Dogs", "dogs");
    for (let i = 1; i <= 3; i++) await b.addSticker(id, 512, 512, "😀");
    const ids = b.stickerIds(id);
    b.dropStickerFile(ids[0]); // 1 Missing
    b.setEmoji(ids[1], ""); // an Emoji String outside 1–20
    b.setEmoji(ids[2], "😀".repeat(21)); // a second one: the rule counts them as ONE issue
  }, null);
  await pm.showList();
  const row = (await pm.rows()).find((r) => r.title === "Dogs")!;
  // Missing is the most severe; the emoji problems follow as one issue.
  expect(row.status).toBe("1 Missing +1");
  expect(row.statusTitle).toBe("1 sticker is Missing\n2 stickers' Emoji Strings are outside 1–20");
  // The Missing count comes from the files, so the stand-in thumbnail is Missing too.
  expect(row.thumb).toBe("No thumbnail: Telegram shows the first sticker, which is Missing");
  // A present first sticker is previewed instead.
  const catsRow = (await pm.rows()).find((r) => r.title === "Cats")!;
  expect(catsRow.status).toBe("Ready to upload");
  expect(catsRow.thumb).toBe("No thumbnail: Telegram shows the first sticker");
  // What the owner sees: hovering the badge opens the styled tooltip, one issue per line.
  const badge = pm.row("Dogs").locator(".pm-status-cell [data-slot=badge]");
  expect(await e.hoverTip(badge)).toBe("1 sticker is Missing\n2 stickers' Emoji Strings are outside 1–20");
  const tip = pm.page.locator("[data-slot=tooltip-content]").last();
  const lineHeight = parseFloat(await tip.evaluate((n) => getComputedStyle(n).lineHeight));
  expect((await tip.boundingBox())!.height).toBeGreaterThanOrEqual(2 * lineHeight);
});

e2e("[PL-07] a Missing thumbnail outranks an emoji issue, and both show in the tooltip", async (e) => {
  const pm = new Pm(e);
  await pm.run(async (b) => {
    const id = b.addPackRow("Birds", "birds");
    for (let i = 1; i <= 2; i++) await b.addSticker(id, 512, 512, "🐦");
    await b.addThumbnail(id);
    b.dropThumbnailFile(id);
    b.setEmoji(b.stickerIds(id)[1], "");
  }, null);
  await pm.showList();
  const row = (await pm.rows()).find((r) => r.title === "Birds")!;
  expect(row.status).toBe("Thumbnail Missing +1");
  const badge = pm.row("Birds").locator(".pm-status-cell [data-slot=badge]");
  expect(await e.hoverTip(badge)).toBe("The thumbnail file is Missing\n1 sticker's Emoji String is outside 1–20");
});

e2e("[PL-08] the status badge: a clean Draft reads Ready to upload, a clean Live pack reads nothing", async (e) => {
  const pm = new Pm(e);
  await pm.run(async (b) => {
    const id = b.addPackRow("Dogs", "dogs");
    for (let i = 1; i <= 2; i++) await b.addSticker(id, 512, 512, "😎");
    b.packs.find((p: any) => p.id === id).status = "live";
  }, null);
  await pm.showList();
  const rows = await pm.rows();
  expect(rows.find((r) => r.title === "Dogs")!.status).toBe("");
  expect(rows.find((r) => r.title === "Cats")!.status).toBe("Ready to upload");
  expect(rows.find((r) => r.title === "Cats")!.statusTitle).toBe("Every check passes: ready for @Stickers");
});

e2e("[PL-09] a grip drag reorders the list; Esc mid-drag cancels it", async (e) => {
  const pm = new Pm(e);
  await seed(pm, ["Dogs", "dogs"], ["Birds", "birds"]);
  await pm.showList();
  expect(await titles(pm)).toEqual(["Cats", "Dogs", "Birds"]);
  await pm.dragRow("Birds", "Cats");
  expect(await titles(pm)).toEqual(["Birds", "Cats", "Dogs"]);
  expect((await pm.calls()).filter((c) => c === "reorder_pack")).toHaveLength(1);

  // Esc mid-drag: a drop that WOULD move Dogs to the top moves nothing and stores nothing.
  await pm.dragRow("Dogs", "Birds", { esc: true });
  expect(await titles(pm)).toEqual(["Birds", "Cats", "Dogs"]);
  expect((await pm.calls()).filter((c) => c === "reorder_pack")).toHaveLength(1);
  // The drag's trailing click must not open the pack either.
  expect(await pm.page.locator(".pm-list").count()).toBe(1);
});

e2e("[PL-09b] a drop the Library cannot store is reported in the core's words and the list keeps its order", async (e) => {
  const pm = new Pm(e);
  await seed(pm, ["Dogs", "dogs"], ["Birds", "birds"]);
  await pm.showList();
  await pm.run((b) => void b.dbFailures.set("reorderPacks", "database is locked"), null);
  await pm.dragRow("Birds", "Cats");
  await pm.settle(300);
  expect(await pm.listMessage()).toBe("cannot reorder packs: database is locked");
  // The list shows the stored order, not the dropped one, and the Library kept it.
  expect(await titles(pm)).toEqual(["Cats", "Dogs", "Birds"]);
  expect(await pm.run((b) => b.packs.map((p: any) => p.title), null)).toEqual(["Cats", "Dogs", "Birds"]);
  // The next drop works and clears the message.
  await pm.dragRow("Birds", "Cats");
  await pm.settle(300);
  expect(await titles(pm)).toEqual(["Birds", "Cats", "Dogs"]);
  expect(await pm.listMessage()).toBe("");
});

e2e("[PL-10] a row click opens its pack; the tab names it and the back button returns to the list", async (e) => {
  const pm = new Pm(e);
  await pm.showList();
  // Click the row itself, away from its buttons.
  await pm.page.locator("li.pm-pack-row").first().click({ position: { x: 300, y: 12 } });
  await pm.waitForPack();
  expect(await pm.titleInput.inputValue()).toBe("Cats");
  expect(await e.page.locator('button.nav-btn[data-active] .tab-pack').innerText()).toBe("Cats");
  // The back button shows only while a pack is open.
  const back = e.page.locator(".tb-back");
  expect(await back.isVisible()).toBe(true);
  expect(await pm.title(back)).toBe("Back to the list of packs");
  await back.click();
  await pm.page.waitForSelector(".pm-list");
  await pm.settle(250);
  expect(await pm.page.locator(".tb-back").isVisible()).toBe(false);
  expect(await titles(pm)).toEqual(["Cats"]);
});

e2e("[PL-11] a pack whose check fails says so, and opening it reports the reason", async (e) => {
  const pm = new Pm(e);
  await seed(pm, ["Dogs", "dogs"]);
  const dogs = await idOf(pm, "Dogs");
  const reason =
    "cannot rename pack folder C:\\Library\\dogs_old to C:\\Library\\dogs: Access is denied. (os error 5); close any window using it and refresh";
  await pm.run((b, [id, why]: [number, string]) => void b.checkFailures.set(id, why), [dogs, reason]);
  await pm.showList();
  const row = (await pm.rows()).find((r) => r.title === "Dogs")!;
  expect(row.status).toBe("Check failed");
  expect(row.statusTitle).toBe(reason);
  // The file facts were never verified, so the row previews nothing.
  expect(row.thumb).toBe("The pack could not be checked");

  // Opening it fails into the list's message line, with the core's reason.
  await pm.row("Dogs").locator(".pm-pack-open").click();
  await pm.page.waitForSelector(".pm-list");
  await pm.settle(300);
  expect(await pm.listMessage()).toBe(`Cannot open the pack: ${reason}`);
});

e2e("[SPM-112] the Pack list's Draft and Live badge text is centred in its pill, both pills one width", async (e) => {
  const pm = new Pm(e);
  await seed(pm, ["Dogs", "dogs"]);
  await pm.run((b) => void (b.packs.find((p: any) => p.title === "Dogs").status = "live"), null);
  await pm.showList();
  const found = await pm.page.evaluate(() =>
    [...document.querySelectorAll("[data-slot=badge]")]
      .filter((el) => ["Draft", "Live"].includes((el.textContent ?? "").trim()))
      .map((el) => {
        const range = document.createRange();
        range.selectNodeContents(el.firstChild!);
        const t = range.getBoundingClientRect();
        const p = el.getBoundingClientRect();
        return { text: (el.textContent ?? "").trim(), off: t.left + t.width / 2 - (p.left + p.width / 2), width: p.width };
      }),
  );
  expect(new Set(found.map((f) => f.text))).toEqual(new Set(["Draft", "Live"]));
  for (const f of found) expect(Math.abs(f.off), `${f.text}: text centred`).toBeLessThanOrEqual(0.5);
  expect(Math.max(...found.map((f) => f.width)) - Math.min(...found.map((f) => f.width)), "equal pill widths").toBeLessThanOrEqual(0.5);
});
