// Checklist "Toolbar, tools panel, status strip" (items 10-18).
import { expect } from "bun:test";
import { e2e } from "./harness/test";
import { FIX, type Ed } from "./harness/editor";

const TOOL_TAB_OF: Record<string, string> = { Move: "Select", Rectangle: "Select", Lasso: "Select", Wand: "Select", Erase: "Paint", Restore: "Paint", Warp: "Paint", Outline: "Effects", Glow: "Effects" };

e2e("[#10b] an enabled control shows its SPEC §2 tooltip (Name (Shortcut) — description) in the styled Tooltip, not the native title; a disabled one (Undo) falls back to its contract text", async (e) => {
  await e.openImage(FIX.photo);
  const undo = e.btn("Undo");
  const fit = e.btn("Fit in 512");
  for (const [loc, stem] of [[fit, "Fit in 512"], [e.tool("Move"), "Move"]] as const) {
    const text = await e.hoverTip(loc);
    expect(text, `${stem}: the popup carries the control's contract text`).toBe(await e.title(loc));
    expect(text, `${stem}: Name — description`).toMatch(/^.+ — .+/);
    expect(await loc.getAttribute("title"), `${stem}: no native title while enabled`).toBeNull();
  }
  expect(await e.title(undo)).toMatch(/^Undo \(Ctrl\+Z\) — /);
});

e2e("[#10c] a tooltip stays open while hovered and its popup takes the pointer: clicking the popup dismisses it without reaching the control beneath, clicking the trigger closes it, and moving off both closes it", async (e) => {
  await e.openImage(FIX.photo);
  const move = e.tool("Move");
  const rect = e.tool("Rectangle");
  const lasso = e.tool("Lasso");
  // The open popup only: a dismissed one lingers a frame carrying data-closed, and .first() can be that one.
  const tip = e.page.locator("[data-slot=tooltip-content][data-open]");
  expect(await move.getAttribute("aria-pressed"), "Move is the active tool to begin with").toBe("true");
  expect(await rect.getAttribute("aria-pressed"), "Rectangle is not the active tool to begin with").toBe("false");

  // Hover a tool that is not active, so its popup hangs over a neighbour that is not active either
  // (in the Select list Move, Rectangle, Lasso sit top to bottom, and a popup opens above its trigger):
  // Lasso's covers Rectangle's button. A click that reached the button beneath would press it — that is
  // what makes the leak observable, a tool press writing nothing to the action trail.
  await e.hoverTip(lasso);
  await e.settle(300);
  expect(await tip.first().evaluate((n) => getComputedStyle(n).pointerEvents), "the popup takes the pointer, so whatever lies under it does not").toBe("auto");
  const popup = (await tip.first().boundingBox())!;
  const under = (await rect.boundingBox())!;
  const over = { left: Math.max(popup.x, under.x), top: Math.max(popup.y, under.y), right: Math.min(popup.x + popup.width, under.x + under.width), bottom: Math.min(popup.y + popup.height, under.y + under.height) };
  expect(over.bottom - over.top, "the popup covers Rectangle's button vertically").toBeGreaterThan(0);
  expect(over.right - over.left, "and horizontally, so the click point lands inside the popup").toBeGreaterThan(0);
  const at = { x: (over.left + over.right) / 2 - popup.x, y: (over.top + over.bottom) / 2 - popup.y };

  // Off both the trigger and the popup: no popup is left hanging over a control.
  await e.page.mouse.move(0, 0);
  await tip.first().waitFor({ state: "hidden", timeout: 5000 });

  // Clicking the popup itself dismisses it, and that click is the popup's own: the hit-target check
  // of this click only passes because the popup takes the pointer, and Rectangle stays unpressed.
  await e.hoverTip(lasso);
  await tip.first().click({ position: at });
  // The pointer rests on the popup still, so no leave is in play here (off both trigger and popup it
  // closes immediately): the popup going away now is the click's own close, the one assert that fails
  // if Tip's onClick lets the popup live. Lasso's popup is named so a neighbour's cannot answer.
  await tip.filter({ hasText: "Lasso (" }).waitFor({ state: "hidden", timeout: 1500 });
  // The covered button sits under the pointer now; parking it keeps a neighbour's tip from opening.
  await e.page.mouse.move(0, 0);
  await tip.first().waitFor({ state: "hidden", timeout: 5000 });
  expect(await rect.getAttribute("aria-pressed"), "the click on the popup never reached Rectangle").toBe("false");
  expect(await move.getAttribute("aria-pressed"), "the active tool is still Move").toBe("true");

  // Clicking the trigger control still closes its own tooltip.
  await e.hoverTip(move);
  await move.click();
  await tip.first().waitFor({ state: "hidden", timeout: 5000 });
});

