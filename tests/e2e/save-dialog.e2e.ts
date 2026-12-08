// Checklist 37g–37j (SPEC §6 Save, the save dialog's start state and its pack
// picker): which control takes the focus and which pack the field already
// holds, Enter saving without a click, inline New pack…, and the picker's
// type-to-search with its Esc/blur behaviour. The save paths themselves
// (replace, thumbnail, decline, sizes, the saved note's link) are saves.e2e.ts's.
// Every save here is judged by the bytes the fake disk holds, read back by their
// own signature — never by what the app asked for.
import { expect } from "bun:test";
import { e2e } from "./harness/test";
import { FIX, formatSize, type Ed } from "./harness/editor";

/** The pack picker's no-hit line. */
const noMatch = (e: Ed) => e.saveDialog.locator("[data-picker-popup=pack] p[role=status]");

/** Packs the picker must have besides the seed's Cats (no folder, no stickers needed for the list). */
const seedOtherPacks = (e: Ed) =>
  e.backend((b) => {
    b.addPackRow("Bobcats", "bobcats");
    b.addPackRow("Catalogue", "catalogue");
    b.addPackRow("Harbour Lights", "dock");
  });

e2e("[#37g] with no pack remembered the save dialog opens in the empty pack field, Save gated with its reason", async (e) => {
  await e.openImage(FIX.square);
  await e.openSave();
  // the pack field takes the focus, showing nothing chosen and no default
  expect(await e.focused(), "the empty pack field has the focus").toMatchObject({ tag: "INPUT", label: "Target pack", expanded: "true" });
  expect(await e.packField.inputValue(), "no pack to start on: the field is empty").toBe("");
  expect(await e.packField.getAttribute("placeholder")).toBe("Choose a pack…");
  // and Save refuses, naming what is missing
  expect(await e.saveButton.isDisabled()).toBe(true);
  expect(await e.title(e.saveButton)).toBe("Choose a pack to save into");
});

e2e("[#37h] with a pack open in the Pack Manager the dialog starts on it with Save focused: Enter saves", async (e) => {
  await e.openPack("Cats"); // the pack the picker must start on
  const cats = (await e.packRow("Cats"))!;
  await e.tab("Editor");
  await e.openImage(FIX.square);
  await e.openSave();
  // the same picker as Send to pack, already on the open pack, and the focus on Save
  expect(await e.packField.inputValue(), "the field starts on the pack open in the Pack Manager").toBe("Cats");
  // the body moves the focus once its pack list has answered and Save is enabled: poll for it
  const focus = await e.until(() => e.focused(), (f) => f?.tag === "BUTTON");
  expect(focus, "a chosen pack puts the focus on Save, not the field").toMatchObject({ tag: "BUTTON", text: "Save" });
  expect(await e.saveButton.isEnabled()).toBe(true);
  // Enter alone saves: the picker is never clicked or focused
  await e.page.keyboard.press("Enter");
  await e.page.waitForSelector("[data-slot=dialog-content]", { state: "detached" });
  const sticker = (await e.lastSticker())!;
  expect(sticker, "the sticker was appended to the open pack").toMatchObject({ packId: cats.id, position: 4, format: "png" });
  const file = (await e.storedAt(`C:\\Library\\cats\\${sticker.fileName}`))!;
  expect(file, "the file is in that pack's folder").not.toBeNull();
  expect(file.signature, "the stored bytes are a PNG, by their own signature").toBe("89 50 4e 47 0d 0a 1a 0a");
  expect([file.width, file.height], "the stored image is the 512 px canvas").toEqual([512, 512]);
  expect(await e.note(), "the note names the file, the slot, the pack and the bytes' size").toBe(
    `Saved as ${sticker.fileName}, sticker #4 of “Cats” (${formatSize(file.size)}). Give it an Emoji String in the Emoji tab or the Pack Manager.`,
  );
});

e2e("[#37i] New pack… creates a Draft inline, derives and chooses its slug, and the save writes that pack's file", async (e) => {
  await e.openImage(FIX.square);
  await e.openSave();
  await e.saveDialog.locator("button:has-text('New pack…')").click();
  const title = e.saveDialog.locator('input[aria-label="Title"]');
  await title.waitFor();
  expect(await e.focused(), "the inline form takes the focus, as New pack… did").toMatchObject({ tag: "INPUT", label: "Title" });
  const short = e.saveDialog.locator('input[aria-label="Short Name"]');
  await e.page.keyboard.type("Sea Lions");
  await e.page.waitForFunction(() => (document.querySelector('input[aria-label="Short Name"]') as HTMLInputElement | null)?.value === "sea_lions");
  expect(await short.inputValue(), "the Short Name derives from the Title").toBe("sea_lions");
  // one dialog only: the pack is created in the picker, not in a second dialog
  await e.saveDialog.locator("button:has-text('Create and select')").click();
  expect(await e.until(() => e.packField.inputValue(), (v) => v === "Sea Lions"), "the new pack is chosen at once").toBe("Sea Lions");
  expect(await e.page.locator("[data-slot=dialog-content]").count()).toBe(1);
  const sea = (await e.packRow("Sea Lions"))!;
  expect(sea, "the inline form created the pack").not.toBeNull();
  expect(sea.shortName, "the folder is the slug the form derived").toBe("sea_lions");
  // the owner sees it as a Draft in the picker's own list
  await e.packField.click();
  const row = e.saveDialog.locator("[data-picker-popup=pack] [cmdk-item]", { hasText: "Sea Lions" });
  await row.waitFor();
  expect(await row.locator(".pm-status-badge").innerText()).toBe("Draft");
  await e.page.keyboard.press("Escape");
  expect(await e.until(() => e.packItems.count(), (n) => n === 0), "Esc closes the list").toBe(0);
  expect(await e.packField.inputValue(), "Esc keeps the new pack chosen").toBe("Sea Lions");
  // save into it as WEBP: the file lands in the new pack's folder
  await e.chooseFormat("webp");
  expect(await e.checkedFormat()).toBe("webp");
  await e.pressSave();
  expect(await e.page.locator("[data-slot=dialog-content]").count()).toBe(0);
  const sticker = (await e.lastSticker())!;
  expect(sticker, "the first sticker of the new pack").toMatchObject({ packId: sea.id, position: 1, format: "webp" });
  const file = (await e.storedAt(`C:\\Library\\${sea.shortName}\\${sticker.fileName}`))!;
  expect(file, "the file is in the new pack's folder").not.toBeNull();
  expect([file.riff, file.form], "the stored bytes are a RIFF/WEBP container, by their own header").toEqual(["52 49 46 46", "57 45 42 50"]);
  expect(file.webp).toBe(true);
  expect(await e.note(), "the note names the file, the slot, the new pack and the bytes' size").toBe(
    `Saved as ${sticker.fileName}, sticker #1 of “Sea Lions” (${formatSize(file.size)}, WEBP quality 100). Give it an Emoji String in the Emoji tab or the Pack Manager.`,
  );
});

