// Checklist "Toolbar, tools panel, status strip" (items 10-18).
import { expect } from "bun:test";
import type { Locator } from "playwright-core";
import { e2e } from "./harness/test";
import { KEYS } from "./harness/platform-text";
import { FIX, type Ed } from "./harness/editor";

const TOOL_TAB_OF: Record<string, string> = { Move: "Select", Rectangle: "Select", Lasso: "Select", Wand: "Select", Erase: "Paint", Restore: "Paint", Warp: "Paint", Outline: "Effects", Glow: "Effects" };

// The SPEC §2 copy of three controls, spelled out: the Name (Shortcut) — description the owner reads.
// A typo in either half, or a shortcut rebound away from SPEC §6's table (V, Shift+E, Ctrl+Z), has to fail
// here — comparing the popup with the control's own attribute could not, both came from one string.
const MOVE_TIP = "Move (V) — Drag layers to move them, or empty space to pan";
const RESTORE_TIP =
  "Restore (Shift+E) — Paint on the selected image layer (or the base image) to bring back what was removed or erased";
const FIT_TIP =
  "Fit in 512 — Scale everything on the canvas together, as one image, so its longest side is 512 px; the canvas becomes 512×512 with transparent padding";
const UNDO_BLOCKED_TIP = `Undo (${KEYS.undo}) — Nothing to step back to yet`;

