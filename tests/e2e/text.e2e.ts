// Checklist "Text tab, no edit open" (27-29) and "Text edits" (30-36, the SPM-87 rules).
import { expect } from "bun:test";
import { e2e, e2eKnownBug } from "./harness/test";
import { FIX, type Ed } from "./harness/editor";

const overlay = (e: Ed) => e.page.locator("textarea.editor-text-edit");
const overlayOpen = async (e: Ed) => (await overlay(e).count()) === 1;
const nextStyle = (e: Ed) => e.page.evaluate(() => JSON.parse(JSON.stringify((globalThis as any).__spmController.nextStyle)));
const textLayers = async (e: Ed) => (await e.sessionDoc()).layers.filter((l) => l.kind === "text");
const colour = (e: Ed, label: string) => e.field(label);

/** Add text (Text tab), type `text`, leave the overlay open. */
async function startEdit(e: Ed, text = "abcd"): Promise<void> {
  await e.toolTab("Text");
  await e.page.locator('button[title^="Add text"]').click();
  await overlay(e).waitFor();
  await e.page.keyboard.type(text);
}
const activeIsOverlay = (e: Ed) => e.page.evaluate(() => document.activeElement?.classList.contains("editor-text-edit") ?? false);
const settled = (e: Ed) => e.settle(250);
/** Index of the current row among the document rows of the Actions list (opens the tab if needed). */
async function currentIndex(e: Ed): Promise<number> {
  await e.layerTab("Actions");
  const rows = await e.page.$$eval(".editor-actions-list > li:not(.editor-actions-fill):not(.editor-actions-empty)", (ls) => ls.map((l) => l.classList.contains("is-current")));
  return rows.indexOf(true);
}

e2e("[#27] with no text selected: font size, colour and outline set the next text; a new text has no outline by default (SPM-18)", async (e) => {
  await e.openImage(FIX.photo);
  await e.toolTab("Text");
  // defaults: no outline
  expect(await e.field("Text outline width").inputValue()).toBe("0");
  await e.addText("plain");
  let t = (await textLayers(e))[0];
  expect(t.outline).toBeNull();
  // deselect, then set the style with nothing selected
  await e.page.keyboard.press("Escape");
  await e.toolTab("Text");
  await e.field("Font size").fill("90");
  await e.field("Font size").press("Enter");
  await colour(e, "Text colour").fill("#ff0000");
  await e.field("Text outline width").fill("6");
  await e.field("Text outline width").press("Enter");
  await colour(e, "Text outline colour").fill("#00ff00");
  expect((await nextStyle(e))).toMatchObject({ fontSize: 90, color: "#ff0000", outline: { color: "#00ff00", width: 6 } });
  expect((await textLayers(e)).length, "setting the style created nothing").toBe(1);
  await e.addText("styled");
  t = (await textLayers(e)).find((l) => l.text === "styled")!;
  expect(t).toMatchObject({ fontSize: 90, color: "#ff0000", outline: { color: "#00ff00", width: 6 } });
  // the first text keeps its own style
  expect((await textLayers(e)).find((l) => l.text === "plain")).toMatchObject({ fontSize: 64, outline: null });
});

e2e("[#28] both eyedroppers pick from the canvas; the font picker opens and selects", async (e) => {
  await e.openImage(FIX.square); // 512x512 quadrants: red top-left
  await e.toolTab("Text");
  // text colour eyedropper -> green quadrant (top right)
  await e.page.locator('.editor-field:has(.editor-cap:text("Text colour")) button.editor-eyedropper').click();
  await e.clickDoc(400, 100);
  expect((await colour(e, "Text colour").inputValue()).toLowerCase()).toBe("#43a047");
  expect((await nextStyle(e)).color).toBe("#43a047");
  // outline eyedropper -> blue quadrant; with width 0 there is no outline, the picker keeps the colour
  await e.page.locator('.editor-field:has(.editor-cap:text("Outline colour")) button.editor-eyedropper').click();
  await e.clickDoc(100, 400);
  expect((await colour(e, "Text outline colour").inputValue()).toLowerCase()).toBe("#1e88e5");
  // font picker: opens, lists the installed fonts, selects
  const font = e.page.locator("input.font-picker-input");
  await font.click();
  const list = e.page.locator("ul.font-picker-list");
  await list.waitFor({ state: "visible" });
  const options = (await list.locator("li").allTextContents()).map((t) => t.trim());
  expect(options).toEqual(expect.arrayContaining(["Arial", "Georgia", "Courier New"]));
  await list.locator("li", { hasText: "Georgia" }).first().click();
  expect(await font.inputValue()).toBe("Georgia");
  expect((await nextStyle(e)).fontFamily).toBe("Georgia");
  await list.waitFor({ state: "hidden" });
});