e2e("[#37j] the pack picker narrows by Title or Short Name, says No pack matches., and Esc or a blur keeps the chosen pack", async (e) => {
  await e.openPack("Cats"); // the chosen pack the field must keep
  const cats = (await e.packRow("Cats"))!;
  await e.tab("Editor");
  await e.openImage(FIX.square);
  await seedOtherPacks(e); // the dialog reads the packs once, on mount
  await e.openSave();
  const field = e.packField;
  expect(await field.inputValue(), "the open pack is the field's start").toBe("Cats");
  await field.click();
  await e.packItems.first().waitFor();
  expect(await e.packTitles(), "every pack, alphabetical by Title").toEqual(["Bobcats", "Catalogue", "Cats", "Harbour Lights"]);
  await e.page.keyboard.press("ControlOrMeta+a");
  await e.page.keyboard.type("cat");
  expect(await e.until(() => e.packTitles(), (t) => t.join() === "Catalogue,Cats,Bobcats"), "Titles starting with the text first, then Titles containing it").toEqual(["Catalogue", "Cats", "Bobcats"]);
  await e.page.keyboard.press("ControlOrMeta+a");
  await e.page.keyboard.type("dock");
  expect(await e.until(() => e.packTitles(), (t) => t.join() === "Harbour Lights"), "a Short Name narrows it too, where the Title never matches").toEqual(["Harbour Lights"]);
  await e.page.keyboard.press("ControlOrMeta+a");
  await e.page.keyboard.type("zzz");
  await e.until(() => noMatch(e).count(), (n) => n > 0);
  expect(await e.packItems.count(), "no row survives a query nothing matches").toBe(0);
  expect(await noMatch(e).innerText(), "the list says exactly this").toBe("No pack matches.");
  // Esc: the list closes and the chosen pack is back in the field
  await e.page.keyboard.press("Escape");
  const afterEsc = await e.until(async () => ({ rows: await e.packItems.count(), value: await field.inputValue() }), (a) => a.rows === 0 && a.value === "Cats");
  expect(afterEsc.rows, "Esc closes the list").toBe(0);
  expect(afterEsc.value, "Esc puts the chosen pack back").toBe("Cats");
  // leaving the field does the same
  await field.click();
  await e.page.keyboard.press("ControlOrMeta+a");
  await e.page.keyboard.type("dock");
  expect(await e.until(() => e.packTitles(), (t) => t.join() === "Harbour Lights"), "the query was live again").toEqual(["Harbour Lights"]);
  await e.saveDialog.locator("h2").click(); // a blur, not a pick
  const afterBlur = await e.until(async () => ({ rows: await e.packItems.count(), value: await field.inputValue() }), (a) => a.rows === 0 && a.value === "Cats");
  expect(afterBlur.rows, "leaving the field closes the list").toBe(0);
  expect(afterBlur.value, "leaving the field keeps the chosen pack").toBe("Cats");
  // and the pack the field kept is the one the save writes into
  await e.pressSave();
  expect(await e.page.locator("[data-slot=dialog-content]").count()).toBe(0);
  const sticker = (await e.lastSticker())!;
  expect(sticker, "the save went into the pack the field kept").toMatchObject({ packId: cats.id, position: 4, format: "png" });
  const file = (await e.storedAt(`C:\\Library\\cats\\${sticker.fileName}`))!;
  expect(file, "the file is in that pack's folder").not.toBeNull();
  expect(file.signature, "the stored bytes are a PNG, by their own signature").toBe("89 50 4e 47 0d 0a 1a 0a");
  expect([file.width, file.height], "the stored image is the 512 px canvas").toEqual([512, 512]);
  expect(await e.note()).toBe(
    `Saved as ${sticker.fileName}, sticker #4 of “Cats” (${formatSize(file.size)}). Give it an Emoji String in the Emoji tab or the Pack Manager.`,
  );
});
