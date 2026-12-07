// Checklist "Right panel" (items 19-26).
import { expect } from "bun:test";
import { e2e } from "./harness/test";
import { FIX, type Ed } from "./harness/editor";

/** Paste a small PNG as a new layer through the real paste path; waits for the new row. */
async function pasteLayer(e: Ed): Promise<void> {
  const n = (await e.layers()).length;
  await e.page.evaluate(() => {
    const file = (window as any).__e2e.backend.files.get("C:\\fixtures\\small.png");
    const dt = new DataTransfer();
    dt.items.add(new File([file.bytes], "clip.png", { type: "image/png" }));
    document.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
  });
  await e.page.waitForFunction((k) => document.querySelectorAll(".editor-layers-list li").length === k + 1, n);
}

const listBox = (e: Ed) => e.page.locator(".editor-layers-list").evaluate((el) => {
  const r = el.getBoundingClientRect();
  return { top: r.top, bottom: r.bottom, scrollTop: (el as HTMLElement).scrollTop, scrollHeight: el.scrollHeight, clientHeight: el.clientHeight };
});
const rowBox = (e: Ed, id: string) =>
  e.page.locator(`.editor-layers-list li[data-layer-id="${id}"]`).evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { top: r.top, bottom: r.bottom };
  });

e2e("[#19] selecting a layer far down the stack scrolls the list to reveal it without moving rows already in view", async (e) => {
  await e.openImage(FIX.photo);
  for (let i = 0; i < 12; i++) await pasteLayer(e);
  const box0 = await listBox(e);
  expect(box0.scrollHeight, "the list overflows (13 rows)").toBeGreaterThan(box0.clientHeight);
  const rows = await e.layers();
  const base = rows[0].id;
  const top = rows.at(-1)!.id;
  // the newest layer was revealed when added; the base is out of view
  const inView = (b: { top: number; bottom: number }, l: { top: number; bottom: number }) => b.top >= l.top - 0.5 && b.bottom <= l.bottom + 0.5;
  expect(inView(await rowBox(e, top), box0)).toBe(true);
  expect(inView(await rowBox(e, base), box0)).toBe(false);
  // selecting the visible row does not scroll anything
  const before = await listBox(e);
  await e.page.locator(`.editor-layers-list li[data-layer-id="${top}"]`).click();
  await e.settle(150);
  expect((await listBox(e)).scrollTop).toBe(before.scrollTop);
  // select the base by clicking on the canvas where only it is (its corner): the list reveals it
  await e.clickDoc(120, 170);
  await e.settle(200);
  const sel = (await e.layers()).filter((l) => l.selected);
  expect(sel.map((l) => l.id)).toEqual([base]);
  const after = await listBox(e);
  expect(inView(await rowBox(e, base), after), "the base row is now fully in view").toBe(true);
  // minimal scroll: the row sits flush with an edge of the box, it is not centred
  const rb = await rowBox(e, base);
  expect(Math.min(Math.abs(rb.top - after.top), Math.abs(rb.bottom - after.bottom))).toBeLessThan(2);
});