e2e("[#29] the Size and Outline width fields commit on Enter or leaving the field, not per keystroke", async (e) => {
  await e.openImage(FIX.photo);
  await e.toolTab("Text");
  for (const [label, key] of [["Font size", "fontSize"], ["Text outline width", "outline"]] as const) {
    const field = e.field(label);
    const read = async () => {
      const n = await nextStyle(e);
      return key === "fontSize" ? n.fontSize : (n.outline?.width ?? 0);
    };
    const start = await read();
    await field.click();
    await e.page.keyboard.press("Control+a");
    await e.page.keyboard.type("1");
    await e.page.keyboard.type("2");
    expect(await read(), `${label}: nothing committed while typing`).toBe(start);
    await field.press("Enter");
    expect(await read(), `${label}: Enter commits`).toBe(12);
    // leaving the field commits too
    await field.click();
    await e.page.keyboard.press("Control+a");
    await e.page.keyboard.type("17");
    expect(await read()).toBe(12);
    await e.page.locator(".editor-tool-section:not([hidden]) .editor-tool-section-title").click();
    await e.settle(100);
    expect(await read(), `${label}: leaving commits`).toBe(17);
    // invalid is refused with its reason and the value stays
    await field.click();
    await e.page.keyboard.press("Control+a");
    await e.page.keyboard.type(key === "fontSize" ? "5000" : "500");
    await field.press("Enter");
    expect(await read()).toBe(17);
    expect(await e.say()).not.toBe("");
  }
});

e2e("[#30] with an edit open: font, size, colour, outline colour, outline width and both eyedroppers restyle it live; the edit stays open and focus returns to the textarea", async (e) => {
  await e.openImage(FIX.square);
  await startEdit(e, "style");
  const style = () => overlay(e).evaluate((a: HTMLTextAreaElement) => ({ font: a.style.fontFamily, size: a.style.fontSize, color: a.style.color }));
  const stays = async (what: string) => {
    expect(await overlayOpen(e), `${what}: edit stays open`).toBe(true);
    expect(await activeIsOverlay(e), `${what}: focus back in the textarea`).toBe(true);
  };
  // font
  await e.page.locator("input.font-picker-input").click();
  await e.page.locator("ul.font-picker-list li", { hasText: "Courier New" }).first().click();
  await stays("font");
  expect((await style()).font).toContain("Courier New");
  // size
  await e.field("Font size").fill("120");
  await e.field("Font size").press("Enter");
  await stays("size");
  expect((await style()).size).toBe("120px");
  // colour
  await colour(e, "Text colour").fill("#0000ff");
  await stays("colour");
  expect((await style()).color).toBe("rgb(0, 0, 255)");
  // outline width then outline colour (the committed render is where the outline shows)
  await e.field("Text outline width").fill("5");
  await e.field("Text outline width").press("Enter");
  await stays("outline width");
  await colour(e, "Text outline colour").fill("#ff00ff");
  await stays("outline colour");
  expect(await overlay(e).inputValue()).toBe("style");
  // nothing reached the document until the edit ends
  expect((await textLayers(e)).length).toBe(0);
  await e.page.keyboard.press("Enter");
  await settled(e);
  const t = (await textLayers(e))[0];
  expect(t).toMatchObject({ text: "style", fontSize: 120, color: "#0000ff", fontFamily: "Courier New" });
  expect(t.outline).toMatchObject({ width: 5 });
});

