// CHECKLIST "Upload list" (UL-01..UL-11), against the fake Library. Every test
// name starts with its id (tests/e2e/CHECKLIST.md). SPEC §5 "Upload list" and
// the owner decisions of 2026-11-25 are the reference; the fake models the Rust
// contracts, so what these tests exercise is the view's own behaviour.
//
// The page's seed already holds one pack ("Cats", 3 stickers, every Emoji
// String "😀", no thumbnail), which is a clean Draft: ready to go live.
import { expect } from "bun:test";
import { e2e } from "./harness/test";
import type { Ed } from "./harness/editor";
import { callsOf, Pm } from "./harness/pack-manager";

const DRAFT_NOTE = "This pack is a Draft: press Go Live once @Stickers' /publish succeeds.";
const SIZE_WARNING = "This pack has 121 stickers; Telegram allows at most 120. Remove 1 before uploading.";
const EXPLORER_TITLE = "Open in explorer — Show this file in File Explorer, selected";
const MISSING_REASON = "This sticker's file is Missing; replace it first.";
const THUMBNAIL_MISSING = "The thumbnail file is Missing; replace it first.";
const UPLOAD_TITLE = "Upload… — Every sticker in order with its emoji, for uploading through @Stickers";
const READY_TITLE = "Upload… — Ready to go live: every sticker has its file and 1–20 emoji";
const THUMBNAIL_NOTE = "Thumbnail — no emoji";

/** The pack view of "Cats" (the page's seed pack). */
async function openCats(e: Ed): Promise<Pm> {
  const pm = new Pm(e);
  await pm.showList();
  await pm.openByRowClick("Cats");
  return pm;
}

/** "Cats" with a different Emoji String per sticker (🍎, 🍌, 🍒), so a wrong-row bug shows; opened. Returns the ids. */
async function openFruit(e: Ed): Promise<{ pm: Pm; ids: number[] }> {
  const pm = new Pm(e);
  const ids = await pm.run((b) => {
    const list = b.stickerIds(b.packs[0].id);
    ["🍎", "🍌", "🍒"].forEach((emoji, i) => b.setEmoji(list[i], emoji));
    return list;
  }, null);
  await pm.showList();
  await pm.openByRowClick("Cats");
  return { pm, ids };
}

/** The stored Emoji Strings of these stickers. */
const stored = (pm: Pm, ids: number[]) =>
  pm.run((b, list: number[]) => list.map((id) => b.stickers.find((s: any) => s.id === id).emojiString), ids);

/** The Upload list's row by index (0-based). */
const rowAt = (pm: Pm, index: number) => pm.page.locator(".ul-list > li").nth(index);

/** The dialog's note lines, in DOM order (the Draft note, then the size warning). */
async function notes(pm: Pm): Promise<string[]> {
  return (await pm.page.locator(".ul-dialog .ul-note").allInnerTexts()).map((t) => t.trim());
}

const isGreen = async (pm: Pm) => ((await pm.uploadButton.getAttribute("class")) ?? "").includes("tone-success");

e2e("[UL-01] Upload… opens the list, keeps every sticker in order, and Close or Esc closes it", async (e) => {
  const { pm } = await openFruit(e);
  // Enabled and ready (a clean Draft): the tooltip says why, and the button is not yet pressed.
  expect(await pm.uploadButton.isEnabled()).toBe(true);
  expect(await pm.title(pm.uploadButton)).toBe(READY_TITLE);
  await pm.openUploadList();
  expect(await pm.dialogTitle()).toBe("Upload list");
  // One row per sticker, in pack order.
  expect((await pm.uploadRows()).map((r) => [r.position, r.emoji])).toEqual([
    ["#1", "🍎"],
    ["#2", "🍌"],
    ["#3", "🍒"],
  ]);
  // The list is the dialog's scrolling body, one item per entry.
  expect(await pm.page.locator(".ul-dialog ol.ul-list").getAttribute("aria-label")).toBe("Stickers in pack order");

  await pm.clickDialog("Close");
  expect(await pm.page.locator(".ul-dialog").count()).toBe(0);
  // Closing hands the focus back to the control that opened it.
  expect(await pm.focusedLabel()).toBe("Upload…");

  // Esc closes it too, and nothing was changed.
  await pm.openUploadList();
  await pm.esc();
  expect(await pm.page.locator(".ul-dialog").count()).toBe(0);
  expect(await pm.focusedLabel()).toBe("Upload…");
  expect(await callsOf(pm, "set_emoji_string")).toHaveLength(0);
});