e2e("[#20] layer actions Add / Delete / Move up / Move down / Merge enable and disable by the rules, with their reasons and the hint line", async (e) => {
  await e.openImage(FIX.photo);
  const t = (cls: string) => e.page.locator(`button.${cls}`);
  const st = async (cls: string) => ({ off: await t(cls).isDisabled(), title: await e.title(t(cls)) });
  // nothing selected
  expect(await st("editor-cell-delete")).toEqual({ off: true, title: "Delete (Delete key) — Select the layers to delete." });
  expect(await st("editor-cell-up")).toEqual({ off: true, title: "Move up — Select one layer to move it" });
  expect(await st("editor-cell-down")).toEqual({ off: true, title: "Move down — Select one layer to move it" });
  expect(await st("editor-cell-merge")).toEqual({ off: true, title: "Merge selected — Select two or more layers to merge." });
  expect(await e.page.locator("p.editor-hint").first().innerText()).toBe("");
  expect(await t("editor-cell-add").isEnabled()).toBe(true);
  // Add: press it twice; each press asks the picker for an image and adds it as one more layer
  for (const k of [1, 2]) {
    const before = (await e.layers()).map((l) => l.id);
    await e.answerDialog("C:\\fixtures\\small.png");
    await t("editor-cell-add").click();
    await e.page.waitForFunction((n) => document.querySelectorAll(".editor-layers-list li").length === n + 1, before.length);
    await e.settle(150);
    const now = await e.layers();
    expect(now.length).toBe(k + 1);
    // the earlier layers keep their order; the new one sits above them and is the only one selected
    expect(now.slice(0, -1).map((l) => l.id)).toEqual(before);
    expect(now.map((l) => l.selected)).toEqual([...before.map(() => false), true]);
  }
  expect((await e.layers()).length).toBe(3);
  // the newest is selected: top of the stack
  expect(await st("editor-cell-up")).toEqual({ off: true, title: "Move up — The layer is already at the top" });
  expect((await st("editor-cell-down")).off).toBe(false);
  expect(await st("editor-cell-delete")).toMatchObject({ off: false });
  expect((await st("editor-cell-merge")).off).toBe(true);
  expect(await e.page.locator("p.editor-hint").first().innerText()).toBe("Select two or more layers to merge.");
  // bottom row selected
  await e.page.locator(".editor-layers-list li").first().click();
  expect(await st("editor-cell-down")).toEqual({ off: true, title: "Move down — The layer is already at the bottom" });
  expect((await st("editor-cell-up")).off).toBe(false);
  // Move up changes the stack order
  const order = (await e.layers()).map((l) => l.id);
  await t("editor-cell-up").click();
  await e.settle(150);
  const moved = (await e.layers()).map((l) => l.id);
  expect(moved).toEqual([order[1], order[0], order[2]]);
  await t("editor-cell-down").click();
  expect((await e.layers()).map((l) => l.id)).toEqual(order);
  // two selected: Merge enables, hint empties of the merge reason
  await e.page.locator(".editor-layers-list li").nth(1).click({ modifiers: ["ControlOrMeta"] });
  expect((await e.layers()).filter((l) => l.selected).length).toBe(2);
  expect((await st("editor-cell-merge")).off).toBe(false);
  expect((await st("editor-cell-up")).title).toBe("Move up — Select one layer to move it");
  await t("editor-cell-merge").click();
  await e.page.waitForFunction(() => document.querySelectorAll(".editor-layers-list li").length === 2);
  expect((await e.actions()).at(-1)).toMatch(/Merge/);
  // all layers selected: Delete keeps one layer
  await e.page.locator(".editor-layers-list li").first().click();
  await e.page.locator(".editor-layers-list li").nth(1).click({ modifiers: ["ControlOrMeta"] });
  expect((await st("editor-cell-delete")).off).toBe(true);
  expect((await st("editor-cell-delete")).title).toMatch(/^Delete \(Delete key\) — .+/);
  // one selected: Delete removes it
  await e.page.locator(".editor-layers-list li").nth(1).click();
  await t("editor-cell-delete").click();
  await e.settle(150);
  expect((await e.layers()).length).toBe(1);
  // Add image as layer… PRESSED for real (the picker's file, not a synthetic
  // paste): it lands on top at its native size, centred on the 512x512 canvas,
  // selected, as one undo step named after the action.
  const trail = await e.actions();
  await e.answerDialog(FIX.photo);
  await t("editor-cell-add").click();
  await e.page.waitForFunction(() => document.querySelectorAll(".editor-layers-list li").length === 2);
  await e.settle(200);
  const added = (await e.layers())[1];
  expect(added.name, "the picked file's own name").toBe("photo.png");
  expect(added.selected, "the new layer is the selection").toBe(true);
  expect(await e.actions(), "one undo step, named after the action").toEqual([...trail, "Add image as layer"]);
  const doc = await e.sessionDoc();
  expect([doc.layers[1].w, doc.layers[1].h], "native pixel size").toEqual([300, 200]);
  expect([doc.layers[1].transform.x, doc.layers[1].transform.y], "centred: round((512-300)/2), round((512-200)/2)").toEqual([106, 156]);
});

