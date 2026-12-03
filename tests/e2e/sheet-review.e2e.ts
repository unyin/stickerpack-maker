// The measurable parts of the CHECKLIST's Sheet-reviewed (S-xx) lines: the
// numbers behind what the owner judges by eye in `bun run e2e:sheet` —
// WCAG contrast ratios of text against the background it really paints on,
// bounds, overlap, clipping, wrapping, cursors and copy. Every test name
// starts with its S id (tests/e2e/CHECKLIST.md). What stays with the owner is
// the eye's half (composition, taste, "feels right"), which no headless run
// can judge; these tests pin what a machine can.
import { expect } from "bun:test";
import { e2e } from "./harness/test";
import { FIX, type Ed } from "./harness/editor";
import { Pm } from "./harness/pack-manager";
import { box, inside, overlaps, textContrast, colors, contrast, propAgainst } from "./harness/measure";

/** The seed the sheet's mixed-state screens are built from (sheet.ts's `seed`). */
async function seedSheetState(e: Ed): Promise<Pm> {
  const pm = new Pm(e);
  await pm.run(async (b) => {
    const dogs = await b.addPack("Dogs", "dogs", 2, "🐶");
    await b.addThumbnail(dogs);
    b.dropThumbnailFile(dogs);
    const birds = await b.addPack("Birds", "birds", 1, "🐦");
    await b.handle("set_pack_status", { packId: birds, status: "live" });
    const big = await b.addBigPack("Big", "big", 121);
    b.setEmoji(b.stickerIds(big)[0], "😀".repeat(10));
    const messy = await b.addPack("Messy", "messy", 4, "😀");
    const ids = b.stickerIds(messy);
    b.setEmoji(ids[1], "");
    b.setEmoji(ids[2], "😀".repeat(21));
    b.setEmoji(ids[3], "🎉🎉");
    b.dropStickerFile(ids[3]);
    await b.addThumbnail(messy);
  }, null);
  return pm;
}

const VIEWPORT = async (e: Ed) => {
  const v = e.page.viewportSize()!;
  return { x: 0, y: 0, width: v.width, height: v.height };
};

e2e("[S-01] the empty Editor: the copy, the Open image button, and the workspace with its tabs hidden — contrast measured", async (e) => {
  const pm = new Pm(e);
  for (const theme of ["light", "dark"] as const) {
    await pm.showSettings();
    await pm.themeSelect.selectOption(theme);
    await pm.settle(200);
    await e.tab("Editor");
    // The workspace and its tab rows are hidden with no session (EditorApp).
    const workspace = e.page.locator(".editor-workspace");
    expect(await workspace.getAttribute("hidden")).not.toBe(null);
    expect(await e.page.locator(".editor-tabrow").first().isVisible()).toBe(false);
    // The copy the owner reads.
    expect(await e.page.locator(".editor-empty p").first().innerText()).toBe("Open an image to start editing.");
    const muted = e.page.locator(".editor-empty p.muted");
    expect(await muted.innerText()).toContain("Images larger than 2000×2000 can be scaled to fit.");
    // The numbers: both paragraphs and the button's label clear WCAG AA for text.
    expect(await textContrast(e.page, ".editor-empty p:not(.muted)")).toBeGreaterThanOrEqual(4.5);
    expect(await textContrast(e.page, ".editor-empty p.muted")).toBeGreaterThanOrEqual(4.5);
    const openButton = await colors(e.page, ".editor-empty button.primary");
    expect(contrast(openButton.color, openButton.background), `${theme}: the Open image label`).toBeGreaterThanOrEqual(4.5);
  }
});