e2e("[UL-02] the lines above the list: the Draft note, the over-120 warning, and both at once", async (e) => {
  const pm = await openCats(e);
  // A Draft pack carries the Draft reminder.
  await pm.openUploadList();
  expect(await notes(pm)).toEqual([DRAFT_NOTE]);
  await pm.clickDialog("Close");

  // Both lines: a Draft pack over the sticker limit shows the note and the warning.
  await pm.backToList();
  await pm.run((b) => b.addBigPack("Big", "big", 121), null);
  await pm.showList();
  await pm.openByRowClick("Big");
  await pm.openUploadList();
  expect(await notes(pm)).toEqual([DRAFT_NOTE, SIZE_WARNING]);
  // Informational: the list itself still lists all 121 stickers, and the pack is not ready either.
  expect(await pm.page.locator(".ul-list > li").count()).toBe(121);
  expect(await isGreen(pm)).toBe(false);
  await pm.clickDialog("Close");

  // A Live pack has no Draft note.
  await pm.backToList();
  await pm.run((b, title: string) => void (b.packs.find((p: any) => p.title === title).status = "live"), "Cats");
  await pm.showList();
  await pm.openByRowClick("Cats");
  await pm.openUploadList();
  expect(await notes(pm)).toEqual([]);
});

e2e("[UL-03] a sticker's row: #N, preview, Open in explorer, copy and the Emoji String box", async (e) => {
  const { pm, ids } = await openFruit(e);
  await pm.openUploadList();
  const rows = await pm.uploadRows();
  expect(rows.map((r) => r.emoji)).toEqual(["🍎", "🍌", "🍒"]);
  expect(rows.map((r) => r.openLabel)).toEqual(["Open #1 in explorer", "Open #2 in explorer", "Open #3 in explorer"]);
  expect(rows.every((r) => !r.openDisabled && !r.missing)).toBe(true);

  const first = rowAt(pm, 0);
  // The Open in explorer button is icon-only, named for its position, with the contract tooltip.
  const open = first.locator(".ul-open");
  expect(await open.innerText()).toBe("");
  expect(await pm.title(open)).toBe(EXPLORER_TITLE);
  // The preview is the sticker's own image.
  expect(await first.locator(".ul-prev img").getAttribute("alt")).toBe("Sticker 1");
  // The copy button is the panel's, named for its row.
  const copy = first.locator(".ul-copy-cell button");
  expect(await copy.getAttribute("aria-label")).toBe("Copy the Emoji String of #1 to the clipboard");
  expect(await pm.title(copy)).toBe("Copy to clipboard");
  // The emoji box is the row's last column, and it holds the stored string.
  const box = first.locator("textarea");
  expect(await box.getAttribute("aria-label")).toBe("Emoji String for #1");
  expect(await box.inputValue()).toBe("🍎");

  // Open in explorer reveals that row's sticker: the command carries its id (the second row's here).
  await rowAt(pm, 1).locator(".ul-open").click();
  await pm.settle(300);
  const revealed = await pm.run((b) => b.calls.filter((c: any) => c.cmd === "reveal_sticker").map((c: any) => c.info.stickerId), null);
  expect(revealed).toEqual([ids[1]]);
});

