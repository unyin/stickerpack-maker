// Checklist "Text tab, no edit open" (27-29) and "Text edits" (30-36, the SPM-87 rules).
// It also owns the Effects category's colour rows (13b-13c) and the Text tab's font list at the
// window floor (27b): those rows are the same swatch-and-eyedropper pair the Text tab mounts, and
// the popup that must clear the panel is the Text tab's own (SPM-107).
import { expect } from "bun:test";
import { e2e } from "./harness/test";
import { FIX, LEFT_TOOLS_CLIP_HEIGHT, type Ed } from "./harness/editor";

const overlay = (e: Ed) => e.page.locator("textarea.editor-text-edit");
const overlayOpen = async (e: Ed) => (await overlay(e).count()) === 1;
const nextStyle = (e: Ed) => e.page.evaluate(() => JSON.parse(JSON.stringify((globalThis as any).__spmController.nextStyle)));
const textLayers = async (e: Ed) => (await e.sessionDoc()).layers.filter((l) => l.kind === "text");
const colour = (e: Ed, label: string) => e.field(label);

/** Add text (Text tab), type `text`, leave the overlay open. */
async function startEdit(e: Ed, text = "abcd"): Promise<void> {
  await e.toolTab("Text");
  await e.page.locator('button[data-tooltip^="Add text"]').click();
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
  const font = e.fontPicker.input;
  await font.click();
  const list = e.fontPicker.popup;
  await list.waitFor({ state: "visible" });
  const options = (await e.fontPicker.options.allTextContents()).map((t) => t.trim());
  expect(options).toEqual(expect.arrayContaining(["Arial", "Georgia", "Courier New"]));
  await e.fontPicker.options.filter({ hasText: "Georgia" }).first().click();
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
    await e.page.keyboard.press("ControlOrMeta+a");
    await e.page.keyboard.type("1");
    await e.page.keyboard.type("2");
    expect(await read(), `${label}: nothing committed while typing`).toBe(start);
    await field.press("Enter");
    expect(await read(), `${label}: Enter commits`).toBe(12);
    expect(await field.inputValue()).toBe("12");
    // leaving the field commits too
    await field.click();
    await e.page.keyboard.press("ControlOrMeta+a");
    await e.page.keyboard.type("17");
    expect(await read()).toBe(12);
    await e.page.locator(".editor-tool-section:not([hidden]) .editor-tool-section-title").click();
    await e.settle(100);
    expect(await read(), `${label}: leaving commits`).toBe(17);
    // invalid is refused with its reason and the value stays
    await field.click();
    await e.page.keyboard.press("ControlOrMeta+a");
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

// SPM-107 (T7): the title used to promise both eyedroppers, which this body never presses (their picks are
// [#30b]'s). It now names the five controls it does drive, and [#30b] names the picks.
e2e("[#30] with an edit open: font, font size, text colour, outline width and outline colour restyle the edit live (a refused entry reverts to the pending value); the edit stays open, focus returns to the textarea and nothing reaches the document until it ends", async (e) => {
  await e.openImage(FIX.square);
  await startEdit(e, "style");
  const style = () => overlay(e).evaluate((a: HTMLTextAreaElement) => ({ font: a.style.fontFamily, size: a.style.fontSize, color: a.style.color }));
  const stays = async (what: string) => {
    expect(await overlayOpen(e), `${what}: edit stays open`).toBe(true);
    expect(await activeIsOverlay(e), `${what}: focus back in the textarea`).toBe(true);
  };
  // font
  await e.fontPicker.input.click();
  await e.fontPicker.options.filter({ hasText: "Courier New" }).first().click();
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
e2e("[#30b] both eyedroppers: a fully transparent spot refuses and the pick stays; a sample restyles the live edit with the textarea focused and the caret kept, and the picks land with the typed text when the edit commits", async (e) => {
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
  { name: "Add text", end: async (e) => void (await e.page.locator('button[data-tooltip^="Add text"]').click()), reopens: true },
  {
    name: "Edit text",
    setup: async (e) => {
      await e.addText("other"); // committed and selected, so Edit text is enabled during the next edit
    },
    end: async (e) => void (await e.page.locator('button[data-tooltip^="Edit text"]').click()),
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
  expect(await e.page.evaluate(() => (document.activeElement as HTMLElement)?.textContent?.trim())).toMatch(/^(Add|Edit) text$/); // a disabled button stays in the Tab order (it shows its tooltip)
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
  await e.page.locator('button[data-tooltip^="Edit text"]').click();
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

// ---- The Effects category's colour rows (SPM-107 G11; checklist 13b-13c) ----
// EffectControls.tsx's ColorRow: Outline's and Glow's colour swatch with the eyedropper beside it. They are
// checked here because this package owns this file; the row is the Text tab's pair's sibling (the same
// imperative eyedropper island, the same "a pick lands exactly as typing the hex would"), so they sit together.
const effectRow = (e: Ed, block: "Outline settings" | "Glow settings") => {
  const root = e.page.locator(`[role=group][aria-label="${block}"]`);
  return { swatch: root.locator("input[type=color]"), dropper: root.locator("button.editor-eyedropper") };
};
/** The effect the last editor_apply_effect request carried (the preview and Apply send the same one). */
const lastEffect = async (e: Ed) => ((await e.metas("editor_apply_effect")).at(-1) as any)?.effect;
/** Every colour an editor_apply_effect request has asked for so far, oldest first. */
const effectColours = async (e: Ed) => (await e.metas("editor_apply_effect")).map((m: any) => m.effect?.color);
const clickApply = async (e: Ed) => {
  await e.page.locator('.editor-effect-actions button:has-text("Apply")').click();
  await e.settle(400);
};
/**
 * What an effect added around the picture, read from the baked layer: the band of columns left of the picture
 * (only the effect paints there), how many of its pixels carry any paint, and their alpha-weighted mean RGB.
 * Weighting by alpha is what makes the mean the row's colour: every painted pixel of the band is a blend of that
 * one colour, and only the faintest edge pixels (alpha 1-3, where canvas rounding distorts the un-premultiplied
 * value) would pull an unweighted mean.
 */
const padBand = (e: Ed, index: number, pictureWidth: number): Promise<{ n: number; r: number; g: number; b: number }> =>
  e.page.evaluate(
    ([i, pw]) => {
      const img = (globalThis as any).__spmController.session.doc.layers[i].image as {
        width: number;
        height: number;
        pixels: Uint8ClampedArray;
      };
      const pad = Math.round((img.width - pw) / 2);
      let n = 0, weight = 0, r = 0, g = 0, b = 0;
      for (let y = 0; y < img.height; y++) {
        for (let x = 0; x < pad; x++) {
          const o = (y * img.width + x) * 4;
          const a = img.pixels[o + 3]!;
          if (a === 0) continue;
          n++;
          weight += a;
          r += a * img.pixels[o]!;
          g += a * img.pixels[o + 1]!;
          b += a * img.pixels[o + 2]!;
        }
      }
      return weight === 0
        ? { n, r: -1, g: -1, b: -1 }
        : { n, r: Math.round(r / weight), g: Math.round(g / weight), b: Math.round(b / weight) };
    },
    [index, pictureWidth] as const,
  );
/** How many of a layer image's opaque pixels carry exactly `hex`. */
const pixelsOf = (e: Ed, index: number, hex: string): Promise<number> =>
  e.page.evaluate(
    ([i, h]) => {
      const img = (globalThis as any).__spmController.session.doc.layers[i].image as { pixels: Uint8ClampedArray };
      const v = parseInt(h.slice(1), 16);
      const want = [(v >> 16) & 255, (v >> 8) & 255, v & 255];
      let n = 0;
      for (let o = 0; o < img.pixels.length; o += 4) {
        if (img.pixels[o + 3] === 0) continue;
        if (img.pixels[o] === want[0] && img.pixels[o + 1] === want[1] && img.pixels[o + 2] === want[2]) n++;
      }
      return n;
    },
    [index, hex] as const,
  );
/** The band's mean RGB is the wanted colour, within `tol` (canvas rounding, the glow's soft edge). */
const meanIs = (band: { r: number; g: number; b: number }, want: readonly [number, number, number], tol: number) =>
  Math.abs(band.r - want[0]) <= tol && Math.abs(band.g - want[1]) <= tol && Math.abs(band.b - want[2]) <= tol;

e2e("[#13b] Outline's colour row: the typed hex reaches the live preview's request and gives up the focus; Apply bakes exactly that colour into the layer's pixels", async (e) => {
  await e.openImage(FIX.square); // quadrants #e53935 / #43a047 / #1e88e5 / #fdd835 with a black dot in the middle
  await e.page.locator(".editor-layers-list li").first().click();
  await e.toolTab("Effects");
  await e.tool("Outline").click();
  const row = effectRow(e, "Outline settings");
  expect(await row.swatch.inputValue(), "the row shows Outline's default colour").toBe("#ffffff");
  await e.idle();
  expect((await lastEffect(e)).color, "the first preview asks for the colour the row shows").toBe("#ffffff");
  const before = (await e.sessionDoc()).layers[0];
  // a typed hex recolours the preview at once, and the swatch gives up focus so the Editor's shortcuts work
  await row.swatch.fill("#00ff00");
  await e.idle();
  expect(await effectColours(e), "the requests are the default colour, then the typed one").toContain("#00ff00");
  expect((await lastEffect(e)), "the preview asks for the typed colour").toMatchObject({ kind: "outline", color: "#00ff00", width: 8 });
  expect(await e.page.evaluate(() => document.activeElement?.tagName), "the swatch gives up the focus").not.toBe("INPUT");
  // Apply bakes the previewed colour: the ring around the picture is that colour, the picture keeps its own
  await clickApply(e);
  const after = (await e.sessionDoc()).layers[0];
  expect(after.w, "the outline grew the layer").toBeGreaterThan(before.w);
  const ring = await padBand(e, 0, before.w);
  expect(ring.n, "the baked ring is a band of pixels, not a stray one").toBeGreaterThan(1000);
  expect(meanIs(ring, [0, 255, 0], 2), `the baked ring is #00ff00, got rgb(${ring.r},${ring.g},${ring.b})`).toBe(true);
  expect(await pixelsOf(e, 0, "#e53935"), "the picture's own red is untouched").toBeGreaterThan(5000);
  expect(await pixelsOf(e, 0, "#ffffff"), "no white ring was baked").toBe(0);
  expect((await e.actions()).at(-1), "one undo step names the effect").toBe("Outline");
  expect(await e.tool("Outline").getAttribute("aria-pressed"), "Apply returns to Move").toBe("false");
});

e2e("[#13d] while the Editor is busy both effect colour rows (swatch and eyedropper, Outline and Glow) are disabled, and they come back when the work ends", async (e) => {
  await e.openImage(FIX.square);
  await e.page.locator(".editor-layers-list li").first().click();
  await e.toolTab("Effects");
  await e.tool("Outline").click();
  const rows = [effectRow(e, "Outline settings"), effectRow(e, "Glow settings")];
  const states = async () => Promise.all(rows.flatMap((r) => [r.swatch.isDisabled(), r.dropper.isDisabled()]));
  expect(await states(), "idle: every swatch and eyedropper is enabled").toEqual([false, false, false, false]);
  // Busy on purpose: Add image as layer… with its import held in the fake.
  await e.backend((b) => b.hold("editor_import_image"));
  await e.answerDialog(FIX.small);
  await e.page.locator("button.editor-cell-add").click();
  await e.page.waitForFunction(() => document.querySelector("button.editor-cell-add")?.getAttribute("aria-disabled") === "true");
  expect(await e.until(states, (s) => s.every(Boolean)), "busy: every swatch and eyedropper is disabled").toEqual([true, true, true, true]);
  await e.backend((b) => b.release("editor_import_image"));
  await e.page.waitForFunction(() => document.querySelectorAll(".editor-layers-list li").length === 2);
  expect(await e.until(states, (s) => !s.some(Boolean)), "the work done: all enabled again").toEqual([false, false, false, false]);
});

e2e("[#13c] both effect eyedroppers: a fully transparent spot refuses and the pick stays, a sample recolours the live preview to the canvas colour, and Apply bakes it (Outline and Glow)", async (e) => {
  await e.openImage(FIX.square);
  await e.page.locator(".editor-layers-list li").first().click();
  await e.toolTab("Effects");
  await e.tool("Outline").click();
  const outline = effectRow(e, "Outline settings");
  // a spot outside the picture is fully transparent: refused, nothing changes, and the pick stays for another try
  await outline.dropper.click();
  await e.clickDoc(-15, -15);
  await e.idle();
  expect(await e.say(), "the transparent spot refuses with its reason").toBe("Nothing to pick there: that spot is fully transparent.");
  expect(await outline.swatch.inputValue(), "the refusal left the row alone").toBe("#ffffff");
  // the pick is still live, so the next press samples: the top-right quadrant
  await e.clickDoc(400, 100);
  await e.idle();
  expect(await outline.swatch.inputValue(), "the sample landed in the swatch").toBe("#43a047");
  expect((await lastEffect(e)).color, "the preview asks for the sampled colour").toBe("#43a047");
  const picture = (await e.sessionDoc()).layers[0].w;
  await clickApply(e);
  const ring = await padBand(e, 0, picture);
  expect(ring.n, "the baked ring is a band of pixels").toBeGreaterThan(1000);
  expect(meanIs(ring, [67, 160, 71], 2), `the baked ring is #43a047, got rgb(${ring.r},${ring.g},${ring.b})`).toBe(true);
  // Glow's row carries the same eyedropper: the bottom-left quadrant recolours its preview
  await e.page.locator(".editor-layers-list li").first().click();
  await e.toolTab("Effects");
  await e.tool("Glow").click();
  const glow = effectRow(e, "Glow settings");
  expect(await glow.swatch.inputValue(), "the row shows Glow's default colour").toBe("#ffeb3b");
  await glow.dropper.click();
  await e.clickDoc(100, 400);
  await e.idle();
  expect(await glow.swatch.inputValue(), "the sample landed in Glow's swatch").toBe("#1e88e5");
  expect((await lastEffect(e)).color, "the glow's preview asks for the sampled colour").toBe("#1e88e5");
  const glowPicture = (await e.sessionDoc()).layers[0].w;
  await clickApply(e);
  const halo = await padBand(e, 0, glowPicture);
  expect(halo.n, "the baked glow holds pixels in its band").toBeGreaterThan(1000);
  expect(meanIs(halo, [30, 136, 229], 4), `the baked glow is #1e88e5, got rgb(${halo.r},${halo.g},${halo.b})`).toBe(true);
});

// ---- The Text tab's font list at the window floor (SPM-107 G14; round-1 G9) ----
const FONT_TOOLS_BODY = ".editor-tools-body:has([data-picker=font])";

/**
 * The open font list against the window and against what is really painted there. Overflow-ancestor rectangles
 * prove nothing (an absolute popup whose containing block lies outside the scrolling panel body legitimately
 * leaves that body's box), so the proof is geometric and by hit test: the popup's rectangle against the four
 * window edges, and `elementFromPoint` at points just inside the list's left and right edges (top, middle and
 * bottom of the list) — each must land in the popup, not on the panel body or the canvas that would cover a
 * clipped part.
 */
const popupReach = (e: Ed): Promise<{ width: number; right: number; bodyRight: number; edges: string[]; misses: string[] }> =>
  e.page.evaluate(() => {
    const popup = document.querySelector("[data-picker-popup=font]") as HTMLElement;
    const list = popup.querySelector("[cmdk-list]") as HTMLElement;
    const r = popup.getBoundingClientRect();
    // the left panel's body (the right panel's body shares the class)
    const body = (document.querySelector(".editor-tools .editor-tools-body") ?? document.querySelector(".editor-tools-body")) as HTMLElement;
    const bodyRight = body.getBoundingClientRect().right;
    const edges: string[] = [];
    const over = (what: string, amount: number): void => {
      if (amount > 1) edges.push(`${what} by ${Math.round(amount * 10) / 10}px`);
    };
    over("the right edge of the window cuts", r.right - innerWidth);
    over("the bottom edge of the window cuts", r.bottom - innerHeight);
    over("the left edge of the window cuts", -r.left);
    over("the top edge of the window cuts", -r.top);
    const l = list.getBoundingClientRect();
    const misses: string[] = [];
    // 8px in from the sides keeps clear of the list's scrollbar and the popup's border radius
    for (const [side, x] of [["left", l.left + 8], ["right", l.right - 24]] as const) {
      for (const [where, y] of [["top", l.top + 4], ["middle", (l.top + l.bottom) / 2], ["bottom", l.bottom - 4]] as const) {
        const hit = document.elementFromPoint(x, y);
        if (hit === null || !popup.contains(hit)) {
          misses.push(`${where} ${side} (${Math.round(x)},${Math.round(y)}) hits ${hit === null ? "nothing" : hit.tagName.toLowerCase() + "." + String(hit.className).trim().split(/\s+/).join(".")}`);
        }
      }
    }
    return { width: r.width, right: r.right, bodyRight, edges, misses };
  });

// Owner rule 2026-12-02 (SPEC §6 Layout, SPM-95): a shrunken window may not clip a panel's contents. The font
// list is a 300px popup that deliberately overlays the canvas past the 192px panel (long font names readable),
// and the left panel's body turns into a scroll container once it spills (at the 1100x600 floor too;
// #44, #27c run at 580 on every platform to get a clipped Paste and a Text scroll range). The popup's containing block
// lies outside that body (Picker's font root is unpositioned), so the scroller cannot cut it (SPM-107/G14).
e2e(
  "[#27b] the Text tab at the 1100x600 window floor: the open font list is drawn whole — it ends inside the window, every part of it is hit, and its last option takes the click",
  async (e) => {
    await e.openImage(FIX.photo);
    await e.toolTab("Text");
    // the clipping this test guards against exists only in the panel's scroll mode: prove the mode is on
    const body = e.page.locator(FONT_TOOLS_BODY);
    expect(await body.getAttribute("data-scroll"), "the panel body is in its scroll mode").toBe("1");
    await e.fontPicker.input.click();
    const list = e.fontPicker.popup;
    await list.waitFor({ state: "visible" });
    await e.settle(150);
    const m = await popupReach(e);
    // the design the owner approved: a 300px list overhanging the 192px panel over the canvas
    expect(Math.round(m.width), "the list keeps its 300px overlay width").toBe(300);
    expect(m.right, "the list overhangs the panel's body, as designed").toBeGreaterThan(m.bodyRight);
    expect(m.edges, `the open font list hangs past the window: ${JSON.stringify(m.edges)}`).toEqual([]);
    expect(m.misses, `the open font list is clipped: its edges are covered: ${JSON.stringify(m.misses)}`).toEqual([]);
    // and every option is reachable: the last one takes its click and lands in the field
    const last = e.fontPicker.options.last();
    await last.scrollIntoViewIfNeeded();
    const name = (await last.innerText()).trim();
    await last.click();
    expect(await e.fontPicker.input.inputValue(), "the last option was picked").toBe(name);
  },
  { viewport: { width: 1100, height: 600 } },
);

e2e(
  "[#27c] the Text tab at a height where the Text body has room to scroll (1100x580 on every platform; the 600 floor leaves Text no scroll range on macOS): a wheel on the panel body closes the open font list, which cannot follow its field as the body scrolls",
  async (e) => {
    await e.openImage(FIX.photo);
    await e.toolTab("Text");
    const body = e.page.locator(FONT_TOOLS_BODY);
    expect(await body.getAttribute("data-scroll"), "the panel body is in its scroll mode").toBe("1");
    await e.fontPicker.input.click();
    const list = e.fontPicker.popup;
    await list.waitFor({ state: "visible" });
    const fieldTop = async () => (await e.fontPicker.input.boundingBox())!.y;
    const before = await fieldTop();
    // focusing the field scrolled it into view, to the body's bottom: the owner wheels back up, over the
    // body's top edge, clear of the list that hangs below the field
    expect(await body.evaluate((b) => b.scrollTop), "the body has room to scroll back up").toBeGreaterThan(0);
    const box = (await body.boundingBox())!;
    await e.page.mouse.move(box.x + box.width / 2, box.y + 6);
    await e.page.mouse.wheel(0, -120);
    const moved = await e.until(fieldTop, (y) => y !== before);
    expect(moved, "the body scrolled: the field moved down").toBeGreaterThan(before);
    expect(await e.until(() => list.isHidden(), (h) => h), "the open list closed with the scroll").toBe(true);
    expect(await e.fontPicker.options.count(), "no option is left on screen").toBe(0);
  },
  { viewport: { width: 1100, height: LEFT_TOOLS_CLIP_HEIGHT } },
);

// The other side of #27c: only a scroll that moves the field closes the list. Wheeling inside the list scrolls the
// list itself (a scroll event the close-on-scroll listener also sees), and the list must stay open (SPM-107/G14).
e2e(
  "[#27d] the Text tab at the 1100x600 window floor: the open font list is sorted; a wheel inside scrolls it and keeps it open without moving the field",
  async (e) => {
    await e.openImage(FIX.photo);
    await e.toolTab("Text");
    const body = e.page.locator(FONT_TOOLS_BODY);
    expect(await body.getAttribute("data-scroll"), "the panel body is in its scroll mode").toBe("1");
    await e.fontPicker.input.click();
    const list = e.fontPicker.popup;
    await list.waitFor({ state: "visible" });
    await e.settle(150);
    const families = (await e.fontPicker.options.allTextContents()).map((text) => text.trim().toLowerCase());
    expect(families, "the picker lists installed families in case-insensitive name order").toEqual([...families].sort());
    const scroller = list.locator("[cmdk-list]");
    const top = () => scroller.evaluate((l) => l.scrollTop);
    expect(await scroller.evaluate((l) => l.scrollHeight > l.clientHeight), "the list has more fonts than it shows").toBe(true);
    expect(await top(), "the list starts at its top").toBe(0);
    const fieldBefore = (await e.fontPicker.input.boundingBox())!;
    const box = (await scroller.boundingBox())!;
    await e.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await e.page.mouse.wheel(0, 120);
    // a closed list reads scrollTop 0 too: wait for either outcome, then tell them apart
    const after = await e.until(async () => ({ top: await top(), open: await list.isVisible() }), (a) => a.top > 0 || !a.open);
    expect(after.open, "the list is still open after scrolling inside it").toBe(true);
    expect(after.top, "the wheel scrolled the list").toBeGreaterThan(0);
    await e.settle(200);
    const fieldAfter = (await e.fontPicker.input.boundingBox())!;
    expect({ x: fieldAfter.x, y: fieldAfter.y }, "the field did not move").toEqual({ x: fieldBefore.x, y: fieldBefore.y });
    expect(await list.isVisible(), "the list is still open once the scroll has settled").toBe(true);
    expect(await e.fontPicker.options.count(), "its options are still on screen").toBeGreaterThan(0);
  },
  { viewport: { width: 1100, height: 600 }, query: "?fonts=30" },
);