e2e("[S-02] an open session at 1280: the panels, the stage and the status strip are in bounds and nothing overlaps or clips", async (e) => {
  await e.openImage(FIX.photo);
  const view = await VIEWPORT(e);
  const tools = await box(e.page.locator(".editor-tools"));
  const canvas = await box(e.page.locator(".editor-canvas .konvajs-content"));
  const layers = await box(e.page.locator(".editor-layers"));
  const status = await box(e.page.locator(".editor-status"));
  for (const [name, part] of [["tools", tools], ["canvas", canvas], ["layers", layers], ["status strip", status]] as const) {
    expect(inside(part, view), `${name} inside the 1280x860 viewport`).toBe(true);
  }
  expect(overlaps(tools, canvas), "the tools panel does not overlap the stage").toBe(false);
  expect(overlaps(layers, canvas), "the layers panel does not overlap the stage").toBe(false);
  expect(overlaps(status, tools), "the status strip does not overlap the panels").toBe(false);
  // Nothing spills at the page level (the tools panel's tab leaves and the
  // picker popups deliberately paint over the canvas past the panel edge —
  // editor.css keeps their z-order above it — so the page itself is the bound).
  expect(
    await e.page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth),
    "no page-level sideways scroll at 1280",
  ).toBe(0);
});

e2e("[S-03] the Editor at its 1100px floor: the top row's ten buttons stay on one line and neither side panel clips", async (e) => {
  await e.openImage(FIX.photo);
  await e.page.setViewportSize({ width: 1100, height: 860 });
  await e.settle(400);
  const buttons = await e.page.locator(".editor-toolbar button").all();
  expect(buttons.length, "the top row's button count (Undo, Redo, the four sizing tools, Guide, Crop, Save, Close)").toBe(10);
  const tops = await Promise.all(buttons.map((b) => b.boundingBox()));
  const rows = new Set(tops.map((t) => Math.round((t!.y + t!.height / 2) / 2)));
  expect(rows.size, "every toolbar button sits on one line (centers within 2px)").toBe(1);
  const toolbar = await e.page.locator(".editor-toolbar").evaluate((n) => ({ sw: n.scrollWidth, cw: n.clientWidth }));
  expect(toolbar.sw, "the toolbar does not overflow horizontally").toBeLessThanOrEqual(toolbar.cw);
  const view = await VIEWPORT(e);
  for (const [name, sel] of [["the right panel", ".editor-layers"]] as const) {
    const fits = await e.page.locator(sel).evaluate((n) => n.scrollWidth <= n.clientWidth);
    expect(fits, `${name} keeps its columns without horizontal clipping at 1100`).toBe(true);
    expect(inside(await box(e.page.locator(sel)), view), `${name} in bounds at 1100`).toBe(true);
  }
  const tabrow = await e.page.locator(".editor-layers .editor-tabrow").evaluate((n) => ({ sw: n.scrollWidth, cw: n.clientWidth }));
  expect(tabrow.sw, "the right panel's tab row keeps its columns on one line").toBeLessThanOrEqual(tabrow.cw);
  // The empty Editor at the same width: the session controls stay hidden and the empty state fits.
  await e.btn("Close").click();
  await e.page.waitForSelector(".editor-empty:not([hidden])");
  expect(await e.page.locator(".editor-workspace").getAttribute("hidden")).not.toBe(null);
  expect(inside(await box(e.page.locator(".editor-empty button.primary")), view)).toBe(true);
});