e2e("[UL-04] a Missing sticker's row: the Missing art, a disabled Open in explorer, copy and the emoji box still working", async (e) => {
  const { pm, ids } = await openFruit(e);
  await pm.run((b, id: number) => b.dropStickerFile(id), ids[1]);
  await pm.refreshButton.click(); // an open check re-reads the row
  await pm.settle(400);
  await pm.openUploadList();

  const rows = await pm.uploadRows();
  expect(rows[1].missing).toBe(true);
  expect(rows[1].openDisabled).toBe(true);
  const missingRow = rowAt(pm, 1);
  expect((await missingRow.locator(".pm-missing-art").innerText()).trim()).toBe("Missing");
  // The blocker reason replaces the description as the tooltip (§2).
  expect(await pm.title(missingRow.locator(".ul-open"))).toBe(MISSING_REASON);
  expect(await missingRow.locator(".ul-prev img").count()).toBe(0);
  // The row carries no warning flag of its own (the list has none; SPEC §5).
  expect(await missingRow.locator(".pm-flag").count()).toBe(0);

  // The copy button still copies that row's emoji.
  await missingRow.locator(".ul-copy-cell button").click();
  await pm.settle(300);
  expect(await pm.page.evaluate(() => navigator.clipboard.readText())).toBe("🍌");
  // And the emoji box still saves through the command, to that row's sticker only.
  await missingRow.locator("textarea").fill("🎉");
  await missingRow.locator("textarea").press("Enter");
  await pm.settle(400);
  expect(await callsOf(pm, "set_emoji_string")).toHaveLength(1);
  expect(await missingRow.locator("textarea").inputValue()).toBe("🎉");
  expect(await stored(pm, ids)).toEqual(["🍎", "🎉", "🍒"]);
});

e2e("[UL-05] the thumbnail entry: last, unnumbered, no copy button; Missing shows its reason; absent means no entry", async (e) => {
  const pm = await openCats(e);
  // No thumbnail: no entry at all.
  await pm.openUploadList();
  expect(await pm.uploadRows()).toHaveLength(3);
  expect(await pm.page.locator(".ul-thumb-note").count()).toBe(0);
  await pm.clickDialog("Close");

  // A present thumbnail is the last entry: no #N, no copy button, the note instead of a box.
  await pm.run(async (b) => b.addThumbnail(b.packs[0].id), null);
  await pm.refreshButton.click();
  await pm.settle(400);
  await pm.openUploadList();
  const withThumb = await pm.uploadRows();
  expect(withThumb).toHaveLength(4);
  const thumb = rowAt(pm, 3);
  expect(withThumb[3].position).toBe("");
  expect(withThumb[3].note).toBe(THUMBNAIL_NOTE);
  expect(withThumb[3].emoji).toBe(null);
  expect(withThumb[3].openLabel).toBe("Open thumbnail in explorer");
  expect(withThumb[3].openDisabled).toBe(false);
  expect(await thumb.locator(".pm-pos").count()).toBe(0);
  expect(await thumb.locator(".ul-copy-cell button").count()).toBe(0);
  expect(await pm.title(thumb.locator(".ul-open"))).toBe(EXPLORER_TITLE);
  expect(await thumb.locator(".ul-prev img").getAttribute("alt")).toBe("Thumbnail");
  await pm.clickDialog("Close");

  // Its file vanishes: the entry stays, disabled, with the thumbnail's own reason.
  await pm.run((b) => b.dropThumbnailFile(b.packs[0].id), null);
  await pm.refreshButton.click();
  await pm.settle(400);
  await pm.openUploadList();
  expect((await pm.uploadRows())[3].missing).toBe(true);
  expect(await thumb.locator(".pm-missing-art").innerText()).toBe("Missing");
  expect(await pm.title(thumb.locator(".ul-open"))).toBe(THUMBNAIL_MISSING);
  expect(await thumb.locator(".ul-open").isDisabled()).toBe(true);
  expect(await thumb.locator(".ul-thumb-note").innerText()).toBe(THUMBNAIL_NOTE);
});

