// Checklist 37g–37j (SPEC §6 Save, the save dialog's start state and its pack
// picker): which control takes the focus and which pack the field already
// holds, Enter saving without a click, inline New pack…, and the picker's
// type-to-search with its Esc/blur behaviour. The save paths themselves
// (replace, thumbnail, decline, sizes, the saved note's link) are saves.e2e.ts's.
// Every save here is judged by the bytes the fake disk holds, read back by their
// own signature — never by what the app asked for.
import { expect } from "bun:test";
import { e2e } from "./harness/test";
import { FIX, type Ed } from "./harness/editor";

/** The save dialog's pack field, its list's rows, and its no-hit line. */
const packField = (e: Ed) => e.saveDialog.locator("[data-picker=pack] input");
const packItems = (e: Ed) => e.saveDialog.locator("[data-picker-popup=pack] [cmdk-item]");
const packTitles = async (e: Ed): Promise<string[]> =>
  (await packItems(e).locator(".pm-target-title").allInnerTexts()).map((t) => t.trim());
const noMatch = (e: Ed) => e.saveDialog.locator("[data-picker-popup=pack] p[role=status]");

/** The focused element, as the owner sees it (SPEC §6 Save says which control takes the focus). */
const focused = (e: Ed) =>
  e.page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    return el
      ? { tag: el.tagName, label: el.getAttribute("aria-label") ?? "", expanded: el.getAttribute("aria-expanded") ?? "", text: (el.textContent ?? "").trim() }
      : null;
  });

/** A pack's row in the fake Library, by Title: its id and the folder it writes into. */
const packRow = (e: Ed, title: string) =>
  e.page.evaluate((t) => {
    const p = (window as any).__e2e.backend.packs.find((q: { title: string }) => q.title === t);
    return p ? { id: p.id as number, shortName: p.shortName as string } : null;
  }, title);

/** The fake Library's row for the sticker the last save appended. */
const lastSticker = (e: Ed) =>
  e.backend((b) => {
    const s = b.stickers[b.stickers.length - 1];
    return s ? { id: s.id, packId: s.packId, position: s.position, fileName: s.fileName, format: s.format } : null;
  });

/** Packs the picker must have besides the seed's Cats (no folder, no stickers needed for the list). */
const seedOtherPacks = (e: Ed) =>
  e.backend((b) => {
    b.addPackRow("Bobcats", "bobcats");
    b.addPackRow("Catalogue", "catalogue");
    b.addPackRow("Harbour Lights", "dock");
  });

/**
 * What the fake disk holds at `path`: the bytes' length and the format their own
 * header proves (PNG's 8-byte signature, or WebP's RIFF…WEBP form), plus the
 * pixel size a reader sees. A saved file's name comes from the sticker row, never
 * hard-coded here: the fake still pads two digits where the core pads three
 * (files.rs:28, the audit's F1 — the pack-manager package's to align).
 */
const storedAt = (e: Ed, path: string) =>
  e.page.evaluate((p) => {
    const file = (window as any).__e2e.backend.files.get(p);
    if (!file) return null;
    const bytes: Uint8Array = file.bytes;
    const four = (at: number) =>
      Array.from(bytes.slice(at, at + 4))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join(" ");
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const png = bytes.length > 24 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
    const webp = bytes.length > 12 && String.fromCharCode(...bytes.slice(8, 12)) === "WEBP";
    return {
      size: bytes.length,
      png,
      webp,
      signature: Array.from(bytes.slice(0, 8))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join(" "),
      riff: four(0),
      form: four(8),
      width: png ? view.getUint32(16) : file.width,
      height: png ? view.getUint32(20) : file.height,
    };
  }, path);

/** The size the saved note reports for a stored file (messages.ts:15, formatBytes). */
const sizeText = (bytes: number) => (bytes < 1024 ? `${bytes} bytes` : `${(bytes / 1024).toFixed(1)} KB`);

e2e("[#37g] with no pack remembered the save dialog opens in the empty pack field, Save gated with its reason", async (e) => {
  await e.openImage(FIX.square);
  await e.openSave();
  // the pack field takes the focus, showing nothing chosen and no default
  expect(await focused(e), "the empty pack field has the focus").toMatchObject({ tag: "INPUT", label: "Target pack", expanded: "true" });
  expect(await packField(e).inputValue(), "no pack to start on: the field is empty").toBe("");
  expect(await packField(e).getAttribute("placeholder")).toBe("Choose a pack…");
  // and Save refuses, naming what is missing
  expect(await e.saveButton.isDisabled()).toBe(true);
  expect(await e.title(e.saveButton)).toBe("Choose a pack to save into");
});