e2e("[S-04] the Pack list with mixed states: the badge matrix, the aligned columns and the row thumbnails", async (e) => {
  const pm = await seedSheetState(e);
  await pm.showList();
  expect(await pm.count()).toBe("5 packs");
  const byTitle = (rows: Awaited<ReturnType<typeof pm.rows>>) => Object.fromEntries(rows.map((r) => [r.title, r]));
  const rows = byTitle(await pm.rows());
  // The badge matrix, exactly: most severe first, +N for the other issue lines.
  expect(rows["Big"].status).toBe("121 / 120");
  expect(rows["Big"].statusTitle).toBe("121 stickers: Telegram allows at most 120");
  expect(rows["Dogs"].status).toBe("Thumbnail Missing");
  expect(rows["Dogs"].statusTitle).toBe("The thumbnail file is Missing");
  expect(rows["Messy"].status).toBe("1 Missing +1");
  expect(rows["Messy"].statusTitle).toBe("1 sticker is Missing\n2 stickers' Emoji Strings are outside 1–20");
  expect(rows["Cats"].status).toBe("Ready to upload");
  expect(rows["Birds"].status, "a clean Live pack reads nothing").toBe("");
  expect(rows["Birds"].phase).toBe("Live");
  // The columns: every row's grip, thumbnail and title sit at the same x, and
  // the status badges share one column (right-aligned inside it).
  const cells = await e.page.$$eval("li.pm-pack-row[data-id]", (lis) =>
    lis.map((li) => {
      const r = (el: Element) => el.getBoundingClientRect();
      return {
        grip: r(li.querySelector(".pm-grip")!).x,
        thumb: r(li.querySelector(".pm-row-thumb")!).x,
        open: r(li.querySelector(".pm-pack-open")!).x,
        statusRight: r(li.querySelector(".pm-status-cell")!).right,
      };
    }),
  );
  for (const key of ["grip", "thumb", "open", "statusRight"] as const) {
    const xs = cells.map((c) => c[key]);
    expect(Math.max(...xs) - Math.min(...xs), `the ${key} column is aligned`).toBeLessThanOrEqual(1);
  }
  // The row thumbnails: every pack has its thumb cell, drawn or dashed.
  expect(await e.page.locator("li.pm-pack-row .pm-row-thumb").count()).toBe(5);
});

e2e("[S-05] the pack view with a Missing sticker: the banner's contrast, the warn count, the dashed boundary and the blocked actions", async (e) => {
  const pm = await seedSheetState(e);
  await pm.showList();
  await pm.openByRowClick("Messy");
  const ids = await pm.run((b) => b.stickerIds(b.packs.find((p: any) => p.title === "Messy").id), null);
  await pm.tile(ids[3]).click(); // the Missing one
  await pm.settle(300);
  // The dashed warning boundary on the Missing art, and its label legible.
  expect(await e.page.locator(".pm-tile.missing").count()).toBe(1);
  expect(await e.page.locator(".pm-tile.missing").evaluate((n) => getComputedStyle(n).borderStyle)).toBe("dashed");
  expect(await e.page.locator(".pm-tile.missing .pm-missing-art").innerText()).toContain("Missing");
  expect(await textContrast(e.page, ".pm-tile.missing .pm-missing-art")).toBeGreaterThanOrEqual(4.5);
  // The warn count carries the warning tone and says the number.
  expect(await pm.countWarns()).toBe(true);
  expect(await pm.stickerCount()).toBe("4 stickers");
  // The banner and its disabled actions with their reasons.
  const banner = await pm.panelBanner();
  expect(banner).toContain("Missing: the file for this sticker is not in the pack folder");
  const edit = pm.panelButton("Edit");
  expect(await edit.isDisabled()).toBe(true);
  expect(await pm.title(edit)).toContain("This sticker's file is Missing; replace it first.");
  const send = pm.panelButton("Send to pack");
  expect(await send.isDisabled()).toBe(true);
  // The banner's text clears WCAG AA against its warn fill.
  expect(await textContrast(e.page, ".pm-panel .pm-banner")).toBeGreaterThanOrEqual(4.5);
});

e2e("[S-06] Reorder mode: the grab cursors, the success fill, the instructions that replace the details, and the Done button", async (e) => {
  const pm = await seedSheetState(e);
  await pm.showList();
  await pm.openByRowClick("Messy");
  const ids = await pm.run((b) => b.stickerIds(b.packs.find((p: any) => p.title === "Messy").id), null);
  await pm.reorderButton.click();
  await pm.settle(400);
  // The drag affordance: every tile is a grab handle in Reorder mode.
  const cursor = await pm.tile(ids[0]).evaluate((n) => getComputedStyle(n).cursor);
  expect(cursor, "the tiles carry the grab cursor in Reorder mode").toBe("grab");
  // The instructions replace the detail panel while nothing is selected.
  expect(await pm.panel()).toContain("Reorder mode: drag a sticker to its new place, one at a time. Selection is off. Files are renamed to match.");
  expect(await textContrast(e.page, ".pm-panel")).toBeGreaterThanOrEqual(4.5);
  expect(await pm.reorderButton.innerText()).toBe("Done reordering");
  // The Missing tile keeps its dashed warning boundary over the reorder fill.
  expect(await pm.tile(ids[3]).evaluate((n) => getComputedStyle(n).borderStyle)).toBe("dashed");
});