e2e("[UL-06] the focus starts on the first enabled Open in explorer (Close when none can open), and opening it ends Reorder", async (e) => {
  const pm = await openCats(e);
  // Reorder first: the Upload button is reachable at once and ends the mode.
  await pm.reorderButton.click();
  await pm.settle(250);
  expect(await pm.reorderButton.innerText()).toBe("Done reordering");
  await pm.openUploadList();
  expect(await pm.reorderButton.innerText()).toBe("Reorder");
  expect(await pm.reorderButton.getAttribute("aria-pressed")).toBe("false");
  // The first row's Open in explorer button holds the focus.
  expect(await pm.focusedLabel()).toBe("Open #1 in explorer");
  await pm.clickDialog("Close");
  // Selection works again once the mode is over.
  const ids = await pm.run((b) => b.stickerIds(b.packs[0].id), null);
  await pm.tile(ids[0]).click();
  await pm.settle(200);
  expect((await pm.tiles())[0].selected).toBe(true);

  // The first sticker Missing: its button is disabled, so the focus skips to the next row's.
  await pm.run((b, sid: number) => b.dropStickerFile(sid), ids[0]);
  await pm.refreshButton.click();
  await pm.settle(500);
  await pm.openUploadList();
  expect(await pm.focusedLabel()).toBe("Open #2 in explorer");
  await pm.clickDialog("Close");

  // Every sticker Missing: no Open in explorer button is enabled, so Close takes the focus.
  for (const id of ids.slice(1)) await pm.run((b, sid: number) => b.dropStickerFile(sid), id);
  await pm.refreshButton.click();
  await pm.settle(500);
  await pm.openUploadList();
  const rows = await pm.uploadRows();
  expect(rows.every((r) => r.missing && r.openDisabled)).toBe(true);
  expect(await pm.focusedLabel()).toBe("Close");
});

e2e("[UL-07] ready to go live: the green Upload… button and its reason, recomputed as the emoji are edited in the list", async (e) => {
  const pm = await openCats(e);
  expect(await isGreen(pm)).toBe(true);
  expect(await pm.title(pm.uploadButton)).toBe(READY_TITLE);

  await pm.openUploadList();
  const box = rowAt(pm, 0).locator("textarea");
  // More than 20 emoji is not ready (Telegram's 1–20), straight from a ready pack, and it still blocks nothing.
  await box.fill("😀".repeat(21));
  await box.press("Enter");
  await pm.settle(400);
  expect(await isGreen(pm)).toBe(false);
  expect(await pm.title(pm.uploadButton)).toBe(UPLOAD_TITLE);
  // The same command as the detail panel's box stored it.
  expect(await callsOf(pm, "set_emoji_string")).toHaveLength(1);

  // Typing an emoji back brings the tone and its reason back.
  await box.fill("🎉");
  await box.press("Enter");
  await pm.settle(400);
  expect(await isGreen(pm)).toBe(true);
  expect(await pm.title(pm.uploadButton)).toBe(READY_TITLE);

  // Clearing one Emoji String takes the ready state away, live under the dialog.
  await box.fill("");
  await box.press("Enter");
  await pm.settle(400);
  expect(await isGreen(pm)).toBe(false);
  expect(await pm.title(pm.uploadButton)).toBe(UPLOAD_TITLE);

  // And back again.
  await box.fill("🎉");
  await box.press("Enter");
  await pm.settle(400);
  expect(await isGreen(pm)).toBe(true);
  expect(await pm.title(pm.uploadButton)).toBe(READY_TITLE);
  // The list's row follows the stored string once the change lands.
  expect(await box.inputValue()).toBe("🎉");
});

/**
 * The ready Upload… button's colours, measured as painted: its fill composited over
 * the header's backdrop, its text and its border, each turned into sRGB by a canvas
 * (the computed styles may be oklch), with the contrast ratios between them.
 */
