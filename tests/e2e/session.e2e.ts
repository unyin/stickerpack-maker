// Checklist item 42: the text-heavy session scripted end to end. "Feels exactly as before" stays the owner's;
// what is asserted is that every step does what it says and every undo step takes back exactly one of them.
import { expect } from "bun:test";
import { e2e } from "./harness/test";
import { FIX, type Ed } from "./harness/editor";

const text = async (e: Ed) => (await e.sessionDoc()).layers.find((l) => l.kind === "text");

e2e("[#42] open image, add text, type, pick a font, change colour with the eyedropper, move the text, undo through each step, save", async (e) => {
  await e.openImage(FIX.square);
  expect((await e.actions())).toEqual(["Opened image"]);

  // add text and type it in the overlay
  await e.toolTab("Text");
  await e.page.locator('button[title^="Add text"]').click();
  await e.page.waitForSelector("textarea.editor-text-edit");
  await e.page.keyboard.type("Hello");
  await e.page.keyboard.press("Shift+Enter");
  await e.page.keyboard.type("World");
  await e.page.keyboard.press("Enter");
  await e.settle(300);
  let t = (await text(e))!;
  expect(t.text).toBe("Hello\nWorld");
  expect(t.name).toContain("Hello");
  const afterAdd = await e.actions();
  expect(afterAdd.length).toBe(2);
  expect(afterAdd[1]).toMatch(/text/i);
  const startFont = t.fontFamily;
  const startColor = t.color;

  // pick a font in the combobox (the new text is selected: the picker restyles it)
  expect((await e.layers()).find((l) => l.kind === "Text")!.selected).toBe(true);
  await e.page.locator("input.font-picker-input").click();
  await e.page.locator("ul.font-picker-list li", { hasText: "Georgia" }).first().click();
  await e.settle(300);
  t = (await text(e))!;
  expect(t.fontFamily).toBe("Georgia");
  expect(t.fontFamily).not.toBe(startFont);
  expect((await e.actions()).length).toBe(3);

  // change the colour with the eyedropper: green quadrant of the image, away from the text
  await e.page.locator('.editor-field:has(.editor-cap:text("Text colour")) button.editor-eyedropper').click();
  await e.clickDoc(450, 60);
  await e.settle(300);
  t = (await text(e))!;
  expect(t.color).toBe("#43a047");
  expect((await e.actions()).length).toBe(4);

  // move the text layer with the Move tool
  const before = t.transform;
  await e.toolTab("Select");
  await e.tool("Move").click();
  const cx = before.x + (t.w * before.scaleX) / 2;
  const cy = before.y + (t.h * before.scaleY) / 2;
  await e.dragDoc([cx, cy], [cx + 70, cy + 40]);
  t = (await text(e))!;
  expect(t.transform.x).toBeCloseTo(before.x + 70, 0);
  expect(t.transform.y).toBeCloseTo(before.y + 40, 0);
  expect((await e.actions()).length).toBe(5);
  expect((await e.actions()).at(-1)).toBe("Move layer");
  expect(await e.dirty()).toBe(true);

  // undo through each step, asserting what each takes back
  await e.btn("Undo").click();
  await e.settle(150);
  t = (await text(e))!;
  expect(t.transform.x).toBeCloseTo(before.x, 0);
  expect(t.color).toBe("#43a047");
  await e.btn("Undo").click();
  await e.settle(150);
  t = (await text(e))!;
  expect(t.color).toBe(startColor);
  expect(t.fontFamily).toBe("Georgia");
  await e.btn("Undo").click();
  await e.settle(150);
  t = (await text(e))!;
  expect(t.fontFamily).toBe(startFont);
  expect(t.text).toBe("Hello\nWorld");
  await e.btn("Undo").click();
  await e.settle(150);
  expect(await text(e)).toBeUndefined();
  expect((await e.layers()).length).toBe(1);
  expect(await e.currentAction()).toBe("Opened image");
  expect(await e.undoEnabled()).toBe(false);
  expect(await e.dirty()).toBe(false);
  // and redo the whole way
  for (let i = 0; i < 4; i++) {
    await e.btn("Redo").click();
    await e.settle(120);
  }
  t = (await text(e))!;
  expect(t).toMatchObject({ text: "Hello\nWorld", fontFamily: "Georgia", color: "#43a047" });
  expect(t.transform.x).toBeCloseTo(before.x + 70, 0);
  expect(await e.redoEnabled()).toBe(false);

  // save into a pack
  await e.openSave();
  await e.pickPack("Cats");
  await e.pressSave();
  expect(await e.note()).toMatch(/^Saved as 04\.png, sticker #4 of “Cats”/);
  const saved = await e.backend((b) => b.lastSave);
  expect(saved.layers).toHaveLength(2);
  expect(saved.layers[1]).toMatchObject({ text: "Hello\nWorld", textColor: "#43a047", fontFamily: "Georgia" });
  expect(await e.dirty()).toBe(false);
  expect(await e.page.evaluate(() => (window as any).__e2e.errors)).toEqual([]);
});