e2e("[#37h] with a pack open in the Pack Manager the dialog starts on it with Save focused: Enter saves", async (e) => {
  await e.openPack("Cats"); // the pack the picker must start on
  const cats = (await packRow(e, "Cats"))!;
  await e.tab("Editor");
  await e.openImage(FIX.square);
  await e.openSave();
  // the same picker as Send to pack, already on the open pack, and the focus on Save
  expect(await packField(e).inputValue(), "the field starts on the pack open in the Pack Manager").toBe("Cats");
  // the body moves the focus once its pack list has answered: wait for it to leave the page body
  await e.page.waitForFunction(() => document.activeElement !== document.body, undefined, { timeout: 3000 }).catch(() => {});
  expect(await focused(e), "a chosen pack puts the focus on Save, not the field").toMatchObject({ tag: "BUTTON", text: "Save" });
  expect(await e.saveButton.isEnabled()).toBe(true);
  // Enter alone saves: the picker is never clicked or focused
  await e.page.keyboard.press("Enter");
  await e.page.waitForSelector("[data-slot=dialog-content]", { state: "detached" });
  const sticker = (await lastSticker(e))!;
  expect(sticker, "the sticker was appended to the open pack").toMatchObject({ packId: cats.id, position: 4, format: "png" });
  const file = (await storedAt(e, `C:\\Library\\cats\\${sticker.fileName}`))!;
  expect(file, "the file is in that pack's folder").not.toBeNull();
  expect(file.signature, "the stored bytes are a PNG, by their own signature").toBe("89 50 4e 47 0d 0a 1a 0a");
  expect([file.width, file.height], "the stored image is the 512 px canvas").toEqual([512, 512]);
  expect(await e.note(), "the note names the file, the slot, the pack and the bytes' size").toBe(
    `Saved as ${sticker.fileName}, sticker #4 of “Cats” (${sizeText(file.size)}). Give it an Emoji String in the Emoji tab or the Pack Manager.`,
  );
});

e2e("[#37i] New pack… creates a Draft inline, derives and chooses its slug, and the save writes that pack's file", async (e) => {
  await e.openImage(FIX.square);
  await e.openSave();
  await e.saveDialog.locator("button:has-text('New pack…')").click();
  const title = e.saveDialog.locator('input[aria-label="Title"]');
  await title.waitFor();
  expect(await focused(e), "the inline form takes the focus, as New pack… did").toMatchObject({ tag: "INPUT", label: "Title" });
  const short = e.saveDialog.locator('input[aria-label="Short Name"]');
  await e.page.keyboard.type("Sea Lions");
  await e.page.waitForFunction(() => (document.querySelector('input[aria-label="Short Name"]') as HTMLInputElement | null)?.value === "sea_lions");
  expect(await short.inputValue(), "the Short Name derives from the Title").toBe("sea_lions");
  // one dialog only: the pack is created in the picker, not in a second dialog
  await e.saveDialog.locator("button:has-text('Create and select')").click();
  await e.settle(400);
  expect(await e.page.locator("[data-slot=dialog-content]").count()).toBe(1);
  expect(await packField(e).inputValue(), "the new pack is chosen at once").toBe("Sea Lions");
  const sea = (await packRow(e, "Sea Lions"))!;
  expect(sea, "the inline form created the pack").not.toBeNull();
  expect(sea.shortName, "the folder is the slug the form derived").toBe("sea_lions");
  // the owner sees it as a Draft in the picker's own list
  await packField(e).click();
  const row = e.saveDialog.locator("[data-picker-popup=pack] [cmdk-item]", { hasText: "Sea Lions" });
  await row.waitFor();
  expect(await row.locator(".pm-badge").innerText()).toBe("Draft");
  await e.page.keyboard.press("Escape");
  await e.settle(120);
  expect(await packField(e).inputValue(), "Esc keeps the new pack chosen").toBe("Sea Lions");
  // save into it as WEBP: the file lands in the new pack's folder
  await e.chooseFormat("webp");
  expect(await e.checkedFormat()).toBe("webp");
  await e.pressSave();
  expect(await e.page.locator("[data-slot=dialog-content]").count()).toBe(0);
  const sticker = (await lastSticker(e))!;
  expect(sticker, "the first sticker of the new pack").toMatchObject({ packId: sea.id, position: 1, format: "webp" });
  const file = (await storedAt(e, `C:\\Library\\${sea.shortName}\\${sticker.fileName}`))!;
  expect(file, "the file is in the new pack's folder").not.toBeNull();
  expect([file.riff, file.form], "the stored bytes are a RIFF/WEBP container, by their own header").toEqual(["52 49 46 46", "57 45 42 50"]);
  expect(file.webp).toBe(true);
  expect(await e.note(), "the note names the file, the slot, the new pack and the bytes' size").toBe(
    `Saved as ${sticker.fileName}, sticker #1 of “Sea Lions” (${sizeText(file.size)}, WEBP quality 100). Give it an Emoji String in the Emoji tab or the Pack Manager.`,
  );
});