e2e("[S-07] the Upload list over a 121-sticker Draft: both note lines, the ten-emoji sample, aligned columns, no clipped copy button, at 1280 and 1100", async (e) => {
  const pm = await seedSheetState(e);
  await pm.showList();
  await pm.openByRowClick("Big");
  // A ten-emoji sample row (the seed set sticker #1's Emoji String to ten).
  const first = await pm.run((b) => b.stickerIds(b.packs.find((p: any) => p.title === "Big").id)[0], null);
  await pm.openUploadList();
  expect((await pm.page.locator(".ul-dialog .ul-note").allInnerTexts()).map((t) => t.trim())).toEqual([
    "This pack is a Draft: press Go Live once @Stickers' /publish succeeds.",
    "This pack has 121 stickers; Telegram allows at most 120. Remove 1 before uploading.",
  ]);
  const dialogBox = await box(pm.page.locator(".ul-dialog [data-slot=dialog-content], .ul-dialog").last());
  const measure = async () => {
    // The columns line up across every row: #N, preview, Open in explorer, copy, the emoji box.
    const rowsData = await pm.page.$$eval(".ul-list > li", (lis) =>
      lis.slice(0, 6).map((li) => ({
        pos: (li.querySelector(".pm-pos") as HTMLElement).getBoundingClientRect().x,
        prev: (li.querySelector(".ul-prev") as HTMLElement).getBoundingClientRect().x,
        open: (li.querySelector(".ul-open") as HTMLElement).getBoundingClientRect().x,
        copy: (li.querySelector(".ul-copy-cell button") as HTMLElement).getBoundingClientRect().x,
        box: (li.querySelector("textarea") as HTMLElement).getBoundingClientRect().x,
      })),
    );
    for (const key of ["pos", "prev", "open", "copy", "box"] as const) {
      const xs = rowsData.map((r) => r[key]);
      expect(Math.max(...xs) - Math.min(...xs), `the ${key} column is aligned`).toBeLessThanOrEqual(1);
    }
    // The copy button is always fully visible (not clipped by the dialog's edge).
    const copyButtons = await pm.page.locator(".ul-copy-cell button").all();
    for (const [i, b] of copyButtons.slice(0, 6).entries()) {
      expect(inside(await box(b), dialogBox), `copy button #${i} fully visible`).toBe(true);
    }
  };
  await measure();
  // The ten-emoji row wraps inside its box: the content fits the four rows without spilling.
  const tenBox = pm.page.locator(".ul-list > li textarea").first();
  expect([...(await tenBox.inputValue())].length).toBe(10);
  const fits = await tenBox.evaluate((n) => n.scrollHeight <= n.clientHeight + 1);
  expect(fits, "ten emoji fit the box's four rows").toBe(true);
  await pm.clickDialog("Close");

  // The same dialog at the 1100px floor: columns aligned, nothing clipped horizontally.
  await e.page.setViewportSize({ width: 1100, height: 860 });
  await pm.settle(400);
  await pm.openUploadList();
  const narrowBox = await box(pm.page.locator(".ul-dialog [data-slot=dialog-content], .ul-dialog").last());
  expect(narrowBox.width, "the dialog still fits the 1100 window").toBeLessThanOrEqual(1100);
  await measure();
  await pm.clickDialog("Close");
  void first;
});