e2e("[#21] the Actions tab's current badge follows undo and redo (undo x3, redo)", async (e) => {
  await e.openImage(FIX.photo);
  for (const to of [[260, 260], [270, 250], [250, 270], [240, 240]] as [number, number][]) await e.dragDoc([256, 256], to);
  await e.layerTab("Actions");
  const rows = await e.actions();
  expect(rows.length).toBe(5); // Opened image + 4 moves
  const badgeRows = async () => e.page.$$eval(".editor-actions-list > li:not(.editor-actions-fill)", (ls) => ls.filter((l) => l.querySelector(".editor-actions-badge")).map((l) => (l.firstChild?.textContent ?? "").trim()));
  expect(await badgeRows()).toEqual(["Move layer"]);
  const indexOfCurrent = async () => e.page.$$eval(".editor-actions-list > li:not(.editor-actions-fill):not(.editor-actions-empty)", (ls) => ls.findIndex((l) => l.classList.contains("is-current")));
  expect(await indexOfCurrent()).toBe(4);
  for (const expected of [3, 2, 1]) {
    await e.btn("Undo").click();
    await e.settle(100);
    expect(await indexOfCurrent()).toBe(expected);
    expect((await e.page.locator(".editor-actions-badge").count()), "exactly one badge").toBe(1);
  }
  await e.btn("Redo").click();
  await e.settle(100);
  expect(await indexOfCurrent()).toBe(2);
  expect(await e.page.locator(".editor-actions-list li.is-current").getAttribute("aria-current")).toBe("step");
  // the rows beyond the current one stay listed (redo trail)
  expect((await e.actions()).length).toBe(5);
});

e2e("[#22] with a long Actions list, an app-tab trip away and back leaves the current row in view", async (e) => {
  await e.openImage(FIX.photo);
  for (let i = 0; i < 26; i++) await e.dragDoc([256, 256], [256 + ((i % 2) * 6 - 3), 256 + 4], { steps: 2 });
  await e.layerTab("Actions");
  const inView = () =>
    e.page.evaluate(() => {
      const list = document.querySelector(".editor-actions-box") as HTMLElement;
      const rows = list.querySelector(".editor-actions-list") as HTMLElement;
      const cur = rows.querySelector("li.is-current") as HTMLElement;
      const a = list.getBoundingClientRect(), b = cur.getBoundingClientRect();
      return { fits: b.top >= a.top - 0.5 && b.bottom <= a.bottom + 0.5, scrollable: list.scrollHeight > list.clientHeight, scrollTop: list.scrollTop };
    });
  let v = await inView();
  expect(v.scrollable, "the list is long enough to scroll").toBe(true);
  expect(v.fits).toBe(true);
  await e.tab("Pack Manager");
  await e.tab("Editor");
  expect(await e.activeLayerTab()).toBe("Actions");
  v = await inView();
  expect(v.fits, "current row in view after a round trip at the end").toBe(true);
  // undo to the very first row, round trip again: the first row is in view (scrolled back up)
  for (let i = 0; i < 26; i++) await e.btn("Undo").click();
  await e.settle(150);
  await e.tab("Settings");
  await e.tab("Editor");
  v = await inView();
  expect(v.fits, "current row in view after undoing to the top").toBe(true);
  expect(v.scrollTop).toBe(0);
});