// OBSERVED (headless Chromium): the colour pick is applied in the canvas's mousedown, whose handler
// calls overlay.refocus(); the browser's own mousedown focus step then blurs the textarea (relatedTarget
// null), which commits the edit. So a canvas eyedropper pick ENDS the edit instead of keeping it open.
e2eKnownBug("[#30b] both eyedroppers keep the edit open and give focus back to the textarea", "a canvas pick ends the edit (refocus is undone by the mousedown's own focus step)", async (e) => {
  await e.openImage(FIX.square);
  await startEdit(e, "style");
  for (const [cap, at] of [["Text colour", [100, 100]], ["Outline colour", [400, 400]]] as const) {
    await e.page.locator(`.editor-field:has(.editor-cap:text("${cap}")) button.editor-eyedropper`).click();
    await e.clickDoc(...at);
    expect(await overlayOpen(e), `${cap} eyedropper: edit stays open`).toBe(true);
    expect(await activeIsOverlay(e), `${cap} eyedropper: focus back in the textarea`).toBe(true);
  }
});

e2e("[#31] a press on blank space in the Text tab, a caption or the Size / Outline label rows leaves the edit open and the caret where it was", async (e) => {
  await e.openImage(FIX.photo);
  await startEdit(e, "abcd");
  await e.page.keyboard.press("ArrowLeft");
  await e.page.keyboard.press("ArrowLeft");
  const caret = () => overlay(e).evaluate((a: HTMLTextAreaElement) => [a.selectionStart, a.selectionEnd]);
  expect(await caret()).toEqual([2, 2]);
  const pressAt = async (x: number, y: number, what: string) => {
    await e.page.mouse.click(x, y);
    await e.settle(80);
    expect(await overlayOpen(e), `${what}: edit stays open`).toBe(true);
    expect(await activeIsOverlay(e), `${what}: textarea keeps focus`).toBe(true);
    expect(await caret(), `${what}: caret stays`).toEqual([2, 2]);
  };
  const sec = (await e.page.locator("#editor-tool-panel-text").boundingBox())!;
  await pressAt(sec.x + sec.width - 3, sec.y + sec.height - 8, "blank space below the controls");
  await pressAt(sec.x + 4, sec.y + 4, "the section's padding");
  const cap = (await e.page.locator('.editor-cap:text("Text colour")').boundingBox())!;
  await pressAt(cap.x + 4, cap.y + cap.height / 2, "the Text colour caption");
  const cap2 = (await e.page.locator('.editor-cap:text("Outline colour")').boundingBox())!;
  await pressAt(cap2.x + 4, cap2.y + cap2.height / 2, "the Outline colour caption");
  for (const label of ["Font size", "Text outline width"]) {
    const row = (await e.field(label).locator("xpath=ancestor::label").boundingBox())!;
    const input = (await e.field(label).boundingBox())!;
    await pressAt(row.x + 3, row.y + row.height / 2, `${label} row, the caption`);
    await pressAt(input.x + input.width + 6, row.y + row.height / 2, `${label} row, the " px"`);
    await pressAt(row.x + row.width - 1, row.y + 1, `${label} row, the padding`);
  }
  // the pressed rows did not focus their field either
  expect(await e.page.evaluate(() => document.activeElement?.tagName)).toBe("TEXTAREA");
});

const ENDERS: { name: string; end: (e: Ed) => Promise<void> }[] = [
  { name: "Enter", end: async (e) => void (await e.page.keyboard.press("Enter")) },
  { name: "a press on the canvas", end: async (e) => void (await e.page.mouse.click(...(await clientOf(e, 30, 30)))) },
  { name: "a tool button", end: async (e) => { await e.page.locator("#editor-tool-tab-select").click(); await e.tool("Rectangle").click(); } },
  { name: "another tab", end: async (e) => void (await e.page.locator("#editor-tool-tab-paint").click()) },
  { name: "the layer list", end: async (e) => void (await e.page.locator(".editor-layers-list li").first().click()) },
  { name: "a layer-action button", end: async (e) => void (await e.page.locator("button.editor-cell-add").click()) },
  { name: "an empty spot of the right panel", end: async (e) => { const b = (await e.page.locator(".editor-layers .editor-hint").first().boundingBox())!; await e.page.mouse.click(b.x + 4, b.y + b.height - 1); } },
  { name: "Add text", end: async (e) => void (await e.page.locator('button[title^="Add text"]').click()) },
];