async function readyColours(pm: Pm): Promise<{ fill: number[]; textOnFill: number; edgeOnHeader: number; fillVsPlain: number }> {
  return pm.uploadButton.evaluate((button) => {
    const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
    const paint = (layers: string[]): number[] => {
      ctx.clearRect(0, 0, 1, 1);
      for (const c of layers) {
        ctx.fillStyle = c;
        ctx.fillRect(0, 0, 1, 1);
      }
      return Array.from(ctx.getImageData(0, 0, 1, 1).data.slice(0, 3));
    };
    const alphaOf = (c: string): number => {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = c;
      ctx.fillRect(0, 0, 1, 1);
      return ctx.getImageData(0, 0, 1, 1).data[3];
    };
    // Every ancestor's background, outermost first, down to the first opaque one.
    const backdropOf = (el: Element): string[] => {
      const layers: string[] = [];
      for (let p = el.parentElement; p; p = p.parentElement) {
        const bg = getComputedStyle(p).backgroundColor;
        layers.unshift(bg);
        if (alphaOf(bg) === 255) return layers;
      }
      return ["#fff", ...layers];
    };
    const lum = ([r, g, b]: number[]) => {
      const f = (v: number) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
    };
    const ratio = (a: number[], b: number[]) => {
      const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m);
      return (x + 0.05) / (y + 0.05);
    };
    const style = getComputedStyle(button);
    const header = backdropOf(button);
    const fill = paint([...header, style.backgroundColor]);
    const text = paint([...header, style.backgroundColor, style.color]);
    const edge = paint([...header, style.borderTopColor]);
    const plain = paint(header);
    return { fill, textOnFill: ratio(text, fill), edgeOnHeader: ratio(edge, plain), fillVsPlain: ratio(fill, plain) };
  });
}

e2e("[UL-12] the ready Upload… button in both themes: a green fill, its text and border measured against it and the header, and the hovered tooltip says it too", async (e) => {
  const pm = await openCats(e);
  for (const scheme of ["light", "dark"] as const) {
    await pm.page.emulateMedia({ colorScheme: scheme });
    await pm.settle(250);
    expect(await pm.theme()).toBe(scheme);
    expect(await isGreen(pm)).toBe(true);
    const c = await readyColours(pm);
    // A green fill: the green channel leads, so the tone reads as success.
    expect(c.fill[1]).toBeGreaterThan(c.fill[0]);
    expect(c.fill[1]).toBeGreaterThan(c.fill[2]);
    // Text against its own fill: 4.5:1; the border, a state cue, against the header: 3:1.
    expect(c.textOnFill).toBeGreaterThanOrEqual(4.5);
    expect(c.edgeOnHeader).toBeGreaterThanOrEqual(3);
    // Colour is never the only signal: the styled tooltip that hovering opens says it in words.
    expect(await e.hoverTip(pm.uploadButton)).toBe(READY_TITLE);
    await pm.page.mouse.move(0, 0);
    await pm.settle(300);
  }
});