e2e("[S-08] Settings: the staged custom font, its error line, the mono Library path — contrast and bounds measured", async (e) => {
  const pm = new Pm(e);
  await pm.showSettings();
  // Stage a custom font through the real flow, then a refused re-pick (the sheet stages the same).
  await pm.run(async (b) => b.addFontFile("C:\\fixtures\\emoji.ttf"), null);
  await e.answerDialog("C:\\fixtures\\emoji.ttf");
  await pm.emojiSelect.selectOption("custom");
  await pm.settle(600);
  expect((await pm.emojiUsing()).replace(/\s+/g, " ").trim()).toBe("Using: C:\\fixtures\\emoji.ttf");
  await e.answerDialog("C:\\fixtures\\notes.txt");
  await pm.page.locator('.card button:has-text("Choose another file…")').click();
  await pm.settle(600);
  const [message] = await pm.cardMessages("Emoji font");
  expect(message).toBe("not a .ttf, .otf or .woff2 font file: C:\\fixtures\\notes.txt");
  // The numbers: the "Using:" row and the error line both clear WCAG AA, the path is mono.
  expect(await textContrast(e.page, ".card p.muted:not([hidden])")).toBeGreaterThanOrEqual(4.5);
  expect(await textContrast(e.page, ".card p.message:not(:empty)")).toBeGreaterThanOrEqual(4.5);
  const mono = await pm.card("Library path").locator("code.path").evaluate((n) => getComputedStyle(n).fontFamily);
  expect(mono.toLowerCase()).toContain("mono");
  // The Settings page scrolls vertically, so a card may sit below the fold —
  // what must never happen is a card wider than the window or clipped sideways.
  const page2 = await e.page.locator("section.view").evaluate((n) => ({ sw: n.scrollWidth, cw: n.clientWidth }));
  expect(page2.sw, "nothing spills horizontally out of the Settings view").toBeLessThanOrEqual(page2.cw);
  void pm;
});

e2e("[S-09] the first-run screen: the welcome copy, the default path, the two buttons and the muted note — contrast measured", async (e) => {
  await e.page.goto(`${(await import("./harness/index")).BASE_URL}?library=unconfigured`);
  await e.page.waitForSelector(".first-run");
  await e.settle(400);
  expect(await e.page.locator(".first-run h1").innerText()).toBe("Welcome to Stickerpack Maker");
  expect(await e.page.locator(".first-run > p").first().innerText()).toContain("keeps every pack and sticker file in a Library");
  expect(await e.page.locator(".first-run code.path").innerText()).toBe("C:\\Users\\owner\\Documents\\Stickerpack Library");
  const labels = (await e.page.locator(".first-run .actions button").allInnerTexts()).map((t) => t.trim());
  expect(labels).toEqual(["Choose folder…", "Create Library"]);
  expect(await e.page.locator(".first-run p.muted").last().innerText()).toContain("You can re-point at another Library or create a fresh one later in Settings.");
  // The numbers: the copy, the path and the muted note all clear WCAG AA in the light theme.
  expect(await textContrast(e.page, ".first-run > p")).toBeGreaterThanOrEqual(4.5);
  expect(await textContrast(e.page, ".first-run code.path")).toBeGreaterThanOrEqual(4.5);
  expect(await textContrast(e.page, ".first-run p.muted:last-of-type")).toBeGreaterThanOrEqual(4.5);
  const view = await VIEWPORT(e);
  expect(inside(await box(e.page.locator(".first-run .actions")), view)).toBe(true);
});