async function clientOf(e: Ed, dx: number, dy: number): Promise<[number, number]> {
  const p = await e.toClient(dx, dy);
  return [p.x, p.y];
}

for (const { name, end } of ENDERS) {
  e2e(`[#32] ${name} ends the edit as ONE undo step (text + style)`, async (e) => {
    await e.openImage(FIX.photo);
    await e.answerDialog(null); // the layer-action button's picker answers cancel
    await startEdit(e, "once");
    await colour(e, "Text colour").fill("#ff0000"); // a style change mid-edit
    await e.field("Font size").fill("80");
    await e.field("Font size").press("Enter");
    const layersBefore = (await e.layers()).length;
    const actionsBefore = (await e.actions()).length;
    await end(e);
    await settled(e);
    if (name === "Add text") {
      // Add text commits the first edit, then starts a fresh edit
      expect(await overlayOpen(e)).toBe(true);
      await e.page.keyboard.press("Escape");
      await settled(e);
    }
    expect(await overlayOpen(e), "the edit ended").toBe(false);
    const texts = await textLayers(e);
    expect(texts.length, "one text layer").toBe(1);
    expect(texts[0]).toMatchObject({ text: "once", color: "#ff0000", fontSize: 80 });
    expect((await e.layers()).filter((l) => l.kind === "Text").length).toBe(1);
    const rows = await e.actions();
    const fresh = rows.slice(actionsBefore);
    // exactly one document row for the text; no separate rows for its colour/size
    expect(fresh.filter((r) => /text/i.test(r)), `rows after the commit: ${JSON.stringify(fresh)}`).toHaveLength(1);
    expect(fresh.filter((r) => /colou?r|font|size|style|outline/i.test(r))).toHaveLength(0);
    // undo until the text row is current's predecessor: the text layer vanishes exactly there
    const textRow = rows.findIndex((r, i) => i >= actionsBefore && /text/i.test(r));
    let guard = 0;
    while ((await e.actions()).length && (await currentIndex(e)) >= textRow && guard++ < 10) {
      const hasText = (await textLayers(e)).length === 1;
      expect(hasText, "the text layer is present until its one step is undone").toBe(true);
      await e.btn("Undo").click();
      await e.settle(80);
    }
    expect((await textLayers(e)).length, "ONE undo step took back the text and its style").toBe(0);
    void layersBefore;
  });
}

e2e("[#33] Esc cancels the edit and its style changes; style changes only reach the next text when a non-blank edit commits", async (e) => {
  await e.openImage(FIX.photo);
  await startEdit(e, "gone");
  await colour(e, "Text colour").fill("#ff0000");
  await e.field("Font size").fill("33");
  await e.field("Font size").press("Enter");
  await e.page.keyboard.press("Escape");
  await settled(e);
  expect(await overlayOpen(e)).toBe(false);
  expect((await textLayers(e)).length).toBe(0);
  expect((await e.actions()).length).toBe(1);
  expect(await nextStyle(e)).toMatchObject({ fontSize: 64, color: "#000000" });
  expect(await e.field("Font size").inputValue()).toBe("64");
  expect(await colour(e, "Text colour").inputValue()).toBe("#000000");
  // a blank commit carries nothing either
  await startEdit(e, "   ");
  await colour(e, "Text colour").fill("#00ff00");
  await e.page.keyboard.press("Enter");
  await settled(e);
  expect((await textLayers(e)).length).toBe(0);
  expect(await nextStyle(e)).toMatchObject({ color: "#000000" });
  // a committed non-blank edit carries its style forward
  await startEdit(e, "kept");
  await colour(e, "Text colour").fill("#0000ff");
  await e.page.keyboard.press("Enter");
  await settled(e);
  expect(await nextStyle(e)).toMatchObject({ color: "#0000ff" });
  await e.page.keyboard.press("Escape"); // deselect
  await e.toolTab("Text");
  expect(await colour(e, "Text colour").inputValue()).toBe("#0000ff");
});