e2e("[#10] disabled controls carry their reason in the title, never empty (fresh session, sizing, Crop, Cut, text-only targets, Save while busy)", async (e) => {
  await e.openImage(FIX.square);
  // Fresh 512x512 session: Undo/Redo, Fit/Cover/Long side, Resize (empty field), Crop, Cut, Delete, Move up/down, Merge.
  let disabled = await e.disabledButtons();
  const byText = (n: string) => disabled.find((d) => d.text === n)!;
  expect(byText("Undo").title).toBe("Undo (Ctrl+Z) — Nothing to step back to yet");
  expect(byText("Redo").title).toBe("Redo (Ctrl+Y) — Nothing to step forward to yet");
  expect(byText("Fit in 512").title).toBe("Fit in 512 — The image already fills 512×512.");
  expect(byText("Cover 512").title).toBe("Cover 512 — The image already covers 512×512.");
  expect(byText("Long side 512").title).toBe("Long side 512 — The image's longest side is already 512 px.");
  expect(byText("Resize").title).toContain("The longest side must be a whole number of pixels from 1 to 2000");
  expect(byText("Crop to 512×512").title).toBe("Crop to 512×512 — Everything is already inside the 512×512 box.");
  expect(byText("Cut").title).toContain("Cut (Ctrl+X) — ");
  for (const d of disabled) {
    expect(d.title.length, `"${d.text}" has a title`).toBeGreaterThan(0);
    expect(d.title, `"${d.text}" names itself and says why`).toMatch(/ — /);
  }
  // A text layer selected: Remove background (and the raster-only tools) say why.
  await e.addText("Hi");
  await e.page.locator(".editor-layers-list li", { hasText: "Hi" }).click();
  await e.toolTab("Paint");
  disabled = await e.disabledButtons();
  const removeBg = await e.title(e.btn("Remove background"));
  expect(await e.btn("Remove background").isDisabled()).toBe(true);
  expect(removeBg).toMatch(/^Remove background — .+/);
  // Save while busy: hold the next image import and start "Add image as layer…".
  await e.backend((b) => b.hold("editor_import_image"));
  await e.answerDialog(FIX.small);
  await e.page.locator("button.editor-cell-add").click();
  await e.page.waitForFunction(() => (document.querySelector('button[data-tooltip^="Save"]') as HTMLButtonElement)?.disabled);
  disabled = await e.disabledButtons();
  expect(disabled.find((d) => d.text === "Save…")!.title.length).toBeGreaterThan(0);
  for (const d of disabled) expect(d.title.length, `busy: "${d.text}" has a title`).toBeGreaterThan(0);
  expect(await e.btn("Reset view").isDisabled(), "Reset view is disabled while busy").toBe(true);
  await e.backend((b) => b.release("editor_import_image"));
  await e.page.waitForFunction(() => !(document.querySelector('button[data-tooltip^="Save"]') as HTMLButtonElement).disabled);
});

/** What each sizing tool should do for a single image on the 512 canvas (the rule, not the app's function). */
function expectedSizing(w: number, h: number, entered: number | null, kind: "longest" | "shortest") {
  const long = Math.max(w, h), short = Math.min(w, h);
  const side = kind === "longest" ? long : short;
  return {
    fit: long !== 512,
    cover: short !== 512,
    longest: !(long === 512 && w === 512 && h === 512),
    resize: entered !== null && Number.isInteger(entered) && entered >= 1 && entered <= 2000 && entered !== side,
  };
}