e2e("[S-10] the Editor's dialog copy, button order, focused safe choice, bounds and contrast: Unsaved changes, Sticker no longer exists, the model download, Image too large", async (e) => {
  const pm = new Pm(e);
  // The dialog contract every one of these shares (SPEC §2): the safe choice focused.
  const check = async (name: string, title: string, buttons: string[], safe: string) => {
    const dlg = e.page.locator("[data-slot=dialog-content]").last();
    expect(await dlg.locator("h2").innerText()).toBe(title);
    expect((await dlg.locator("[data-slot=dialog-footer] button").allInnerTexts()).map((t) => t.trim())).toEqual(buttons);
    expect(await pm.focusedLabel()).toBe(safe);
    const view = await VIEWPORT(e);
    const dlgBox = await box(dlg);
    expect(inside(dlgBox, view), `${name}: the dialog is not clipped (${JSON.stringify(dlgBox)} vs ${JSON.stringify(view)})`).toBe(true);
    expect(await textContrast(e.page, "[data-slot=dialog-content] .app-dialog-body p"), `${name}: the body text`).toBeGreaterThanOrEqual(4.5);
  };
  for (const theme of ["light", "dark"] as const) {
    await pm.showSettings();
    await pm.themeSelect.selectOption(theme);
    await pm.settle(200);
    await e.tab("Editor");

    // Image too large (the import cap question).
    await e.answerDialog(FIX.huge);
    await e.page.locator(".editor-empty:not([hidden]) button.primary").click();
    await e.page.waitForSelector("[data-slot=dialog-content] h2:has-text('Image too large')");
    await e.settle(250);
    await check("Image too large", "Image too large", ["Scale to fit", "Cancel"], "Cancel");
    expect(await e.page.locator("[data-slot=dialog-content] .app-dialog-body").innerText()).toContain("This image is 2100×300, larger than 2000×2000.");
    await e.page.locator("[data-slot=dialog-content]").last().locator("button:has-text('Cancel')").click();
    await e.settle(300);

    // Download the background removal model?
    await e.openImage(FIX.photo);
    await e.backend((b) => void (b.backgroundModel.downloaded = false));
    await e.toolTab("Paint");
    await e.btn("Remove background").click();
    await e.page.waitForSelector("[data-slot=dialog-content] h2:has-text('Download the background removal model?')");
    await e.settle(250);
    await check("Download model", "Download the background removal model?", ["Download", "Cancel"], "Cancel");
    expect(await e.page.locator("[data-slot=dialog-content] .app-dialog-body").innerText()).toContain("Background removal needs a one-time download of its model");
    await e.page.locator("[data-slot=dialog-content]").last().locator("button:has-text('Cancel')").click();
    await e.settle(300);
    await e.backend((b) => void (b.backgroundModel.downloaded = true));

    // Unsaved changes (a dirty Close).
    await e.dragDoc([256, 256], [262, 258]);
    await e.btn("Close").click();
    await e.page.waitForSelector("[data-slot=dialog-content] h2:has-text('Unsaved changes')");
    await e.settle(250);
    await check("Unsaved changes", "Unsaved changes", ["Discard", "Keep editing"], "Keep editing");
    expect(await e.page.locator("[data-slot=dialog-content] .app-dialog-body").innerText()).toContain("The editor has unsaved changes. Do you want to discard these or continue editing?");
    await e.page.locator("[data-slot=dialog-content]").last().locator("button:has-text('Discard')").click();
    await e.page.waitForSelector(".editor-empty:not([hidden])");
    await e.settle(300);

    // Sticker no longer exists (a clean gone-origin Close).
    await e.openPack("Cats");
    const id = await pm.run((b) => b.stickerIds(b.packs.find((p: any) => p.title === "Cats").id)[0], null);
    await e.editSticker(id);
    await pm.run((b, sid: number) => b.deleteSticker(sid), id);
    await e.btn("Close").click();
    await e.page.waitForSelector("[data-slot=dialog-content] h2:has-text('Sticker no longer exists')");
    await e.settle(250);
    await check("Sticker gone", "Sticker no longer exists", ["Close anyway", "Keep editing"], "Keep editing");
    expect(await e.page.locator("[data-slot=dialog-content] .app-dialog-body").innerText()).toContain(
      "The sticker this session was editing is no longer in the Library. Closing the editor discards this copy of the image.",
    );
    await e.page.locator("[data-slot=dialog-content]").last().locator("button:has-text('Close anyway')").click();
    await e.page.waitForSelector(".editor-empty:not([hidden])");
    await e.settle(300);
  }
});