e2e("[#23] Emoji box: Enter commits and hands focus back, Shift+Enter adds a line, 21 emoji warns with the exact count warning and 20 does not, nothing blocks, shortcuts typed in the box act on the box only", async (e) => {
  await e.openImage(FIX.photo);
  await e.layerTab("Emoji");
  const box = e.page.locator("textarea.editor-emoji-input");
  expect(await box.isEnabled()).toBe(true);
  await box.click();
  await e.page.keyboard.type("😀😎");
  await e.page.keyboard.press("Enter");
  await e.settle(200);
  expect(await e.page.evaluate(() => document.activeElement?.tagName), "focus handed back").not.toBe("TEXTAREA");
  expect(await box.inputValue()).toBe("😀😎");
  // the staged value survives a tab trip
  await e.tab("Pack Manager");
  await e.tab("Editor");
  expect(await e.page.locator("textarea.editor-emoji-input").inputValue()).toBe("😀😎");
  // One document step, which also selects the base layer: Delete and Ctrl+Z below then have something to act on
  await e.dragDoc([256, 256], [270, 266]);
  await e.layerTab("Emoji");
  expect((await e.layers())[0].selected).toBe(true);
  // Shift+Enter adds a line and does not commit/blur
  await box.click();
  await e.page.keyboard.press("End");
  await e.page.keyboard.press("Shift+Enter");
  await e.page.keyboard.type("🎉");
  expect(await box.inputValue()).toBe("😀😎\n🎉");
  expect(await e.page.evaluate(() => document.activeElement?.tagName)).toBe("TEXTAREA");
  // Ctrl+Z, Delete and tool letters typed in the box act on the box only
  const layersBefore = await e.layers();
  const actionsBefore = await e.actions();
  expect(actionsBefore).toEqual(["Opened image", "Move layer"]);
  await e.page.keyboard.type("rwvo");
  expect(await box.inputValue(), "the letters went into the box").toContain("rwvo");
  await e.page.keyboard.press("Home");
  await e.page.keyboard.press("Delete"); // deletes a character of the box, not the selected layer
  const afterDelete = await box.inputValue();
  expect(afterDelete.length).toBeLessThan("😀😎\n🎉rwvo".length);
  await e.page.keyboard.press("ControlOrMeta+z"); // the box's own undo, not the document's
  await e.settle(150);
  expect(await box.inputValue(), "Ctrl+Z changed the box's own text").not.toBe(afterDelete);
  expect(await e.layers(), "layer list untouched (the base layer still there and selected)").toEqual(layersBefore);
  expect(await e.actions(), "Actions trail untouched").toEqual(actionsBefore);
  expect(await e.undoEnabled()).toBe(true);
  expect(await e.tool("Move").getAttribute("aria-pressed"), "tool letters typed in the box change no tool").toBe("true");
  await e.page.keyboard.press("Escape");
  // more than 20 emoji: the exact warn-only count warning (SPEC §3, §7; the
  // wording is the Pack Manager's own, `emojiWarning`), and nothing blocks
  await box.fill("😀".repeat(21));
  await box.press("Enter");
  await e.settle(250);
  expect(await e.say()).toBe("21 emoji: Telegram allows at most 20.");
  expect(await e.message.getAttribute("class"), "a note, not an error").toContain("is-note");
  expect(await box.isEnabled()).toBe(true);
  expect(await box.inputValue()).toBe("😀".repeat(21));
  expect(await e.btn("Save…").isEnabled()).toBe(true);
  // exactly 20 is inside the range: the warning clears (the boundary, not just "some warning")
  await box.fill("😀".repeat(20));
  await box.press("Enter");
  await e.settle(250);
  expect(await e.say(), "20 emoji is in range, so the warning is gone").toBe("");
  expect(await box.inputValue()).toBe("😀".repeat(20));
});

e2e("[#23b] a blocked Emoji box is disabled and shows its reason (origin sticker gone / other Library)", async (e) => {
  const stickerId = 102;
  await e.openPack("Cats");
  await e.backend((b) => b.vanishOnImport.add(102));
  await e.editSticker(stickerId);
  await e.layerTab("Emoji");
  await e.settle(300);
  const box = e.page.locator("textarea.editor-emoji-input");
  expect(await box.isDisabled()).toBe(true);
  expect(await e.title(box)).toBe(
    "Emoji String — This sticker no longer exists (it was deleted or moved since it was opened), so its Emoji String cannot be edited.",
  );
});

e2e("[#24] the right panel left on Actions survives a trip to the Pack Manager and back", async (e) => {
  await e.openImage(FIX.photo);
  await e.layerTab("Actions");
  await e.openPack("Cats");
  await e.tab("Editor");
  expect(await e.activeLayerTab()).toBe("Actions");
  expect(await e.page.locator("#editor-layer-panel-actions").isVisible()).toBe(true);
  await e.layerTab("Emoji");
  await e.tab("Settings");
  await e.tab("Editor");
  expect(await e.activeLayerTab()).toBe("Emoji");
});

e2e("[#25] a Thumbnail session hides the Emoji tab and shows Layers; a sticker session brings Emoji back", async (e) => {
  await e.openPack("Cats");
  await e.openThumbnailSession();
  expect(await e.page.locator("#editor-layer-tab-emoji").isVisible(), "Emoji tab hidden").toBe(false);
  expect(await e.activeLayerTab()).toBe("Layers");
  // A real edit (one more layer from the picker), so Close's unsaved-changes question is REQUIRED below.
  await dirtyByAddingALayer(e);
  // end it; a sticker session brings Emoji back
  await closeWithDiscard(e);
  await e.openImage(FIX.photo);
  expect(await e.page.locator("#editor-layer-tab-emoji").isVisible(), "Emoji tab back").toBe(true);
});