e2e("[#11] Fit / Cover / Long side / Resize are enabled exactly when their blocker passes, at odd image sizes", async (e) => {
  const cases: [string, number, number][] = [
    [FIX.photo, 300, 200],
    [FIX.odd, 333, 177],
    [FIX.small, 64, 48],
    [FIX.square, 512, 512],
    [FIX.wide, 512, 300],
    [FIX.big, 1000, 800],
    [FIX.webp, 400, 300],
  ];
  for (const [path, w, h] of cases) {
    if ((await e.layers()).length) {
      await e.btn("Close").click();
      await e.page.waitForSelector(".editor-empty:not([hidden])");
    }
    await e.openImage(path);
    const want = expectedSizing(w, h, null, "longest");
    expect(await e.btn("Fit in 512").isEnabled(), `${w}x${h} Fit`).toBe(want.fit);
    expect(await e.btn("Cover 512").isEnabled(), `${w}x${h} Cover`).toBe(want.cover);
    expect(await e.btn("Long side 512").isEnabled(), `${w}x${h} Long side`).toBe(want.longest);
    expect(await e.btn("Resize").isEnabled(), `${w}x${h} Resize empty`).toBe(false);
    // typed values drive Resize, in both side modes
    for (const [kind, entered] of [["longest", Math.max(w, h)], ["longest", 100], ["shortest", Math.min(w, h)], ["shortest", 100]] as const) {
      await e.page.selectOption('select[aria-label="Long side"], select[data-slot=native-select]', kind);
      const input = e.page.locator("input.editor-side-input[type=number]").first();
      await input.fill(String(entered));
      const w2 = expectedSizing(w, h, entered, kind);
      expect(await e.btn("Resize").isEnabled(), `${w}x${h} ${kind} ${entered} Resize`).toBe(w2.resize);
      await input.fill("");
    }
  }
  // the readout says the same about Fit: using it makes the canvas pass
  await e.btn("Close").click();
  await e.openImage(FIX.odd);
  expect(await e.readout()).toContain("sticker size OK");
});

e2e("[#12] the side-length field: Resize follows the typed value and the typed text is never rewritten", async (e) => {
  await e.openImage(FIX.photo); // 300x200
  const input = e.page.locator("input.editor-side-input[type=number]").first();
  const resize = e.btn("Resize");
  await input.click();
  await e.page.keyboard.type("2");
  expect(await input.inputValue()).toBe("2");
  expect(await resize.isEnabled()).toBe(true);
  await e.page.keyboard.type("5");
  await e.page.keyboard.type("6");
  expect(await input.inputValue()).toBe("256");
  expect(await e.title(resize)).toContain("long side is the entered size");
  // an invalid value disables Resize with its reason; the text stays what was typed
  await input.fill("0");
  expect(await resize.isDisabled()).toBe(true);
  expect(await e.title(resize)).toContain("whole number of pixels from 1 to 2000");
  expect(await input.inputValue()).toBe("0");
  await input.fill("2001");
  expect(await resize.isDisabled()).toBe(true);
  expect(await input.inputValue()).toBe("2001");
  // the value equal to the current long side (300): disabled, and still as typed
  await input.fill("300");
  expect(await resize.isDisabled()).toBe(true);
  expect(await e.title(resize)).toContain("already 300 px");
  expect(await input.inputValue()).toBe("300");
  // applying: Enter resizes, the typed value stays
  await input.fill("150");
  await input.press("Enter");
  await e.settle(300);
  expect((await e.actions()).at(-1)).toBe("Free resize");
  expect(await input.inputValue()).toBe("150");
  const doc = await e.sessionDoc();
  expect(Math.max(doc.layers[0].transform.scaleX * doc.layers[0].w, doc.layers[0].transform.scaleY * doc.layers[0].h)).toBeCloseTo(150, 0);
  // a click on Resize takes the field's current text, not a stale one
  const rowsBefore = (await e.actions()).length;
  await input.fill("100");
  await resize.click();
  await e.settle(300);
  expect(await input.inputValue()).toBe("100");
  const rows = await e.actions();
  expect(rows).toHaveLength(rowsBefore + 1);
  expect(rows.at(-1)).toBe("Free resize");
  const after = (await e.sessionDoc()).layers[0];
  expect(Math.max(after.transform.scaleX * after.w, after.transform.scaleY * after.h)).toBeCloseTo(100, 0);
});

/** Read a slider row of the visible settings block: slider value and its text field. */
async function sliderRow(e: Ed, group: string, label: string) {
  const root = e.page.locator(`[role=group][aria-label="${group}"]`);
  return { range: root.locator(`input[type=range][aria-label="${label}"]`), field: root.locator(`input[aria-label="${label} value"]`), root };
}