e2e("[UL-08] ready is recomputed on Refresh, add, delete, Go Live and Revert; a Live pack is never green", async (e) => {
  const pm = await openCats(e);
  expect(await isGreen(pm)).toBe(true);
  // A check re-reads the files: a file that vanished since the pack opened takes the green away.
  const first = await pm.run((b) => {
    const id = b.stickerIds(b.packs[0].id)[0];
    b.dropStickerFile(id);
    return id;
  }, null);
  expect(await isGreen(pm)).toBe(true); // nothing re-read yet
  await pm.refreshButton.click();
  await pm.settle(400);
  expect(await isGreen(pm)).toBe(false);
  expect(await pm.title(pm.uploadButton)).toBe(UPLOAD_TITLE);
  // Deleting the Missing sticker makes the pack ready again.
  await pm.tile(first).click();
  await pm.settle(200);
  await pm.panelButton("Delete").click();
  await pm.page.waitForSelector("[data-slot=dialog-content]");
  await pm.settle(250);
  await pm.clickDialog("Delete sticker");
  await pm.settle(500);
  expect(await pm.stickerCount()).toBe("2 stickers");
  expect(await isGreen(pm)).toBe(true);
  expect(await pm.title(pm.uploadButton)).toBe(READY_TITLE);

  // An added sticker arrives without an Emoji String, so the pack is not ready.
  await e.answerDialog(["C:\\fixtures\\wide.png"]);
  await pm.addImagesButton.click();
  await pm.settle(600);
  expect(await pm.stickerCount()).toBe("3 stickers");
  expect(await isGreen(pm)).toBe(false);
  expect(await pm.title(pm.uploadButton)).toBe(UPLOAD_TITLE);

  // Give it one through the Upload list: ready again.
  await pm.openUploadList();
  const box = rowAt(pm, 2).locator("textarea");
  await box.fill("🎉");
  await box.press("Enter");
  await pm.settle(400);
  await pm.clickDialog("Close");
  expect(await isGreen(pm)).toBe(true);

  // Live is never green, whatever else holds; a Revert to Draft brings it back.
  await pm.statusButton.click();
  await pm.page.waitForSelector("[data-slot=dialog-content]");
  await pm.settle(250);
  await pm.clickDialog("Go Live");
  await pm.settle(400);
  expect(await pm.phaseBadge()).toBe("Live");
  expect(await isGreen(pm)).toBe(false);
  expect(await pm.title(pm.uploadButton)).toBe(UPLOAD_TITLE);
  await pm.statusButton.click();
  await pm.page.waitForSelector("[data-slot=dialog-content]");
  await pm.settle(250);
  await pm.clickDialog("Make Draft");
  await pm.settle(400);
  expect(await isGreen(pm)).toBe(true);
});

e2e("[UL-09] not ready: no stickers disables the button with its reason, and a Missing file or thumbnail blocks the green", async (e) => {
  const pm = new Pm(e);
  // A pack with no stickers: Upload… is disabled, with its reason as the tooltip.
  await pm.run((b) => b.addPackRow("Empty", "empty"), null);
  await pm.showList();
  await pm.openByRowClick("Empty");
  expect(await pm.stickerCount()).toBe("0 stickers");
  expect(await pm.uploadButton.isDisabled()).toBe(true);
  expect(await pm.title(pm.uploadButton)).toBe("The pack has no stickers yet");
  expect(await isGreen(pm)).toBe(false);

  // A sticker whose file is Missing is not ready; nothing else about the pack is wrong.
  await pm.backToList();
  await pm.openByRowClick("Cats");
  expect(await isGreen(pm)).toBe(true);
  const ids = await pm.run((b) => b.stickerIds(b.packs[0].id), null);
  await pm.run((b, id: number) => b.dropStickerFile(id), ids[0]);
  await pm.refreshButton.click();
  await pm.settle(400);
  expect(await isGreen(pm)).toBe(false);
  // It is still a warning, not a block: the list opens.
  expect(await pm.uploadButton.isEnabled()).toBe(true);
  await pm.openUploadList();
  expect(await pm.page.locator(".ul-list > li").count()).toBe(3);
  await pm.clickDialog("Close");

  // Replace the file so the pack is clean again, then take the thumbnail's file away.
  const square = "C:\\fixtures\\square.png";
  await pm.run((b, arg: { id: number; path: string }) => {
    const s = b.stickers.find((q: any) => q.id === arg.id);
    b.files.set(b.stickerPath(s), b.files.get(arg.path));
  }, { id: ids[0], path: square });
  await pm.refreshButton.click();
  await pm.settle(400);
  expect(await isGreen(pm)).toBe(true);
  // A thumbnail whose file is Missing blocks it; a present one does not.
  await pm.run(async (b) => b.addThumbnail(b.packs[0].id), null);
  await pm.refreshButton.click();
  await pm.settle(400);
  expect(await isGreen(pm)).toBe(true);
  await pm.run((b) => b.dropThumbnailFile(b.packs[0].id), null);
  await pm.refreshButton.click();
  await pm.settle(400);
  expect(await isGreen(pm)).toBe(false);
  expect(await pm.title(pm.uploadButton)).toBe(UPLOAD_TITLE);
  // Still a warning, not a block: the list opens, the thumbnail entry marked Missing.
  expect(await pm.uploadButton.isEnabled()).toBe(true);
  await pm.openUploadList();
  const rows = await pm.uploadRows();
  expect(rows).toHaveLength(4);
  expect(rows[3].missing).toBe(true);
  expect(rows[3].openDisabled).toBe(true);
});