e2e("[#37j] the pack picker narrows by Title or Short Name, says No pack matches., and Esc or a blur keeps the chosen pack", async (e) => {
  await e.openPack("Cats"); // the chosen pack the field must keep
  const cats = (await packRow(e, "Cats"))!;
  await e.tab("Editor");
  await e.openImage(FIX.square);
  await seedOtherPacks(e); // the dialog reads the packs once, on mount
  await e.openSave();
  const field = packField(e);
  expect(await field.inputValue(), "the open pack is the field's start").toBe("Cats");
  await field.click();
  await packItems(e).first().waitFor();
  expect(await packTitles(e), "every pack, alphabetical by Title").toEqual(["Bobcats", "Catalogue", "Cats", "Harbour Lights"]);
  await e.page.keyboard.press("Control+a");
  await e.page.keyboard.type("cat");
  await e.settle(150);
  expect(await packTitles(e), "Titles starting with the text first, then Titles containing it").toEqual(["Catalogue", "Cats", "Bobcats"]);
  await e.page.keyboard.press("Control+a");
  await e.page.keyboard.type("dock");
  await e.settle(150);
  expect(await packTitles(e), "a Short Name narrows it too, where the Title never matches").toEqual(["Harbour Lights"]);
  await e.page.keyboard.press("Control+a");
  await e.page.keyboard.type("zzz");
  await e.settle(150);
  expect(await packItems(e).count(), "no row survives a query nothing matches").toBe(0);
  expect(await noMatch(e).innerText(), "the list says exactly this").toBe("No pack matches.");
  // Esc: the list closes and the chosen pack is back in the field
  await e.page.keyboard.press("Escape");
  await e.settle(150);
  expect(await packItems(e).count(), "Esc closes the list").toBe(0);
  expect(await field.inputValue(), "Esc puts the chosen pack back").toBe("Cats");
  // leaving the field does the same
  await field.click();
  await e.page.keyboard.press("Control+a");
  await e.page.keyboard.type("dock");
  await e.settle(150);
  expect(await packTitles(e), "the query was live again").toEqual(["Harbour Lights"]);
  await e.saveDialog.locator("h2").click(); // a blur, not a pick
  await e.settle(150);
  expect(await packItems(e).count(), "leaving the field closes the list").toBe(0);
  expect(await field.inputValue(), "leaving the field keeps the chosen pack").toBe("Cats");
  // and the pack the field kept is the one the save writes into
  await e.pressSave();
  expect(await e.page.locator("[data-slot=dialog-content]").count()).toBe(0);
  const sticker = (await lastSticker(e))!;
  expect(sticker, "the save went into the pack the field kept").toMatchObject({ packId: cats.id, position: 4, format: "png" });
  const file = (await storedAt(e, `C:\\Library\\cats\\${sticker.fileName}`))!;
  expect(file, "the file is in that pack's folder").not.toBeNull();
  expect(file.signature, "the stored bytes are a PNG, by their own signature").toBe("89 50 4e 47 0d 0a 1a 0a");
  expect([file.width, file.height], "the stored image is the 512 px canvas").toEqual([512, 512]);
  expect(await e.note()).toBe(
    `Saved as ${sticker.fileName}, sticker #4 of “Cats” (${sizeText(file.size)}). Give it an Emoji String in the Emoji tab or the Pack Manager.`,
  );
});