e2e("[#13] effect sliders commit by drag, wheel and typing; invalid reverts on Enter/blur, Esc reverts and blurs; Brush and Tolerance commit on Enter/blur", async (e) => {
  await e.openImage(FIX.photo);
  await e.page.locator(".editor-layers-list li").first().click();
  await e.toolTab("Effects");
  await e.tool("Outline").click();
  const { range, field } = await sliderRow(e, "Outline settings", "Width");
  expect(await range.inputValue()).toBe("8");
  expect(await field.inputValue()).toBe("8");
  const lastWidth = async () => ((await e.metas("editor_apply_effect")).at(-1) as any)?.effect?.width;
  // typing: Enter commits, field gives up focus, preview follows
  await field.click();
  await field.fill("20");
  await field.press("Enter");
  await e.settle(300);
  expect(await range.inputValue()).toBe("20");
  expect(await e.page.evaluate(() => document.activeElement?.tagName)).not.toBe("INPUT");
  expect(await lastWidth()).toBe(20);
  // invalid reverts on Enter ...
  await field.click();
  await field.fill("abc");
  await field.press("Enter");
  expect(await field.inputValue()).toBe("20");
  // ... and on blur
  await field.click();
  await field.fill("1.5");
  await e.page.locator(".editor-tool-section:not([hidden]) .editor-tool-section-title").click();
  await e.settle(150);
  expect(await field.inputValue()).toBe("20");
  // clamped into the range
  await field.click();
  await field.fill("500");
  await field.press("Enter");
  expect(await range.inputValue()).toBe("100");
  // Esc reverts and blurs
  await field.click();
  await field.fill("33");
  await field.press("Escape");
  expect(await field.inputValue()).toBe("100");
  expect(await e.page.evaluate(() => (document.activeElement as HTMLElement)?.getAttribute("aria-label"))).not.toBe("Width value");
  // wheel over the row steps by one
  await range.hover();
  await e.page.mouse.wheel(0, -100);
  await e.settle(150);
  await range.hover();
  await e.page.mouse.wheel(0, 100);
  await e.settle(150);
  await e.page.mouse.wheel(0, 100);
  await e.settle(150);
  expect(await range.inputValue()).toBe("98"); // up at the max is a no-op, two steps down
  expect(await field.inputValue()).toBe("98");
  expect(await lastWidth(), "the preview follows the wheel").toBe(98);
  // drag the slider thumb to its middle
  const box = (await range.boundingBox())!;
  await e.page.mouse.move(box.x + box.width * 0.99, box.y + box.height / 2);
  await e.page.mouse.down();
  await e.page.mouse.move(box.x + box.width * 0.5, box.y + box.height / 2, { steps: 5 });
  await e.page.mouse.up();
  await e.settle(300);
  const dragged = Number(await range.inputValue());
  expect(dragged).toBeGreaterThan(30);
  expect(dragged).toBeLessThan(70);
  expect(await field.inputValue()).toBe(String(dragged));
  expect(await lastWidth()).toBe(dragged);

  // Glow's three sliders share the code; spot-check Opacity by typing
  await e.tool("Glow").click();
  const glow = await sliderRow(e, "Glow settings", "Opacity");
  await glow.field.click();
  await glow.field.fill("55");
  await glow.field.press("Enter");
  await e.settle(300);
  expect(await glow.range.inputValue()).toBe("55");
  expect(((await e.metas("editor_apply_effect")).at(-1) as any).effect.opacity).toBeCloseTo(0.55, 2);

  // Warp's two sliders are the same control: type, invalid reverts, Esc reverts and blurs.
  await e.toolTab("Paint");
  await e.tool("Warp").click();
  const warp = await sliderRow(e, "Warp settings", "Strength");
  const warpBefore = await warp.range.inputValue();
  await warp.field.click();
  await warp.field.fill("61");
  await warp.field.press("Enter");
  expect(await warp.range.inputValue()).toBe("61");
  await warp.field.click();
  await warp.field.fill("x");
  await warp.field.press("Enter");
  expect(await warp.field.inputValue()).toBe("61");
  await warp.field.click();
  await warp.field.fill("5");
  await warp.field.press("Escape");
  expect(await warp.field.inputValue()).toBe("61");
  expect(await warp.range.inputValue()).not.toBe(warpBefore);

  // Brush and Tolerance commit on Enter/blur (native change), not per keystroke.
  await e.toolTab("Paint");
  const brush = e.field("Brush");
  const brushNow = () => e.page.evaluate(() => (globalThis as any).__spmController.brushSize);
  const before = await brushNow();
  await brush.click();
  await brush.fill("77");
  await e.settle(150);
  expect(await brushNow(), "not committed per keystroke").toBe(before);
  await brush.press("Enter");
  expect(await brushNow()).toBe(77);
  expect(await brush.inputValue()).toBe("77");
  await brush.fill("9999");
  await brush.press("Enter");
  expect(await brushNow(), "invalid size refused").toBe(77);
  expect(await brush.inputValue()).toBe("77");
  expect(await e.say()).toContain("brush");
  await brush.fill("");
  await brush.press("Enter");
  expect(await brush.inputValue(), "empty reverts to the current value (SPM-91)").toBe("77");
  await brush.fill("0");
  await e.page.locator(".editor-tool-section:not([hidden]) .editor-tool-section-title").click();
  await e.settle(100);
  expect(await brush.inputValue(), "refused on blur reverts (SPM-91)").toBe("77");
  await brush.click();
  await brush.fill("12");
  await e.page.locator(".editor-tool-section:not([hidden]) .editor-tool-section-title").click(); // blur commits
  expect(await brushNow()).toBe(12);
  expect(await brush.inputValue()).toBe("12");
  await e.toolTab("Select");
  const tol = e.field("Tolerance");
  const tolNow = () => e.page.evaluate(() => (globalThis as any).__spmController.tolerance);
  await tol.click();
  await tol.fill("44");
  await e.settle(150);
  expect(await tolNow()).toBe(20);
  await tol.press("Enter");
  expect(await tolNow()).toBe(44);
  await tol.fill("101");
  await tol.press("Enter");
  expect(await tolNow()).toBe(44);
  expect(await tol.inputValue()).toBe("44");
  await tol.fill("");
  await tol.press("Enter");
  expect(await tol.inputValue(), "empty reverts to the current value (SPM-91)").toBe("44");
  await tol.fill("-5");
  await e.page.locator(".editor-tool-section:not([hidden]) .editor-tool-section-title").click();
  await e.settle(100);
  expect(await tol.inputValue(), "refused on blur reverts (SPM-91)").toBe("44");
  expect(await tolNow()).toBe(44);
  await tol.click();
  // leaving the field commits too
  await tol.fill("55");
  expect(await tolNow()).toBe(44);
  await e.page.locator(".editor-tool-section:not([hidden]) .editor-tool-section-title").click();
  await e.settle(100);
  expect(await tolNow()).toBe(55);
  expect(await tol.inputValue()).toBe("55");
});