e2e("[#25b] the Unsaved changes question: Keep editing, and Esc (the safe choice, SPEC §2), keep the session, its edits and its undo trail; Discard ends it and drops them", async (e) => {
  await e.openImage(FIX.photo);
  await e.dragDoc([256, 256], [276, 268]); // one Move layer step: dirty
  expect(await e.dirty()).toBe(true);
  const layers = await e.layers();
  expect(await e.actions()).toEqual(["Opened image", "Move layer"]);
  const dialog = (title: string) => e.page.locator(`[data-slot=dialog-content] h2:has-text('${title}')`);

  // ---- Keep editing: nothing changes ----
  await e.btn("Close").click();
  const dlg = e.page.locator("[data-slot=dialog-content]");
  await dlg.waitFor();
  expect(await dlg.locator("h2").innerText()).toBe("Unsaved changes");
  expect(await dlg.locator("p").first().innerText()).toBe(
    "The editor has unsaved changes. Do you want to discard these or continue editing?",
  );
  expect((await dlg.locator("button").allInnerTexts()).map((t) => t.trim()), "action first, the safe choice last").toEqual([
    "Discard",
    "Keep editing",
  ]);
  await dlg.locator("button:has-text('Keep editing')").click();
  await e.settle(250);
  expect(await dialog("Unsaved changes").count(), "the question closed").toBe(0);
  expect(await e.page.locator(".editor-workspace:not([hidden])").count(), "the session is still open").toBe(1);
  expect(await e.layers(), "the layers, selection and all").toEqual(layers);
  expect(await e.actions(), "the undo trail").toEqual(["Opened image", "Move layer"]);
  expect(await e.dirty(), "still unsaved").toBe(true);
  expect(await e.undoEnabled()).toBe(true);

  // ---- Esc: the safe choice, exactly as Keep editing (SPEC §2: "Esc and closing choose the safe option") ----
  await e.btn("Close").click();
  await dialog("Unsaved changes").waitFor();
  await e.page.keyboard.press("Escape");
  expect(await e.until(() => dialog("Unsaved changes").count(), (n) => n === 0), "Esc closed the question").toBe(0);
  await e.idle();
  expect(await e.page.locator(".editor-workspace:not([hidden])").count(), "the session is still open").toBe(1);
  expect(await e.layers(), "the layers, selection and all").toEqual(layers);
  expect(await e.actions(), "the undo trail").toEqual(["Opened image", "Move layer"]);
  expect(await e.dirty(), "still unsaved").toBe(true);

  // ---- Discard: the session ends, and the edits went with it ----
  await e.btn("Close").click();
  await dialog("Unsaved changes").waitFor();
  await dlg.locator("button:has-text('Discard')").click();
  await e.page.waitForSelector(".editor-empty:not([hidden])");
  await e.settle(250);
  expect(await e.page.locator(".editor-workspace:not([hidden])").count(), "no session").toBe(0);
  expect(await e.layers(), "no layers survive").toEqual([]);
  expect(await e.dirty()).toBe(false);
  expect(await e.undoEnabled()).toBe(false);
});

e2e("[#26] a Thumbnail session on Actions: Close, open another Thumbnail session: still on Actions", async (e) => {
  await e.openPack("Cats");
  await e.openThumbnailSession();
  await dirtyByAddingALayer(e); // dirty, so Close asks (required)
  await e.layerTab("Actions");
  expect(await e.activeLayerTab()).toBe("Actions");
  await closeWithDiscard(e);
  await e.openPack("Cats");
  await e.openThumbnailSession();
  expect(await e.activeLayerTab()).toBe("Actions");
});

/** Make the open session dirty with a real edit that needs no canvas geometry: one more layer. */
async function dirtyByAddingALayer(e: Ed): Promise<void> {
  const rows = (await e.layers()).length;
  await e.answerDialog(FIX.small);
  await e.page.locator("button.editor-cell-add").click();
  await e.page.waitForFunction((n) => document.querySelectorAll(".editor-layers-list li").length === n + 1, rows);
  await e.settle(200);
  expect(await e.dirty(), "the session has unsaved changes").toBe(true);
}

/**
 * Close a DIRTY session and take Discard: the Unsaved changes question is
 * required (no "if it appears" tolerance — a session that lost its warning
 * would close silently, which is exactly the bug T5 names), and the click's
 * real outcome is asserted: the Editor is empty again.
 */
async function closeWithDiscard(e: Ed): Promise<void> {
  await e.btn("Close").click();
  const d = e.page.locator("[data-slot=dialog-content]");
  await d.waitFor();
  expect(await d.locator("h2").innerText()).toBe("Unsaved changes");
  expect((await d.locator("button").allInnerTexts()).map((t) => t.trim())).toEqual(["Discard", "Keep editing"]);
  await d.locator("button:has-text('Discard')").click();
  await e.page.waitForSelector(".editor-empty:not([hidden])");
  await e.settle(200);
}