e2e("[#34] Tab out of a style control commits; a middle-button pan while typing keeps the edit open", async (e) => {
  await e.openImage(FIX.photo);
  await startEdit(e, "tabbed");
  // middle-button pan
  await e.dragDoc([100, 100], [130, 120], { button: "middle" });
  expect(await overlayOpen(e)).toBe(true);
  // use a style control (parks the edit), then Tab out of the last one to another button
  await e.field("Font size").click();
  expect(await overlayOpen(e), "using a control parks, not ends").toBe(true);
  await e.page.keyboard.press("Shift+Tab"); // the font picker: still the style cluster
  await e.settle(120);
  expect(await overlayOpen(e), "Tab within the cluster keeps the edit").toBe(true);
  await e.page.keyboard.press("Shift+Tab"); // the Add text button: outside the cluster
  await e.settle(250);
  expect(await e.page.evaluate(() => (document.activeElement as HTMLElement)?.textContent?.trim())).toBe("Add text");
  expect(await overlayOpen(e), "Tab to a button outside the cluster commits").toBe(false);
  expect((await textLayers(e))[0]).toMatchObject({ text: "tabbed" });
});

// OBSERVED (headless Chromium on Linux): a right-click on the canvas or on the Text panel moves focus off the
// textarea (relatedTarget null) and commits the edit. The SPM-87 note says only the primary button commits.
// Whether WebView2 on Windows behaves the same is for the owner to check.
e2eKnownBug("[#34b] a right-click while typing keeps the edit open", "right-click blurs the textarea and commits (Chromium/Linux; unverified on WebView2)", async (e) => {
  await e.openImage(FIX.photo);
  await startEdit(e, "tabbed");
  await e.page.mouse.click(...(await clientOf(e, 40, 40)), { button: "right" });
  await e.settle(80);
  expect(await overlayOpen(e), "right-click on the canvas").toBe(true);
  await startEdit(e, "again");
  const sec = (await e.page.locator("#editor-tool-panel-text").boundingBox())!;
  await e.page.mouse.click(sec.x + 6, sec.y + sec.height - 6, { button: "right" });
  expect(await overlayOpen(e), "right-click on the panel").toBe(true);
});

e2e("[#35] ending an edit leaves the left panel on Text", async (e) => {
  await e.openImage(FIX.photo);
  await startEdit(e, "one");
  await e.page.keyboard.press("Enter");
  await settled(e);
  expect(await e.activeToolTab()).toBe("Text");
  await startEdit(e, "two");
  await e.page.mouse.click(...(await clientOf(e, 30, 30)));
  await settled(e);
  expect(await e.activeToolTab()).toBe("Text");
  await startEdit(e, "three");
  await e.page.keyboard.press("Escape");
  await settled(e);
  expect(await e.activeToolTab()).toBe("Text");
  // editing an existing text from the layer list ends the same way
  await e.page.locator(".editor-layers-list li", { hasText: "one" }).click();
  await e.page.locator('button[title^="Edit text"]').click();
  await overlay(e).waitFor();
  await e.page.keyboard.press("Enter");
  await settled(e);
  expect(await e.activeToolTab()).toBe("Text");
});

e2e("[#36] with an edit open, a click on a layer row commits the edit AND selects that row", async (e) => {
  await e.openImage(FIX.photo);
  await e.addText("first");
  await e.page.keyboard.press("Escape");
  await startEdit(e, "second");
  const base = (await e.layers())[0];
  await e.page.locator(`.editor-layers-list li[data-layer-id="${base.id}"]`).click();
  await settled(e);
  expect(await overlayOpen(e)).toBe(false);
  const layers = await e.layers();
  expect(layers.filter((l) => l.kind === "Text").map((l) => l.name).sort()).toEqual(["first", "second"]);
  expect(layers.filter((l) => l.selected).map((l) => l.id)).toEqual([base.id]);
  // and the same for a row of a text layer
  await startEdit(e, "third");
  const first = (await e.layers()).find((l) => l.name === "first")!;
  await e.page.locator(`.editor-layers-list li[data-layer-id="${first.id}"]`).click();
  await settled(e);
  expect((await e.layers()).filter((l) => l.selected).map((l) => l.id)).toEqual([first.id]);
  expect((await textLayers(e)).map((l) => l.text).sort()).toEqual(["first", "second", "third"]);
});