e2e("[#14] Apply / Cancel on a raster layer and a text layer: Outline keeps text as text, Glow bakes it to an image", async (e) => {
  await e.openImage(FIX.photo);
  await e.addText("Hey");
  const rows = async () => (await e.layers()).map((l) => `${l.kind}:${l.name}`);
  const layerRow = (name: string) => e.page.locator(".editor-layers-list li", { hasText: name });
  // raster: Outline preview then Apply -> one undo step, still an Image layer
  await layerRow("photo.png").click();
  await e.toolTab("Effects");
  await e.tool("Outline").click();
  const nActions = (await e.actions()).length;
  await e.page.locator('.editor-effect-actions button:has-text("Apply")').click();
  await e.settle(400);
  expect((await e.actions()).length).toBe(nActions + 1);
  expect((await rows()).filter((r) => r.startsWith("Image:")).length).toBe(1);
  expect(await e.tool("Outline").getAttribute("aria-pressed")).toBe("false"); // back to Move
  // Cancel discards the preview and returns to Move
  await layerRow("photo.png").click();
  await e.toolTab("Effects");
  await e.tool("Glow").click();
  await e.page.locator('.editor-effect-actions button:has-text("Cancel")').click();
  await e.settle(200);
  expect((await e.actions()).length).toBe(nActions + 1);
  expect(await e.tool("Glow").getAttribute("aria-pressed")).toBe("false");
  // text: Outline Apply restyles in place (still a Text layer, text kept)
  await layerRow("Hey").click();
  await e.toolTab("Effects");
  await e.tool("Outline").click();
  expect(await e.title(e.page.locator('.editor-effect-actions button:has-text("Apply")'))).toContain("stays editable text");
  await e.page.locator('.editor-effect-actions button:has-text("Apply")').click();
  await e.settle(400);
  expect(await rows()).toContain("Text:Hey");
  const doc = await e.sessionDoc();
  expect(doc.layers.find((l) => l.name === "Hey")!.outline).not.toBeNull();
  // text: Glow Apply bakes it to pixels (an Image layer, no longer Text)
  await layerRow("Hey").click();
  await e.toolTab("Effects");
  await e.tool("Glow").click();
  expect(await e.title(e.page.locator('.editor-effect-actions button:has-text("Apply")'))).toContain("Bake the glow");
  await e.page.locator('.editor-effect-actions button:has-text("Apply")').click();
  await e.settle(400);
  expect(await rows()).not.toContain("Text:Hey");
  expect((await rows()).filter((r) => r.startsWith("Image:")).length).toBe(2);
});

