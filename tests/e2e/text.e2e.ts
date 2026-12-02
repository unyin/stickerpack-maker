// Checklist "Text tab, no edit open" (27-29) and "Text edits" (30-36, the SPM-87 rules).
import { expect } from "bun:test";
import { e2e } from "./harness/test";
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
  expect(await e.field("Font size").inputValue()).toBe("90");
  expect(await colour(e, "Text colour").inputValue()).toBe("#ff0000");
  expect(await e.field("Text outline width").inputValue()).toBe("6");
  expect(await colour(e, "Text outline colour").inputValue()).toBe("#00ff00");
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
    expect(await field.inputValue()).toBe("12");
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
    expect(await field.inputValue(), `${label}: a refused entry reverts to the current value (SPM-91)`).toBe("17");
    // refused on blur reverts too; empty counts as refused
    await field.fill(key === "fontSize" ? "0" : "-3");
    await e.page.locator(".editor-tool-section:not([hidden]) .editor-tool-section-title").click();
    await e.settle(100);
    expect(await field.inputValue(), `${label}: refused on blur reverts`).toBe("17");
    await field.click();
    await field.fill("");
    await field.press("Enter");
    expect(await field.inputValue(), `${label}: empty reverts`).toBe("17");
    expect(await read()).toBe(17);
    await field.fill(key === "fontSize" ? "5000" : "500");
    await field.press("Enter");
    expect(await e.say(), `${label}: the exact refusal`).toBe(
      key === "fontSize"
        ? "The font size must be a whole number of pixels from 1 to 1000."
        : "The outline width must be a whole number of pixels from 0 to 100 (0 for no outline).",
    );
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
  // a refused size mid-edit reverts to the edit's pending value, keeps the edit open and shows the message
  await e.field("Font size").fill("30");
  await e.field("Font size").press("Enter");
  await stays("size 30");
  await e.field("Font size").fill("5000");
  await e.field("Font size").press("Enter");
  expect(await e.field("Font size").inputValue(), "refused size reverts to the pending value").toBe("30");
  expect(await overlayOpen(e), "refused size: edit stays open").toBe(true);
  expect(await e.say()).toBe("The font size must be a whole number of pixels from 1 to 1000.");
  await e.field("Font size").fill("120");
  await e.field("Font size").press("Enter");
  await stays("size back to 120");
  // colour
  await colour(e, "Text colour").fill("#0000ff");
  await stays("colour");
  expect((await style()).color).toBe("rgb(0, 0, 255)");
  // outline width then outline colour (the committed render is where the outline shows)
  await e.field("Text outline width").fill("5");
  await e.field("Text outline width").press("Enter");
  await stays("outline width");
  const pending = () => e.page.evaluate(() => JSON.parse(JSON.stringify((globalThis as any).__spmController.editStyle)));
  expect((await pending()).outline, "outline width is live in the pending style").toMatchObject({ width: 5 });
  expect(await e.field("Text outline width").inputValue()).toBe("5");
  await e.field("Text outline width").fill("500");
  await e.field("Text outline width").press("Enter");
  expect(await e.field("Text outline width").inputValue(), "refused width reverts to the pending value").toBe("5");
  expect(await overlayOpen(e), "refused width: edit stays open").toBe(true);
  expect(await e.say()).toBe("The outline width must be a whole number of pixels from 0 to 100 (0 for no outline).");
  await colour(e, "Text outline colour").fill("#ff00ff");
  await stays("outline colour");
  expect((await pending()).outline, "outline colour is live in the pending style").toMatchObject({ width: 5, color: "#ff00ff" });
  expect(await colour(e, "Text outline colour").inputValue()).toBe("#ff00ff");
  expect(await overlay(e).inputValue()).toBe("style");
  // nothing reached the document until the edit ends
  expect((await textLayers(e)).length).toBe(0);
  await e.page.keyboard.press("Enter");
  await settled(e);
  const t = (await textLayers(e))[0];
  expect(t).toMatchObject({ text: "style", fontSize: 120, color: "#0000ff", fontFamily: "Courier New" });
  expect(t.outline).toMatchObject({ width: 5, color: "#ff00ff" });
});