e2e("[UL-10] the copy button copies that row's Emoji String and flashes the result", async (e) => {
  const pm = await openCats(e);
  // Two different strings, so the row is what is copied, not the panel's sticker.
  const ids = await pm.run((b) => b.stickerIds(b.packs[0].id), null);
  await pm.run((b, arg: { id: number }) => b.setEmoji(arg.id, "🚀🚀"), { id: ids[1] });
  await pm.refreshButton.click();
  await pm.settle(400);
  await pm.openUploadList();
  const copy = rowAt(pm, 1).locator(".ul-copy-cell button");
  await copy.click();
  await pm.settle(300);
  expect(await pm.page.evaluate(() => navigator.clipboard.readText())).toBe("🚀🚀");
  // The flash: a green button, the check icon, the polite live region's text.
  expect(await copy.getAttribute("class")).toContain("tone-success");
  expect(await copy.locator("svg.icon-check").count()).toBe(1);
  expect(await copy.locator("svg.icon-copy").count()).toBe(0);
  expect(await rowAt(pm, 1).locator("[role=status]").innerText()).toBe("Copied");
  // Only that row flashes.
  expect(await rowAt(pm, 0).locator(".ul-copy-cell button svg.icon-copy").count()).toBe(1);
  await copy.and(pm.page.locator(".tone-success")).waitFor({ state: "hidden", timeout: 5000 });
  expect(await copy.getAttribute("class")).not.toContain("tone-success");
  expect(await copy.locator("svg.icon-copy").count()).toBe(1);
  expect(await copy.locator("svg.icon-check").count()).toBe(0);
  expect(await rowAt(pm, 1).locator("[role=status]").innerText()).toBe("");
});

e2e("[UL-11] the Emoji String box saves through the same command: non-emoji stripped, empty warn-only, Enter commits, tiles follow", async (e) => {
  const pm = await openCats(e);
  const ids = await pm.run((b) => b.stickerIds(b.packs[0].id), null);
  await pm.openUploadList();
  // The core strips everything without the Unicode Emoji property: letters go, a bare digit
  // stays (the accepted edge of strip_to_emoji); the box shows what was stored.
  const box = rowAt(pm, 0).locator("textarea");
  await box.fill("hello 🎉 1");
  await box.press("Enter");
  await pm.settle(400);
  expect(await box.inputValue()).toBe("🎉1");
  const saves = await pm.page.evaluate(
    () => (window as any).__e2e.backend.calls.filter((c: any) => c.cmd === "set_emoji_string").map((c: any) => c.info.emojiString),
  );
  expect(saves).toEqual(["hello 🎉 1"]);

  // An empty string is stored too: warn-only, never blocked, no error line.
  await box.fill("");
  await box.press("Enter");
  await pm.settle(400);
  expect(await box.inputValue()).toBe("");
  expect((await pm.page.locator(".ul-error").innerText()).trim()).toBe("");
  await pm.clickDialog("Close");

  // The tiles and the detail panel follow the dialog's edit (the view was updated in place).
  const tiles = await pm.tiles();
  expect(tiles[0].flags).toEqual(["No emoji"]);
  await pm.tile(ids[0]).click();
  await pm.settle(250);
  expect(await pm.emojiBox.inputValue()).toBe("");
  expect(await pm.emojiCount()).toBe("0 / 20");
  // The count is the warning's own: Telegram needs 1–20.
  expect(await pm.emojiWarning()).toBe("No emoji yet: Telegram needs 1–20.");
});