e2e("[#15] switching tools (buttons, hotkeys, T) shows the right left-panel category", async (e) => {
  await e.openImage(FIX.photo);
  // buttons: start every time from a DIFFERENT category tab than the tool's own, click that tab, then the tool.
  // (A tool button is only visible on its own category, so the button itself cannot be what surfaces it;
  // what is checked is that picking the tool leaves that category showing and the tool pressed.)
  const tabs = ["Select", "Paint", "Effects", "Text"] as const;
  for (const [tool, tab] of Object.entries(TOOL_TAB_OF)) {
    const from = tabs.find((t) => t !== tab && t !== (tool === "Move" ? "Select" : ""))!;
    await e.toolTab(from);
    await e.toolTab(tab as any);
    await e.tool(tool).click();
    expect(await e.activeToolTab(), `${tool} button`).toBe(tab);
    expect(await e.tool(tool).getAttribute("aria-pressed")).toBe("true");
  }
  // hotkeys surface the category from anywhere
  const keys: [string, string, string][] = [
    ["v", "Move", "Select"], ["r", "Rectangle", "Select"], ["l", "Lasso", "Select"], ["w", "Wand", "Select"],
    ["e", "Erase", "Paint"], ["Shift+E", "Restore", "Paint"], ["b", "Warp", "Paint"],
    ["o", "Outline", "Effects"], ["g", "Glow", "Effects"],
  ];
  for (const [key, tool, tab] of keys) {
    await e.toolTab(tab === "Select" ? "Text" : "Select"); // somewhere else first
    await e.page.locator("body").evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await e.pressKey(key);
    expect(await e.activeToolTab(), `hotkey ${key}`).toBe(tab);
    expect(await e.tool(tool).getAttribute("aria-pressed"), `hotkey ${key} presses ${tool}`).toBe("true");
  }
  await e.toolTab("Paint");
  await e.pressKey("t");
  expect(await e.activeToolTab()).toBe("Text");
  // the hotkey is the ONE Move path that surfaces Select; the Move button does not surface it:
  // with Erase active (Paint showing) a key 'v' lands on Select, while clicking Move needs Select showing already,
  // so the Move button cannot change the shown category by construction (see the loop above).
  await e.toolTab("Paint");
  await e.tool("Erase").click();
  await e.pressKey("v");
  expect(await e.activeToolTab(), "V surfaces Select").toBe("Select");
  expect(await e.tool("Move").getAttribute("aria-pressed")).toBe("true");
});

e2e("[#16] an app-tab round trip keeps the left-panel category, a half-typed side length and the Long/Short choice", async (e) => {
  await e.openImage(FIX.photo);
  await e.toolTab("Effects");
  const input = e.page.locator("input.editor-side-input[type=number]").first();
  // SPM-56: the side-kind choice is the shadcn NativeSelect (its own data-slot).
  await e.page.selectOption("select[data-slot=native-select]", "shortest");
  await input.click();
  await e.page.keyboard.type("25");
  await e.tab("Pack Manager");
  await e.tab("Editor");
  expect(await e.activeToolTab()).toBe("Effects");
  expect(await input.inputValue()).toBe("25");
  expect(await e.page.locator("select[data-slot=native-select]").inputValue()).toBe("shortest");
  // and again for another category
  await e.toolTab("Text");
  await e.tab("Settings");
  await e.tab("Editor");
  expect(await e.activeToolTab()).toBe("Text");
  expect(await input.inputValue()).toBe("25");
});