e2e("[#10b] an enabled control's styled tooltip carries the SPEC §2 text (Name (Shortcut) — description) with SPEC §6's shortcut, not the native title; a disabled one (Undo) keeps its contract text as the native title", async (e) => {
  await e.openImage(FIX.photo);
  const undo = e.btn("Undo");
  const fitted = e.btn("Fit in 512");
  expect(await e.hoverTip(fitted), "Fit: the popup shows the SPEC copy").toBe(FIT_TIP);
  expect(await fitted.getAttribute("title"), "Fit: no native title while enabled").toBeNull();
  // A popup takes the pointer (SPEC §2, #10c) and hangs over the tabs beside its trigger: move off both and
  // wait for it to go before clicking anything else, or the click lands on the popup instead.
  const park = async () => {
    await e.page.mouse.move(0, 0);
    await e.page.locator("[data-slot=tooltip-content][data-open]").first().waitFor({ state: "hidden", timeout: 5000 });
  };
  await park();
  await e.toolTab("Paint"); // each tool button only shows on its own category
  const restore = e.tool("Restore");
  expect(await e.hoverTip(restore), "Restore: the popup shows the SPEC copy").toBe(RESTORE_TIP);
  expect(await restore.getAttribute("title"), "Restore: no native title while enabled").toBeNull();
  await park();
  await e.toolTab("Select");
  const move = e.tool("Move");
  expect(await e.hoverTip(move), "Move: the popup shows the SPEC copy").toBe(MOVE_TIP);
  expect(await move.getAttribute("title"), "Move: no native title while enabled").toBeNull();
  // A disabled control has no styled popup: its reason is the native title (Name (Shortcut) — reason).
  expect(await e.title(undo)).toBe(UNDO_BLOCKED_TIP);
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

e2e("[#10] disabled controls' titles start with their own name; the fresh session's name a reason after the dash; Cut, Remove background (text layer), busy Save, busy Add image as layer…, Reset view and Undo are pinned word for word; the Add cell is enabled again once the work ends", async (e) => {
  await e.openImage(FIX.square);
  // Fresh 512x512 session: Undo/Redo, Fit/Cover/Long side, Resize (empty field), Crop, Cut, Delete, Move up/down, Merge.
  let disabled = await e.disabledButtons();
  const byText = (n: string) => disabled.find((d) => d.text === n)!;
  expect(byText("Undo").title).toBe(`Undo (${KEYS.undo}) — Nothing to step back to yet`);
  expect(byText("Redo").title).toBe(`Redo (${KEYS.redo}) — Nothing to step forward to yet`);
  expect(byText("Fit in 512").title).toBe("Fit in 512 — The image already fills 512×512.");
  expect(byText("Cover 512").title).toBe("Cover 512 — The image already covers 512×512.");
  expect(byText("Long side 512").title).toBe("Long side 512 — The image's longest side is already 512 px.");
  expect(byText("Resize").title).toContain("The longest side must be a whole number of pixels from 1 to 2000");
  expect(byText("Crop to 512×512").title).toBe("Crop to 512×512 — Everything is already inside the 512×512 box.");
  // The exact blocker, not just a prefix: a wrong reason (no selection vs a text layer vs a missed selection)
  // reads differently, and this session's Cut has no layer selected at all (view/geometry.ts cutBlocker).
  expect(byText("Cut").title).toBe(`Cut (${KEYS.cut}) — Select the one image layer to cut from.`);
  for (const d of disabled) {
    expect(d.title.startsWith(d.text), `"${d.text}" names itself first: "${d.title}"`).toBe(true);
    expect(d.title, `"${d.text}" names itself and says why`).toMatch(/ — .+/);
  }
  // A text layer selected: Remove background (and the raster-only tools) say why, in their own words.
  await e.addText("Hi");
  await e.page.locator(".editor-layers-list li", { hasText: "Hi" }).click();
  await e.toolTab("Paint");
  disabled = await e.disabledButtons();
  expect(await e.btn("Remove background").isDisabled()).toBe(true);
  expect(await e.title(e.btn("Remove background"))).toBe(
    "Remove background — Text layers have no background: merge the text into an image layer first.",
  );
  // Save while busy: hold the next image import and start "Add image as layer…".
  await e.backend((b) => b.hold("editor_import_image"));
  await e.answerDialog(FIX.small);
  await e.page.locator("button.editor-cell-add").click();
  await e.page.waitForFunction(() => { const b = document.querySelector('button[data-tooltip^="Save"]'); return !!b && ((b as HTMLButtonElement).disabled || b.getAttribute("aria-disabled") === "true"); });
  disabled = await e.disabledButtons();
  // Busy is not a reason of its own (SPEC §2): an otherwise idle control keeps its idle copy while it waits.
  expect(disabled.find((d) => d.text === "Save…")!.title).toBe(`Save… (${KEYS.save}) — Save the canvas as a sticker in a pack`);
  // The Add cell that started the work is disabled too, and keeps its own idle copy.
  const addCell = e.page.locator("button.editor-cell-add");
  expect(await addCell.isDisabled(), "Add image as layer… is disabled while busy").toBe(true);
  expect(await e.title(addCell)).toBe("Add image as layer… — Pick an image and place it on top of the canvas at its native pixel size");
  expect(await e.btn("Reset view").isDisabled(), "Reset view is disabled while busy").toBe(true);
  expect(await e.title(e.btn("Reset view"))).toBe("Reset view — Zoom and centre the canvas in view (changes the view only)");
  expect(await e.title(e.btn("Undo"))).toBe(`Undo (${KEYS.undo}) — Step back: the selection's own steps first, then the document's changes`);
  // The text layer is still the selection while the import is held, so Cut's own reason is the text one.
  expect(await e.title(e.btn("Cut"))).toBe(`Cut (${KEYS.cut}) — Text layers can't be cut: merge the text into an image layer first.`);
  for (const d of disabled) {
    expect(d.title.startsWith(d.text), `busy: "${d.text}" names itself first: "${d.title}"`).toBe(true);
  }
  await e.backend((b) => b.release("editor_import_image"));
  await e.page.waitForFunction(() => { const b = document.querySelector('button[data-tooltip^="Save"]')!; return !((b as HTMLButtonElement).disabled || b.getAttribute("aria-disabled") === "true"); });
  expect(await addCell.isEnabled(), "and ready again once the work is done").toBe(true);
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
  // Clicking Fit really scales the image and fills the canvas: the layer's own size follows, the action is one
  // step, and the blocker then says the image already fills the box (sizeToolBlocker: fitToBox is a no-op).
  await e.btn("Close").click();
  await e.openImage(FIX.odd); // 333x177
  const before = (await e.sessionDoc()).layers[0];
  expect(await e.btn("Fit in 512").isEnabled(), "odd 333x177: Fit can still fill the box").toBe(true);
  await e.btn("Fit in 512").click();
  await e.settle(300);
  expect((await e.actions()).at(-1)).toBe("Fit in 512");
  const fitted = (await e.sessionDoc()).layers[0];
  expect(Math.max(fitted.transform.scaleX * fitted.w, fitted.transform.scaleY * fitted.h), "the longest side is now 512").toBeCloseTo(512, 0);
  expect(fitted.transform.scaleX * fitted.w, "the width fills the 512 canvas").toBeCloseTo(512, 0);
  expect(fitted.transform.x, "and the image is centred on it").toBeCloseTo(0, 0);
  expect(fitted.transform.scaleX, "the layer's own pixels are untouched: only its scale changed").toBeCloseTo(512 / before.w, 2);
  expect(await e.btn("Fit in 512").isDisabled(), "the same click makes Fit a no-op, so it is disabled").toBe(true);
  expect(await e.title(e.btn("Fit in 512"))).toBe("Fit in 512 — The image already fills 512×512.");
  // one undo step, and the blocker goes with it
  await e.btn("Undo").click();
  await e.settle(300);
  expect(await e.btn("Fit in 512").isEnabled(), "Undo brings the pre-Fit image back, so Fit can run again").toBe(true);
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
  const range = root.locator(`input[type=range][aria-label="${label}"]`);
  // The visible shadcn Slider that owns the (visually hidden) range input: what the mouse hovers and drags.
  const control = root.locator(`[data-slot="slider"]:has(input[type=range][aria-label="${label}"])`);
  return { range, control, field: root.locator(`input[aria-label="${label} value"]`), root };
}

e2e("[#13] effect sliders commit by drag, wheel and typing; invalid reverts on Enter/blur, Esc reverts and blurs; Brush and Tolerance commit on Enter/blur", async (e) => {
  await e.openImage(FIX.photo);
  await e.page.locator(".editor-layers-list li").first().click();
  await e.toolTab("Effects");
  await e.tool("Outline").click();
  const { range, control, field } = await sliderRow(e, "Outline settings", "Width");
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
  await control.hover();
  await e.page.mouse.wheel(0, -100);
  await e.settle(150);
  await control.hover();
  await e.page.mouse.wheel(0, 100);
  await e.settle(150);
  await e.page.mouse.wheel(0, 100);
  await e.settle(150);
  expect(await range.inputValue()).toBe("98"); // up at the max is a no-op, two steps down
  expect(await field.inputValue()).toBe("98");
  expect(await lastWidth(), "the preview follows the wheel").toBe(98);
  // drag the slider thumb to its middle
  const box = (await control.boundingBox())!;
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
  // Cancel discards the preview and returns to Move. The preview is the canvas itself (Rust draws it with Apply's
  // own code), so it is read off the canvas's pixels. Only the Konva content layer's own <canvas> is read (never
  // a screenshot: that would also catch DOM overlays such as the hovered Cancel's tooltip, and the pointer).
  // While the preview shows, the glow's halo lies outside the photo's top edge, where the plain canvas shows the
  // backdrop: a band of pixels there must differ. After Cancel the whole content layer must equal the plain one.
  await layerRow("photo.png").click();
  await e.toolTab("Effects");
  const photo = (await e.sessionDoc()).layers.find((l) => l.name === "photo.png")!;
  const halfWidth = (photo.w * photo.transform.scaleX) / 2;
  // Document-space band above the photo's top edge, left of the top-centre handle and its rotate anchor.
  const band = { x0: photo.transform.x + 40, x1: photo.transform.x + halfWidth - 30, y0: photo.transform.y - 12, y1: photo.transform.y - 3 };
  const snap = (name: string) =>
    e.page.evaluate((n) => {
      const cv = document.querySelector(".editor-canvas .konvajs-content canvas") as HTMLCanvasElement;
      ((window as any).__shots ??= {})[n] = cv.getContext("2d")!.getImageData(0, 0, cv.width, cv.height);
    }, name);
  /** Pixels that differ between two snapshots: over the whole content layer, and inside the band. */
  const differing = (a: string, b: string) =>
    e.page.evaluate(
      ([x, y, r]) => {
        const shots = (window as any).__shots as Record<string, ImageData>;
        const cv = document.querySelector(".editor-canvas .konvajs-content canvas") as HTMLCanvasElement;
        const view = (globalThis as any).__spmController.stage.view();
        const ratio = cv.width / cv.clientWidth;
        const px = (d: number, origin: number) => Math.round((d * view.scale + origin) * ratio);
        const [bx0, bx1, by0, by1] = [px(r.x0, view.x), px(r.x1, view.x), px(r.y0, view.y), px(r.y1, view.y)];
        const A = shots[x], B = shots[y];
        let all = 0, inBand = 0;
        for (let i = 0; i < A.data.length; i += 4) {
          if (A.data[i] === B.data[i] && A.data[i + 1] === B.data[i + 1] && A.data[i + 2] === B.data[i + 2] && A.data[i + 3] === B.data[i + 3]) continue;
          all++;
          const p = i / 4, cx = p % A.width, cy = (p / A.width) | 0;
          if (cx >= bx0 && cx <= bx1 && cy >= by0 && cy <= by1) inBand++;
        }
        return { all, inBand, bandPixels: (bx1 - bx0 + 1) * (by1 - by0 + 1) };
      },
      [a, b, band] as [string, string, typeof band],
    );
  const renders = () => e.metas("editor_apply_effect").then((m) => m.length);
  await e.settle(200);
  await snap("plain");
  const rendersBefore = await renders();
  await e.tool("Glow").click();
  await e.page.waitForFunction((n) => (window as any).__e2e.backend.calls.filter((c: any) => c.cmd === "editor_apply_effect").length > n, rendersBefore);
  await e.settle(300);
  expect(await renders(), "the preview asked Rust to draw it").toBeGreaterThan(rendersBefore);
  await snap("preview");
  const shown = await differing("plain", "preview");
  expect(shown.inBand, `the glow's halo is drawn above the photo's edge (of ${shown.bandPixels} band pixels)`).toBeGreaterThan(shown.bandPixels / 4);
  await e.page.locator('.editor-effect-actions button:has-text("Cancel")').click();
  await e.settle(300);
  expect((await e.actions()).length).toBe(nActions + 1);
  expect(await e.tool("Glow").getAttribute("aria-pressed")).toBe("false");
  await snap("cancelled");
  const left = await differing("plain", "cancelled");
  expect(left.inBand, "Cancel leaves no halo behind above the photo's edge").toBe(0);
  expect(left.all, "Cancel leaves no preview behind: every pixel of the canvas is the layer as it was").toBe(0);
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
  // pan does not change the label, but the view really moves: a middle-drag of 50x30 document pixels shifts the
  // view by exactly that many client pixels at the current scale (view/geometry.ts panView) and changes nothing else.
  const label = await e.zoomText();
  const pre = await e.view();
  await e.dragDoc([100, 100], [150, 130], { button: "middle" });
  const panned = await e.view();
  expect(panned.x - pre.x, "the pan moved the view right by the drag's horizontal delta").toBeCloseTo(50 * pre.scale, 0);
  expect(panned.y - pre.y, "and down by its vertical delta").toBeCloseTo(30 * pre.scale, 0);
  expect(panned.scale, "a pan never zooms").toBeCloseTo(pre.scale, 5);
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
  await e.page.waitForFunction(() => document.querySelector('button[data-tooltip^="Reset view"]')?.getAttribute("aria-disabled") === "true");
  await e.backend((b) => b.release("editor_import_image"));
  await e.page.waitForFunction(() => document.querySelector('button[data-tooltip^="Reset view"]')?.getAttribute("aria-disabled") !== "true");
});

e2e("[#10d] the Cut button lifts the drawn selection's pixels into a Cutout layer, leaves a hole in the source as one undo step, and then says why it cannot cut again", async (e) => {
  await e.openImage(FIX.photo); // 300x200 base image, centred on the 512 canvas
  await e.toolTab("Select");
  const cut = e.btn("Cut");
  expect(await cut.isDisabled(), "no layer selected yet").toBe(true);
  expect(await e.title(cut)).toBe(`Cut (${KEYS.cut}) — Select the one image layer to cut from.`);
  await e.page.locator(".editor-layers-list li").first().click();
  expect(await e.title(cut), "a layer, but nothing drawn on it yet").toBe(
    `Cut (${KEYS.cut}) — Draw a selection on the canvas with Rectangle, Lasso or Wand first.`,
  );
  await e.tool("Rectangle").click();
  await e.dragDoc([200, 220], [280, 280]);
  expect(await cut.isEnabled(), "Rectangle drew a region on the one image layer, so Cut can run").toBe(true);
  const before = await e.layers();
  // The base layer's own pixels, addressed through its transform: document point -> layer pixel.
  const t = (await e.sessionDoc()).layers[0].transform;
  const alphaAt = async (docX: number, docY: number) => (await e.pixel(0, Math.round(docX - t.x), Math.round(docY - t.y)))[3];
  expect(await alphaAt(240, 250), "the pixel inside the rectangle is opaque before the cut").toBe(255);
  await cut.click();
  await e.settle(400);
  const after = await e.layers();
  expect(after.length, "the button lifted the pixels into one new layer").toBe(before.length + 1);
  expect(after.map((l) => l.name), "named Cutout").toContain("Cutout");
  expect(after.find((l) => l.name === "Cutout")!.selected, "and selected, ready to drag").toBe(true);
  expect((await e.actions()).at(-1), "one undo step").toBe("Cut");
  expect(await alphaAt(240, 250), "the source is transparent where the pixels were").toBe(0);
  expect(await alphaAt(120, 170), "and untouched outside the rectangle").toBe(255);
  expect(await e.tool("Move").getAttribute("aria-pressed"), "the Move tool comes back with the cutout").toBe("true");
  expect(await cut.isDisabled(), "the selection was used up, so Cut is blocked again").toBe(true);
  expect(await e.title(cut), "with its own reason").toBe(
    `Cut (${KEYS.cut}) — Draw a selection on the canvas with Rectangle, Lasso or Wand first.`,
  );
  // The cutout really carries the lifted pixels: its own size is the rectangle's box, and it is not transparent.
  const cutout = (await e.sessionDoc()).layers.find((l) => l.name === "Cutout")!;
  expect(cutout.w, "the cutout is about the rectangle's width").toBeGreaterThan(70);
  expect(cutout.h, "and its height").toBeGreaterThan(50);
  expect((await e.pixel(1, Math.floor(cutout.w / 2), Math.floor(cutout.h / 2)))[3], "with the lifted pixels opaque").toBe(255);
  // One undo step puts everything back: one layer, the hole filled.
  await e.btn("Undo").click();
  await e.settle(300);
  expect((await e.layers()).length).toBe(before.length);
  expect(await alphaAt(240, 250), "Undo brings the cut pixels back").toBe(255);
});

e2e("[#10e] the Crop button discards what lies outside the 512×512 box as one undo step, leaves the canvas and the view alone, and then says everything is inside", async (e) => {
  await e.openImage(FIX.big); // 1000x800 on a 512 canvas: the layer hangs outside the box
  const crop = e.btn("Crop to 512×512");
  expect(await crop.isEnabled(), "content outside the box, so Crop can run").toBe(true);
  expect(await e.title(crop)).toBe(
    "Crop to 512×512 — Discard everything outside the 512×512 box; drag the image to choose what stays. The canvas size stays",
  );
  const before = await e.sessionDoc();
  expect(before.layers[0].w, "the layer is wider than the canvas before the crop").toBe(1000);
  const viewBefore = await e.view();
  await crop.click();
  await e.settle(500);
  const after = await e.sessionDoc();
  expect(after.width, "the canvas size stays 512").toBe(512);
  expect(after.height).toBe(512);
  expect(after.layers[0].w, "the layer's pixels are clipped to the box").toBe(512);
  expect(after.layers[0].h).toBe(512);
  expect([after.layers[0].transform.x, after.layers[0].transform.y], "sitting at the box's own origin").toEqual([0, 0]);
  expect((await e.actions()).at(-1), "one undo step").toBe("Crop");
  expect(await e.view(), "a Crop never moves the view").toEqual(viewBefore);
  expect(await crop.isDisabled(), "nothing is outside the box any more").toBe(true);
  expect(await e.title(crop)).toBe("Crop to 512×512 — Everything is already inside the 512×512 box.");
  await e.btn("Undo").click();
  await e.settle(300);
  expect((await e.sessionDoc()).layers[0].w, "Undo brings the discarded pixels back").toBe(1000);
  expect(await crop.isEnabled(), "and Crop is needed again").toBe(true);
});

e2e("[#10f] the Guide button shows and hides the crop box on the canvas without editing anything", async (e) => {
  await e.openImage(FIX.photo);
  const guide = e.btn("Guide");
  const boxShown = () =>
    e.page.evaluate(() => {
      const stage = (globalThis as any).__spmController.stage;
      return { box: stage.box.visible(), outline: stage.outline.visible() };
    });
  expect(await guide.getAttribute("aria-pressed"), "a session shows the guide").toBe("true");
  expect(await boxShown(), "so the crop box is drawn").toEqual({ box: true, outline: true });
  await guide.click();
  await e.idle();
  expect(await guide.getAttribute("aria-pressed"), "the press hides it").toBe("false");
  expect(await boxShown(), "and the box leaves the canvas").toEqual({ box: false, outline: false });
  await guide.click();
  await e.idle();
  expect(await guide.getAttribute("aria-pressed"), "a second press shows it again").toBe("true");
  expect(await boxShown(), "and the box is back").toEqual({ box: true, outline: true });
  expect(await e.actions(), "showing a guide is not an edit").toHaveLength(1);
  expect(await e.undoEnabled(), "so there is nothing to undo").toBe(false);
});

e2e("[#10g] the Feather checkbox governs the wand's mask: checked (the default) the boundary is half-covered, unchecked the same click is hard-edged, and each click sends its own feather flag", async (e) => {
  await e.openImage(FIX.photo);
  await e.toolTab("Select");
  const feather = e.page.locator('[role=checkbox][aria-label="Feather"]').first();
  expect(await feather.getAttribute("aria-checked"), "Feather is on by default").toBe("true");
  // Every coverage value the mask carries (its bounding box, so it holds the unselected 0 too): 255 inside the
  // region, 128 on the 1-px feather ring (wand.rs INSIDE/FEATHER). Hard edges never produce anything between.
  const coverage = () =>
    e.page.evaluate(() => {
      const c = (globalThis as any).__spmController.session.region.contributions[0];
      return Array.from(new Set(Array.from(c.mask.coverage as Uint8Array))).sort((a, b) => a - b);
    });
  const wandCalls = async () => (await e.metas("editor_wand_select")).length;
  const lastFeather = async () => ((await e.metas("editor_wand_select")).at(-1) as any).feather;
  await e.tool("Wand").click();
  const c0 = await wandCalls();
  await e.clickDoc(180, 220); // inside the top-left quadrant of the photo
  await e.idle();
  expect(await wandCalls(), "the click asked Rust for one mask").toBe(c0 + 1);
  expect(await coverage(), "unselected 0, the half-covered boundary ring, and the fully covered inside").toEqual([0, 128, 255]);
  expect(await lastFeather(), "and the request asked for it").toBe(true);

  await feather.click();
  expect(await feather.getAttribute("aria-checked"), "the press unchecks it").toBe("false");
  await e.clickDoc(180, 220);
  await e.idle();
  expect(await wandCalls(), "the same click asked for a fresh mask").toBe(c0 + 2);
  expect(await coverage(), "the same click is now hard-edged: only unselected 0 and fully covered 255, nothing between").toEqual([0, 255]);
  expect(await lastFeather(), "because the request said so").toBe(false);

  await feather.click();
  expect(await feather.getAttribute("aria-checked"), "checking it again").toBe("true");
  await e.clickDoc(180, 220);
  await e.idle();
  expect(await wandCalls()).toBe(c0 + 3);
  expect(await coverage(), "brings the soft boundary back").toEqual([0, 128, 255]);
  expect(await lastFeather()).toBe(true);
});

e2e("[#10h] the Remove background button makes the base image's background transparent as one undo step, asking Rust for the layer's own size", async (e) => {
  await e.openImage(FIX.photo); // quadrants with a flat black dot: the corner colour is the background
  await e.toolTab("Paint");
  const remove = e.btn("Remove background");
  expect(await remove.isEnabled(), "with nothing selected the base image is the target").toBe(true);
  const corner = await e.pixel(0, 20, 20);
  expect(corner[3], "the background pixel is opaque before").toBe(255);
  await remove.click();
  await e.settle(800);
  expect((await e.actions()).at(-1), "one undo step").toBe("Remove background");
  expect((await e.pixel(0, 20, 20))[3], "the background is transparent now").toBe(0);
  expect((await e.pixel(0, 260, 20))[3], "the subject (another quadrant) is untouched").toBe(255);
  expect(await e.metas("editor_remove_background").then((m) => m.at(-1)), "Rust got the layer's own size").toEqual({ width: 300, height: 200 });
  expect(await e.say(), "the progress note is cleared once the step lands").toBe("");
  await e.btn("Undo").click();
  await e.settle(300);
  expect((await e.pixel(0, 20, 20))[3], "Undo brings the removed pixels back").toBe(255);
});

e2e("[#10i] Remove background's first use asks before the download, Cancel download stops it and caches nothing, a retry finishes it, and a layer with no subject says so without a step", async (e) => {
  await e.backend((b) => {
    b.modelDownloaded = false; // the model is not cached yet (ml/download.rs is_cached: false)
    b.hold("editor_download_background_model"); // and this download is slow: it stalls after Rust's first report
  });
  await e.openImage(FIX.photo);
  await e.toolTab("Paint");
  const remove = e.btn("Remove background");
  const cancel = e.btn("Cancel download");
  const dialog = e.page.locator("[data-slot=dialog-content]");
  expect(await cancel.isHidden(), "no Cancel download before a download runs").toBe(true);

  await remove.click();
  await dialog.waitFor();
  expect(await dialog.locator("h2").innerText(), "the first use asks (ADR-0006)").toBe("Download the background removal model?");
  // The pinned size is Rust's ml/model.rs ISNET_GENERAL_USE.size_bytes, 178_648_008 bytes: "179 MB" (download-text.ts).
  expect(await dialog.innerText(), "with the pinned size").toContain("one-time download of its model (179 MB)");
  const callsOf = async (cmd: string) => (await e.calls()).filter((c) => c === cmd).length;

  // Declining asks nothing of Rust: no download, no cancel, no step, and the model stays uncached.
  await dialog.locator("button:has-text('Cancel')").click();
  await dialog.waitFor({ state: "hidden" });
  await e.idle();
  expect(await callsOf("editor_download_background_model"), "declining starts no download").toBe(0);
  expect(await callsOf("editor_remove_background"), "and removes nothing").toBe(0);
  expect(await cancel.isHidden(), "no Cancel download after declining").toBe(true);
  expect(await e.actions(), "and edits nothing").toHaveLength(1);
  expect(await e.backend((b) => b.modelDownloaded), "the model stays uncached").toBe(false);
  expect(await remove.isEnabled(), "Remove background is ready again").toBe(true);

  // Download, then Cancel download while it copies.
  await remove.click();
  await dialog.waitFor();
  await dialog.locator("button:has-text('Download')").click();
  // Cancel download appears with Rust's first progress report (ml/mod.rs download reports 0 once the copy begins).
  await cancel.waitFor({ state: "visible" });
  expect(await callsOf("editor_download_background_model"), "the accepted question started the download").toBe(1);
  expect(await e.note(), "the note is the download's progress").toBe("Downloading the background removal model: 0% (0 of 179 MB)…");
  expect(await e.page.locator(".editor-message.is-note").count(), "in the neutral tone").toBe(1);
  expect(await e.title(e.btn("Save…")), "and the disabled Save says the same (SPEC §2)").toBe(
    `Save… (${KEYS.save}) — Downloading the background removal model: 0% (0 of 179 MB)…`,
  );

  await cancel.click();
  await cancel.waitFor({ state: "hidden" }); // the button goes when the download ends
  await e.idle();
  expect(await callsOf("editor_cancel_background_download"), "Cancel download reached Rust").toBe(1);
  expect(await e.note(), "the outcome is said").toBe("The model download was cancelled.");
  expect(await e.page.locator(".editor-message.is-note").count(), "still in the neutral tone").toBe(1);
  expect(await e.backend((b) => b.modelDownloaded), "a cancelled download caches nothing").toBe(false);
  expect(await callsOf("editor_remove_background"), "a cancelled download removes nothing").toBe(0);
  expect(await e.actions(), "and edits nothing").toHaveLength(1);
  expect(await e.undoEnabled()).toBe(false);
  expect(await remove.isEnabled(), "Remove background is ready again").toBe(true);

  // Retry, slow again: the question comes again, the copy stalls after its first report, and finishing it
  // lets the removal run as one step.
  await e.backend((b) => b.hold("editor_download_background_model"));
  await remove.click();
  await dialog.waitFor();
  await dialog.locator("button:has-text('Download')").click();
  await cancel.waitFor({ state: "visible" });
  expect(await callsOf("editor_download_background_model"), "the retry is a second download").toBe(2);
  expect(await callsOf("editor_remove_background"), "the removal waits for the model").toBe(0);
  await e.backend((b) => b.release("editor_download_background_model"));
  await e.page.waitForFunction(() => (window as any).__e2e.backend.calls.some((c: any) => c.cmd === "editor_remove_background"));
  await e.settle(600);
  expect(await callsOf("editor_cancel_background_download"), "the retry was not cancelled").toBe(1);
  expect(await e.backend((b) => b.modelDownloaded), "the retry finishes the download").toBe(true);
  expect((await e.actions()).at(-1), "and the removal lands").toBe("Remove background");
  expect((await e.pixel(0, 20, 20))[3], "with the background gone").toBe(0);
  expect(await e.say(), "the notes are cleared").toBe("");

  // No subject: a flat image the model finds nothing to keep, where Rust answers with its own sentence.
  await e.backend((b) => b.addFile("C:\\fixtures\\flat.png", 64, 48, "image/png", "#123456"));
  await e.btn("Close").click();
  await e.page.locator('[data-slot=dialog-content] button:has-text("Discard")').click(); // the removal is unsaved
  await e.page.waitForSelector(".editor-empty:not([hidden])");
  await e.openImage("C:\\fixtures\\flat.png");
  await e.toolTab("Paint");
  const steps = (await e.actions()).length;
  expect(await e.pixel(0, 20, 20), "the flat layer is opaque to begin with").toEqual([18, 52, 86, 255]);
  await e.btn("Remove background").click();
  await e.settle(800);
  expect(await e.note(), "the model's own sentence, and the way to do it by hand").toBe(
    "No subject was found in this layer, so nothing was removed. Use the Erase brush to remove the background by hand.",
  );
  expect(await e.page.locator(".editor-message.tone-danger").count(), "in the error tone").toBe(1);
  expect((await e.actions()).length, "a refused removal is no step").toBe(steps);
  expect(await e.pixel(0, 20, 20), "and the pixels are untouched").toEqual([18, 52, 86, 255]);
});

e2e("[#10j] a second model download sent while one copies waits for it, then finds the model cached: \"done\" with no progress of its own (ml/mod.rs one-at-a-time lock)", async (e) => {
  await e.backend((b) => {
    b.modelDownloaded = false;
    b.hold("editor_download_background_model"); // the first copy stalls after its 0 report
  });
  await e.openImage(FIX.photo);
  await e.toolTab("Paint");
  const cancel = e.btn("Cancel download");
  const dialog = e.page.locator("[data-slot=dialog-content]");
  await e.btn("Remove background").click();
  await dialog.waitFor();
  await dialog.locator("button:has-text('Download')").click();
  await cancel.waitFor({ state: "visible" }); // the app's download is copying

  // A second download, sent through the same invoke the app uses, with its own progress channel.
  await e.page.evaluate(() => {
    const w = window as any;
    w.__second = { reports: [] as unknown[], outcome: null as unknown };
    const id = w.__TAURI_INTERNALS__.transformCallback((m: { message: unknown }) => w.__second.reports.push(m.message));
    w.__TAURI_INTERNALS__.invoke("editor_download_background_model", { onProgress: { id } }).then(
      (o: unknown) => (w.__second.outcome = o),
      (err: unknown) => (w.__second.outcome = `error: ${String(err)}`),
    );
  });
  const second = () => e.page.evaluate(() => JSON.parse(JSON.stringify((window as any).__second)) as { reports: unknown[]; outcome: unknown });
  await e.idle();
  expect(await second(), "while the first copies, the second waits: no report, no outcome").toEqual({ reports: [], outcome: null });

  await e.backend((b) => b.release("editor_download_background_model"));
  const after = await e.until(second, (s) => s.outcome !== null);
  expect(after, "once the first has cached the model, the second answers done without copying").toEqual({ reports: [], outcome: "done" });
  expect(await e.backend((b) => b.modelDownloaded)).toBe(true);
  expect(await e.until(async () => (await e.actions()).at(-1), (a) => a === "Remove background"), "the app's own removal still lands").toBe(
    "Remove background",
  );
});

e2e("[SPM-93] effect sliders show their value fill and thumb as soon as their panel opens, and the thumb stays inside the slider box at min and max", async (e) => {
  await e.openImage(FIX.photo);
  await e.page.locator(".editor-layers-list li").first().click();
  await e.toolTab("Effects");
  await e.tool("Glow").click();
  const labels = ["Radius", "Softness", "Opacity"];
  // The thumb's and the fill's boxes against the slider's own box (one reading for every check below).
  const geometry = (control: Locator) =>
    control.evaluate((el) => {
      const r = (s: string) => el.querySelector(s)!.getBoundingClientRect();
      const t = r("[data-slot=slider-thumb]"), f = r("[data-slot=slider-range]"), root = el.getBoundingClientRect();
      const pad = parseFloat(getComputedStyle(el.querySelector("[data-slot=slider-track]")!.parentElement!).paddingLeft);
      return { pad, thumbW: t.width, thumbH: t.height, fillW: f.width, fillH: f.height, thumbL: t.left, thumbR: t.right, thumbC: t.left + t.width / 2, fillR: f.right, rootL: root.left, rootR: root.right };
    });
  // Visible on first show, before any interaction: Base UI's edge alignment kept both hidden until it had
  // measured the track, which never happened for a slider mounted in a hidden tab panel (owner, 2026-12-04).
  const shown = async () => {
    for (const label of labels) {
      const { control } = await sliderRow(e, "Glow settings", label);
      for (const part of ["[data-slot=slider-thumb]", "[data-slot=slider-range]"])
        expect(await control.locator(part).evaluate((el) => getComputedStyle(el).visibility), `${label} ${part}`).toBe("visible");
      const input = control.locator("input[type=range]");
      const value = Number(await input.inputValue());
      const min = Number(await input.getAttribute("min"));
      const geo = await geometry(control);
      expect(geo.pad * 2, `${label}: the track's inset is half the thumb width (slider.tsx px-2)`).toBe(geo.thumbW);
      expect(geo.thumbW, `${label}: the thumb has a box`).toBeGreaterThan(0);
      expect(geo.thumbH, `${label}: the thumb has a box`).toBeGreaterThan(0);
      expect(geo.fillH, `${label}: the fill has a box`).toBeGreaterThan(0);
      if (value > min) expect(geo.fillW, `${label}: the value ${value} is above the minimum ${min}, so the fill has width`).toBeGreaterThan(0);
      expect(Math.abs(geo.fillR - geo.thumbC), `${label}: the fill ends under the thumb's centre`).toBeLessThanOrEqual(1);
      expect(geo.thumbL, `${label}: the thumb lies inside the slider box`).toBeGreaterThanOrEqual(geo.rootL - 0.5);
      expect(geo.thumbR, `${label}: the thumb lies inside the slider box`).toBeLessThanOrEqual(geo.rootR + 0.5);
    }
  };
  await shown();
  for (const label of labels) {
    const { control, field } = await sliderRow(e, "Glow settings", label);
    const input = control.locator("input[type=range]");
    for (const value of [(await input.getAttribute("min"))!, (await input.getAttribute("max"))!]) {
      await field.click();
      await field.fill(value);
      await field.press("Enter");
      const geo = await geometry(control);
      // the fill ends under the thumb's centre; the thumb stays inside the slider's own box, clear of the value field
      expect(Math.abs(geo.fillR - geo.thumbC)).toBeLessThanOrEqual(1);
      expect(geo.thumbL).toBeGreaterThanOrEqual(geo.rootL - 0.5);
      expect(geo.thumbR).toBeLessThanOrEqual(geo.rootR + 0.5);
      expect(geo.thumbR).toBeLessThan((await field.boundingBox())!.x);
    }
  }
  // switching tabs away and back keeps them shown
  await e.toolTab("Select");
  await e.toolTab("Effects");
  await e.tool("Glow").click();
  await shown();
});

e2e("[SPM-112] a number field's unit (Tolerance %, Brush px) sits on the field's own line, right of the input", async (e) => {
  await e.openImage(FIX.photo);
  const cases: [string, string, string][] = [["Select", "Wand", "Tolerance"], ["Paint", "Erase", "Brush"]];
  for (const [tab, tool, label] of cases) {
    await e.toolTab(tab as "Select" | "Paint");
    await e.tool(tool).click();
    const geo = await e.page.evaluate((name) => {
      const lab = [...document.querySelectorAll(".editor-tools label.editor-field")].find((l) => (l.textContent ?? "").trim().startsWith(name))!;
      const input = lab.querySelector("input")!.getBoundingClientRect();
      const node = [...lab.childNodes].reverse().find((n) => n.nodeType === 3 && (n.textContent ?? "").trim())!;
      const range = document.createRange();
      range.selectNodeContents(node);
      const t = range.getBoundingClientRect();
      return { iTop: input.top, iBottom: input.bottom, iRight: input.right, tTop: t.top, tBottom: t.bottom, tLeft: t.left };
    }, label);
    expect(geo.tTop, `${label}: unit top within the input's rows`).toBeLessThan(geo.iBottom);
    expect(geo.tBottom, `${label}: unit bottom within the input's rows`).toBeGreaterThan(geo.iTop);
    expect(geo.tLeft, `${label}: unit right of the input`).toBeGreaterThanOrEqual(geo.iRight - 0.5);
  }
});