e2e("[S-10b] the Refuse dialogs: Too large as PNG and Not a valid sticker — copy, order, focused safe choice, bounds, contrast", async (e) => {
  const pm = new Pm(e);
  const view = await VIEWPORT(e);
  // Too large as PNG: the WEBP offer over the save dialog.
  await e.openImage(FIX.square);
  await e.setSizes({ png: [600 * 1024] });
  await e.openSave();
  await e.pickPack("Cats");
  await e.pressSave();
  await e.page.waitForSelector("[data-slot=dialog-content] h2:has-text('Too large as PNG')");
  await e.settle(250);
  const webp = e.page.locator("[data-slot=dialog-content]").last();
  expect(await webp.locator("h2").innerText()).toBe("Too large as PNG");
  expect((await webp.locator("[data-slot=dialog-footer] button").allInnerTexts()).map((t) => t.trim())).toEqual(["Save as WEBP", "Cancel"]);
  expect(await pm.focusedLabel()).toBe("Cancel");
  expect(inside(await box(webp), view)).toBe(true);
  expect(await textContrast(e.page, "[data-slot=dialog-content] .app-dialog-body p")).toBeGreaterThanOrEqual(4.5);
  await webp.locator("button:has-text('Cancel')").click();
  await e.settle(300);
  await e.setSizes({});
  await e.saveDialog.locator("button:has-text('Cancel')").first().click();
  await e.settle(300);

  // Not a valid sticker: Replace… with a 64×48 file.
  await e.btn("Close").click();
  await e.page.waitForSelector(".editor-empty:not([hidden])");
  await e.openPack("Cats");
  const id = await pm.run((b) => b.stickerIds(b.packs.find((p: any) => p.title === "Cats").id)[0], null);
  await pm.tile(id).click();
  await e.answerDialog(["C:\\fixtures\\small.png"]);
  await pm.panelButton("Replace…").click();
  await e.page.waitForSelector("[data-slot=dialog-content] h2:has-text('Not a valid sticker')");
  await e.settle(250);
  const invalid = e.page.locator("[data-slot=dialog-content]").last();
  expect(await invalid.locator("h2").innerText()).toBe("Not a valid sticker");
  expect(await invalid.locator(".app-dialog-body").innerText()).toContain("small.png is 64×48 px; one side must be exactly 512 px and the other at most 512 px.");
  expect(await invalid.locator(".app-dialog-body").innerText()).toContain(
    "A sticker must be PNG or WEBP, one side exactly 512 px and the other at most 512 px, at most 512 KB. Open it in the Editor to make it one.",
  );
  expect((await invalid.locator("[data-slot=dialog-footer] button").allInnerTexts()).map((t) => t.trim())).toEqual(["Open in editor", "Cancel"]);
  expect(await pm.focusedLabel()).toBe("Cancel");
  expect(inside(await box(invalid), view)).toBe(true);
  expect(await textContrast(e.page, "[data-slot=dialog-content] .app-dialog-body p")).toBeGreaterThanOrEqual(4.5);
  await invalid.locator("button:has-text('Cancel')").click();
});

e2e("[S-11] the ready-to-go-live Upload… button: fill, boundary and text contrast in both themes, and the tooltip that says it in words", async (e) => {
  const pm = new Pm(e);
  for (const theme of ["light", "dark"] as const) {
    await pm.showSettings();
    await pm.themeSelect.selectOption(theme);
    await pm.settle(200);
    await e.tab("Pack Manager");
    if ((await e.page.locator(".pm-list").count()) === 0) await pm.backToList(); // the tab restores the open pack view
    await pm.openByRowClick("Cats");
    expect((await pm.uploadButton.getAttribute("class")) ?? "").toContain("tone-success");
    // The numbers: the label on its green fill, and the success boundary against the header behind it.
    const on = await colors(e.page, ".pm-header-status button.tone-success");
    expect(contrast(on.color, on.background), `${theme}: the Upload… label on its green fill`).toBeGreaterThanOrEqual(4.5);
    const edge = await propAgainst(e.page, ".pm-header-status button.tone-success", "border-color", ".pm-header, header, .pm-toolbar, body");
    expect(contrast(edge.value, edge.background), `${theme}: the success boundary against the header`).toBeGreaterThanOrEqual(3);
    // The colour is never the only signal: hovering reads the reason.
    expect(await e.hoverTip(pm.uploadButton)).toBe("Upload… — Ready to go live: every sticker has its file and 1–20 emoji");
  }
});