e2e("[#17] Tolerance: a typed value in a focused field is not overwritten by a wand drag; with focus elsewhere the field shows the dragged value", async (e) => {
  await e.openImage(FIX.photo);
  await e.tool("Wand").click();
  const tol = e.field("Tolerance");
  const tolNow = () => e.page.evaluate(() => (globalThis as any).__spmController.tolerance);
  // focus elsewhere: the drag's value lands in the field
  const a = await e.toClient(200, 200);
  await e.page.mouse.move(a.x, a.y);
  await e.page.mouse.down();
  await e.page.mouse.move(a.x + 4, a.y - 50, { steps: 6 });
  await e.page.mouse.up();
  await e.settle(400);
  const dragged = await tolNow();
  expect(dragged).not.toBe(20);
  expect(await tol.inputValue()).toBe(String(dragged));
  // typed text in a focused field survives a drag that finishes while it has focus
  await e.page.mouse.move(a.x, a.y);
  await e.page.mouse.down();
  await e.page.mouse.move(a.x + 4, a.y - 20, { steps: 4 });
  await tol.focus();
  await tol.fill("77");
  await e.page.mouse.move(a.x + 4, a.y + 60, { steps: 6 });
  await e.page.mouse.up();
  await e.settle(400);
  expect(await e.page.evaluate(() => document.activeElement?.getAttribute("aria-label"))).toBe("Tolerance");
  expect(await tol.inputValue(), "the focused field keeps what was typed").toBe("77");
  // leaving the field commits it; the next drag shows its value again
  await tol.press("Enter");
  expect(await tolNow()).toBe(77);
  await e.page.mouse.move(a.x, a.y);
  await e.page.mouse.down();
  await e.page.mouse.move(a.x + 4, a.y - 40, { steps: 6 });
  await e.page.mouse.up();
  await e.settle(400);
  expect(await tol.inputValue()).toBe(String(await tolNow()));
  expect(await tolNow()).not.toBe(77);
});

e2e("[#18] the zoom label follows wheel zoom and pan; Reset view fits again and is disabled while busy", async (e) => {
  await e.openImage(FIX.photo);
  const fitted = await e.view();
  expect(await e.zoomText()).toBe(`${Math.round(fitted.scale * 100)}%`);
  const c = await e.toClient(256, 256);
  await e.page.mouse.move(c.x, c.y);
  await e.page.mouse.wheel(0, -300);
  await e.settle(250);
  const zoomed = await e.view();
  expect(zoomed.scale).toBeGreaterThan(fitted.scale);
  expect(await e.zoomText()).toBe(`${Math.round(zoomed.scale * 100)}%`);
  await e.page.mouse.wheel(0, 500);
  await e.settle(250);
  const out = await e.view();
  expect(out.scale).toBeLessThan(zoomed.scale);
  expect(await e.zoomText()).toBe(`${Math.round(out.scale * 100)}%`);
  // pan does not change the label, but the view moves
  const label = await e.zoomText();
  await e.dragDoc([100, 100], [150, 130], { button: "middle" });
  expect(await e.zoomText()).toBe(label);
  // Reset view
  await e.page.mouse.wheel(0, -400);
  await e.settle(200);
  await e.btn("Reset view").click();
  await e.settle(200);
  const reset = await e.view();
  expect(reset.scale).toBeCloseTo(fitted.scale, 5);
  expect(reset.x).toBeCloseTo(fitted.x, 0);
  expect(reset.y).toBeCloseTo(fitted.y, 0);
  expect(await e.zoomText()).toBe(`${Math.round(fitted.scale * 100)}%`);
  // busy: disabled
  await e.backend((b) => b.hold("editor_import_image"));
  await e.answerDialog(FIX.small);
  await e.page.locator("button.editor-cell-add").click();
  await e.page.waitForFunction(() => (document.querySelector('button[data-tooltip^="Reset view"]') as HTMLButtonElement).disabled);
  await e.backend((b) => b.release("editor_import_image"));
  await e.page.waitForFunction(() => !(document.querySelector('button[data-tooltip^="Reset view"]') as HTMLButtonElement).disabled);
});