// SPM-90: a canvas colour pick keeps an open edit open (the mousedown's own focus step is cancelled).
e2e("[#30b] both eyedroppers keep the edit open, restyle it and give focus back to the textarea with the caret kept", async (e) => {
  await e.openImage(FIX.square);
  await startEdit(e, "style");
  await e.page.keyboard.press("ArrowLeft");
  await e.page.keyboard.press("ArrowLeft");
  const caret = () => overlay(e).evaluate((a: HTMLTextAreaElement) => [a.selectionStart, a.selectionEnd]);
  expect(await caret()).toEqual([3, 3]);
  // the square fixture's quadrants: (100,100) and (400,400) hold different colours
  const picked: string[] = [];
  // a click outside the image is a fully transparent spot: refused, the edit stays open and the pick stays
  await e.page.locator('.editor-field:has(.editor-cap:text("Text colour")) button.editor-eyedropper').click();
  await e.clickDoc(-15, -15);
  await e.idle();
  expect(await e.say(), "a transparent spot refuses with its reason").toContain("Nothing to pick there");
  expect(await overlayOpen(e), "refused pick: edit stays open").toBe(true);
  // the pick stayed: a click on the image applies the colour with no second eyedropper press
  const textColour = e.page.locator('.editor-field:has(.editor-cap:text("Text colour")) input[type=color]');
  expect(await textColour.inputValue()).toBe("#000000");
  await e.clickDoc(100, 100);
  await e.idle();
  expect(await textColour.inputValue(), "the still-active pick applied the colour").not.toBe("#000000");
  expect(await overlayOpen(e), "edit still open after the pick").toBe(true);
  expect(await activeIsOverlay(e), "focus back in the textarea").toBe(true);
  for (const [cap, at] of [["Text colour", [100, 100]], ["Outline colour", [400, 400]]] as const) {
    if (cap === "Outline colour") await e.field("Text outline width").fill("6"), await e.field("Text outline width").press("Enter");
    await e.page.locator(`.editor-field:has(.editor-cap:text("${cap}")) button.editor-eyedropper`).click();
    await e.clickDoc(...at);
    await e.idle();
    expect(await overlayOpen(e), `${cap} eyedropper: edit stays open`).toBe(true);
    expect(await activeIsOverlay(e), `${cap} eyedropper: focus back in the textarea`).toBe(true);
    expect(await caret(), `${cap} eyedropper: caret kept`).toEqual([3, 3]);
    picked.push(await e.page.locator(`.editor-field:has(.editor-cap:text("${cap}")) input[type=color]`).inputValue());
  }
  expect(picked[0], "the two quadrants gave different colours").not.toBe(picked[1]);
  // typing continues in the same edit, which commits with both picks as ONE step
  await e.page.keyboard.type("!");
  await e.page.keyboard.press("Enter");
  await settled(e);
  const t = (await textLayers(e))[0];
  expect(t).toMatchObject({ text: "sty!le", color: picked[0] });
  expect(t.outline).toMatchObject({ color: picked[1] });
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
    await e.idle();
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

interface Ender {
  name: string;
  end: (e: Ed) => Promise<void>;
  /** Run before the edit starts (a text layer to select, say). */
  setup?: (e: Ed) => Promise<void>;
  /** The press starts a new edit of its own (Add text, Edit text): Esc closes it again. */
  reopens?: boolean;
  /** Document rows the pressed control adds besides the text itself. */
  extraRows?: number;
}

// The left panel's tool buttons (Move, Rectangle, ...) are hidden while the Text tab shows, and an edit can only
// run with the Text tab up (Add text / Edit text live there), so no tool button can be pressed mid-edit: clicking
// the Select tab first is the "another tab" case. The toolbar's sizing tools ARE visible, so Fit in 512 stands for
// "a tool button" here; it adds its own document row.
const ENDERS: Ender[] = [
  { name: "Enter", end: async (e) => void (await e.page.keyboard.press("Enter")) },
  { name: "a press on the canvas", end: async (e) => void (await e.page.mouse.click(...(await clientOf(e, 30, 30)))) },
  { name: "a toolbar tool button (Fit in 512)", end: async (e) => void (await e.btn("Fit in 512").click()), extraRows: 1 },
  { name: "another tab", end: async (e) => void (await e.page.locator("#editor-tool-tab-paint").click()) },
  { name: "the layer list", end: async (e) => void (await e.page.locator(".editor-layers-list li").first().click()) },
  { name: "a layer-action button", end: async (e) => void (await e.page.locator("button.editor-cell-add").click()) },
  { name: "an empty spot of the right panel", end: async (e) => { const b = (await e.page.locator(".editor-layers .editor-hint").first().boundingBox())!; await e.page.mouse.click(b.x + 4, b.y + b.height - 1); } },
  { name: "Add text", end: async (e) => void (await e.page.locator('button[title^="Add text"]').click()), reopens: true },
  {
    name: "Edit text",
    setup: async (e) => {
      await e.addText("other"); // committed and selected, so Edit text is enabled during the next edit
    },
    end: async (e) => void (await e.page.locator('button[title^="Edit text"]').click()),
    reopens: true,
  },
];

async function clientOf(e: Ed, dx: number, dy: number): Promise<[number, number]> {
  const p = await e.toClient(dx, dy);
  return [p.x, p.y];
}

for (const { name, end, setup, reopens, extraRows } of ENDERS) {
  e2e(`[#32] ${name} ends the edit as ONE undo step (text + style)`, async (e) => {
    await e.openImage(FIX.photo);
    await e.answerDialog(null); // the layer-action button's picker answers cancel
    await setup?.(e);
    const others = (await textLayers(e)).length;
    await startEdit(e, "once");
    await colour(e, "Text colour").fill("#ff0000"); // a style change mid-edit
    await e.field("Font size").fill("80");
    await e.field("Font size").press("Enter");
    const actionsBefore = (await e.actions()).length;
    await end(e);
    await settled(e);
    if (reopens) {
      // the press commits the first edit and starts a fresh one; close that one without a trace
      expect(await overlayOpen(e)).toBe(true);
      await e.page.keyboard.press("Escape");
      await settled(e);
    }
    expect(await overlayOpen(e), "the edit ended").toBe(false);
    const texts = await textLayers(e);
    expect(texts.length, "the text layer(s)").toBe(others + 1);
    expect(texts.filter((t) => t.text === "once")).toHaveLength(1);
    expect(texts.find((t) => t.text === "once")).toMatchObject({ color: "#ff0000", fontSize: 80 });
    const rows = await e.actions();
    const fresh = rows.slice(actionsBefore);
    expect(fresh, `rows after the commit: ${JSON.stringify(fresh)}`).toHaveLength(1 + (extraRows ?? 0));
    expect(fresh[0], "the one row is the text's").toMatch(/text/i);
    // ONE undo step takes the text and its style back (an extra row, if any, is undone first)
    for (let i = 0; i < (extraRows ?? 0); i++) {
      await e.btn("Undo").click();
      await e.settle(80);
    }
    expect((await textLayers(e)).filter((t) => t.text === "once"), "the text is still there before its own step is undone").toHaveLength(1);
    await e.btn("Undo").click();
    await e.settle(120);
    expect((await textLayers(e)).filter((t) => t.text === "once"), "ONE undo took back the text with its style").toHaveLength(0);
    expect((await textLayers(e)).length).toBe(others);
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
  await e.idle();
  expect(await overlayOpen(e), "Tab within the cluster keeps the edit").toBe(true);
  await e.page.keyboard.press("Shift+Tab"); // the Add text button: outside the cluster
  await e.settle(250);
  expect(await e.page.evaluate(() => (document.activeElement as HTMLElement)?.textContent?.trim())).toBe("Add text");
  expect(await overlayOpen(e), "Tab to a button outside the cluster commits").toBe(false);
  expect((await textLayers(e))[0]).toMatchObject({ text: "tabbed" });
});

// Owner 2026-12-02 (checked on Windows): a right-click on the canvas ends the edit like any press elsewhere;
// a right-click on the edit field itself keeps it open.
e2e("[#34b] a right-click on the canvas ends the edit; a right-click on the text box keeps it open", async (e) => {
  await e.openImage(FIX.photo);
  await startEdit(e, "tabbed");
  await overlay(e).click({ button: "right" });
  await e.idle();
  expect(await overlayOpen(e), "right-click on the textarea keeps the edit open").toBe(true);
  expect(await activeIsOverlay(e), "and its focus").toBe(true);
  await e.page.mouse.click(...(await clientOf(e, 40, 40)), { button: "right" });
  await e.idle();
  expect(await overlayOpen(e), "right-click on the canvas commits").toBe(false);
  expect((await textLayers(e))[0]).toMatchObject({ text: "tabbed" });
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