/** Press on a row's preview, move `dx` px with the button held, and release. */
async function dragPreview(pm: Pm, index: number, dx: number): Promise<void> {
  const box = (await rowAt(pm, index).locator(".ul-prev").boundingBox())!;
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  await pm.page.mouse.move(x, y);
  await pm.page.mouse.down();
  for (let step = 1; step <= 4; step++) await pm.page.mouse.move(x + (dx * step) / 4, y);
  await pm.page.mouse.up();
  await pm.settle(250);
}

const drags = (pm: Pm) => pm.run((b) => b.drags.map((d: any) => [d.kind, d.id]), null) as Promise<[string, number][]>;

e2e("[UL-13] dragging a preview out of the list: past the threshold starts one OS drag of that row's file; a click, a Missing row or a vanished file starts none", async (e) => {
  const pm = new Pm(e);
  const { packId, ids } = await pm.run(async (b) => {
    const packId = b.packs[0].id;
    await b.addThumbnail(packId);
    const ids = b.stickerIds(packId);
    b.dropStickerFile(ids[0]); // found Missing by the open below
    return { packId, ids };
  }, null);
  await pm.showList();
  await pm.openByRowClick("Cats");
  await pm.openUploadList();
  // A Missing row is no drag handle: it shows its reason, and moving on it starts nothing.
  expect(await rowAt(pm, 0).locator(".ul-prev").getAttribute("class")).toBe("ul-prev");
  await dragPreview(pm, 0, 20);
  expect(await drags(pm)).toEqual([]);
  expect(await pm.calls()).not.toContain("drag_sticker");

  // Under the 4 px threshold it is a click: nothing.
  await dragPreview(pm, 1, 3);
  expect(await drags(pm)).toEqual([]);
  // Past it: exactly one drag, of this row's sticker, however far the pointer goes.
  await dragPreview(pm, 1, 40);
  expect(await drags(pm)).toEqual([["sticker", ids[1]]]);
  // The thumbnail entry drags the pack's thumbnail.
  await dragPreview(pm, 3, 20);
  expect(await drags(pm)).toEqual([["sticker", ids[1]], ["thumbnail", packId]]);
  expect(await pm.page.locator(".ul-dialog .ul-error").innerText()).toBe("");

  // A file that vanished since the check: the core refuses the drag and the list says why.
  const path = await pm.run((b, id: number) => {
    const s = b.stickers.find((x: any) => x.id === id);
    b.dropStickerFile(id);
    return b.stickerPath(s);
  }, ids[2]);
  await dragPreview(pm, 2, 20);
  expect(await drags(pm)).toHaveLength(2);
  expect(await pm.page.locator(".ul-dialog .ul-error").innerText()).toBe(`sticker ${ids[2]} is Missing: ${path} is not in the pack folder`);
});

e2e("[UL-14] the app is not a web page: the body is unselectable, text fields stay selectable, and a mouse drag across the list selects nothing", async (e) => {
  const { pm } = await openFruit(e);
  await pm.openUploadList();
  const style = (selector: string) =>
    pm.page.locator(selector).first().evaluate((el) => {
      const cs = getComputedStyle(el) as any;
      return cs.userSelect ?? cs.webkitUserSelect;
    });
  expect(await style("body")).toBe("none");
  expect(await style(".ul-dialog textarea")).toBe("text");
  // Press on the dialog's empty space and sweep across the rows, as the owner's drag did.
  const box = (await pm.page.locator(".ul-dialog").boundingBox())!;
  await pm.page.mouse.move(box.x + 4, box.y + 4);
  await pm.page.mouse.down();
  await pm.page.mouse.move(box.x + box.width - 4, box.y + box.height - 4, { steps: 8 });
  await pm.page.mouse.up();
  expect(await pm.page.evaluate(() => window.getSelection()?.toString() ?? "")).toBe("");
});
