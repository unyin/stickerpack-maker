// SPM-118 (owner decision 2026-12-10): scroll over a number field or a whole
// slider row steps its value in whole steps, and never scrolls the panel.
// Synthetic wheel events stand for the mouse wheel (a whole 100px notch) and
// the trackpad (many small two-axis deltas); `defaultPrevented` is what keeps
// the panel still.
import { expect } from "bun:test";
import type { Locator } from "playwright-core";
import { e2e } from "./harness/test";
import { FIX, type Ed } from "./harness/editor";

const NOTCH = { deltaY: -100 };
const nextStyle = (e: Ed) => e.page.evaluate(() => JSON.parse(JSON.stringify((globalThis as any).__spmController.nextStyle)));

/** Dispatch wheel events (one init each) at `target`'s centre or at an offset; resolves with each event's defaultPrevented. */
async function wheel(target: Locator, inits: object[], at?: { x: number; y: number }): Promise<boolean[]> {
  return target.evaluate(
    (el, [list, off]) => {
      const r = el.getBoundingClientRect();
      const o = off as { x: number; y: number } | null;
      const clientX = o ? r.left + o.x : r.left + r.width / 2;
      const clientY = o ? r.top + o.y : r.top + r.height / 2;
      return (list as object[]).map((i) => {
        const hit = document.elementFromPoint(clientX, clientY) ?? el;
        const ev = new WheelEvent("wheel", { bubbles: true, cancelable: true, clientX, clientY, deltaMode: 0, ...i });
        hit.dispatchEvent(ev);
        return ev.defaultPrevented;
      });
    },
    [inits, at ?? null] as const,
  );
}

e2e("[SPM-118] hovering the Text tab's Size and Outline width: a notch steps by one without focus, up increases, the panel never scrolls", async (e) => {
  await e.openImage(FIX.photo);
  await e.toolTab("Text");
  for (const [label, read] of [
    ["Font size", async () => (await nextStyle(e)).fontSize],
    ["Text outline width", async () => (await nextStyle(e)).outline?.width ?? 0],
  ] as const) {
    const field = e.field(label);
    const start = await read();
    expect(await wheel(field, [NOTCH])).toEqual([true]);
    await e.settle(80);
    expect(await read(), `${label}: a notch up is one step`).toBe(start + 1);
    expect(await field.inputValue()).toBe(String(start + 1));
    expect(await e.page.evaluate(() => document.activeElement?.tagName === "INPUT")).toBe(false);
    await wheel(field, [{ deltaY: 100 }]);
    await e.settle(80);
    expect(await read(), `${label}: a notch down is one step back`).toBe(start);
    // A trackpad swipe: eight small two-axis deltas (12 px in all) make one step, not eight.
    const swipe = Array.from({ length: 8 }, () => ({ deltaX: 1, deltaY: -1.5 }));
    expect(await wheel(field, swipe)).toEqual(swipe.map(() => true));
    await e.settle(80);
    expect(await read(), `${label}: eight small trackpad deltas are one step`).toBe(start + 1);
  }
  // At the range limit the event is still swallowed.
  const outline = e.field("Text outline width");
  await outline.fill("0");
  await outline.press("Enter");
  await e.settle(80);
  expect(await wheel(outline, [{ deltaY: 100 }])).toEqual([true]);
  expect(await outline.inputValue()).toBe("0");
  // Typed (uncommitted) text at a limit still commits when scrolled toward it.
  await outline.fill("5");
  await outline.press("Enter");
  await e.settle(80);
  expect((await nextStyle(e)).outline?.width).toBe(5);
  await outline.fill("0");
  expect(await wheel(outline, [{ deltaY: 100 }])).toEqual([true]);
  await e.settle(80);
  expect(await outline.inputValue()).toBe("0");
  expect((await nextStyle(e)).outline?.width ?? 0).toBe(0);
});

e2e("[SPM-118] a focused number field scrolled shows the new value and blur keeps it", async (e) => {
  await e.openImage(FIX.photo);
  await e.toolTab("Text");
  const field = e.field("Font size");
  const start = Number(await field.inputValue());
  await field.click();
  await wheel(field, [NOTCH]);
  await e.settle(80);
  expect(await field.inputValue()).toBe(String(start + 1));
  await e.page.locator(".editor-tool-section:not([hidden]) .editor-tool-section-title").first().click();
  await e.settle(80);
  expect(await field.inputValue()).toBe(String(start + 1));
  expect((await nextStyle(e)).fontSize).toBe(start + 1);
});

e2e("[SPM-118] the whole slider row captures scroll (name, gaps, ends, limits), and a focused box follows a scrolled slider", async (e) => {
  await e.openImage(FIX.photo);
  await e.page.locator(".editor-layers-list li").first().click();
  await e.toolTab("Effects");
  await e.tool("Outline").click();
  const root = e.page.locator('[role=group][aria-label="Outline settings"]');
  const row = root.locator("label.editor-slider").first();
  const range = root.locator('input[type=range][aria-label="Width"]');
  const field = root.locator('input[aria-label="Width value"]');
  const box = (await row.boundingBox())!;
  // Every corner and edge point of the row, wherever the layout leaves a gap.
  const points = [
    { x: 1, y: 1 },
    { x: box.width - 1, y: 1 },
    { x: 1, y: box.height - 1 },
    { x: box.width - 1, y: box.height - 1 },
    { x: box.width / 2, y: 1 },
    { x: box.width / 2, y: box.height - 1 },
    { x: box.width / 2, y: box.height / 2 },
  ];
  for (const p of points) {
    expect(await wheel(row, [{ deltaY: 0, deltaX: 3 }, NOTCH, { deltaY: 100 }], p), `row point ${p.x},${p.y}`).toEqual([true, true, true]);
  }
  await e.settle(150);
  // 7 points, one notch up and one down each: net unchanged (8).
  expect(await range.inputValue()).toBe("8");
  // At the max an up notch changes nothing but is still swallowed.
  await field.fill("100");
  await field.press("Enter");
  await e.settle(150);
  expect(await wheel(row, [NOTCH, NOTCH])).toEqual([true, true]);
  expect(await range.inputValue()).toBe("100");
  // A focused box follows a scrolled slider; blur keeps the scrolled value.
  await field.click();
  await wheel(row, [{ deltaY: 100 }, { deltaY: 100 }]);
  await e.settle(150);
  expect(await field.inputValue()).toBe("98");
  expect(await range.inputValue()).toBe("98");
  await e.page.locator(".editor-tool-section:not([hidden]) .editor-tool-section-title").click();
  await e.settle(300);
  expect(await field.inputValue()).toBe("98");
  expect(await range.inputValue()).toBe("98");
  expect(((await e.metas("editor_apply_effect")).at(-1) as any).effect.width).toBe(98);
});

e2e("[SPM-118] no gap between slider rows leaks scroll to the panel", async (e) => {
  await e.openImage(FIX.photo);
  await e.page.locator(".editor-layers-list li").first().click();
  await e.toolTab("Effects");
  await e.tool("Glow").click();
  const rows = e.page.locator('[role=group][aria-label="Glow settings"] label.editor-slider');
  const a = (await rows.nth(0).boundingBox())!;
  const b = (await rows.nth(1).boundingBox())!;
  expect(b.y - (a.y + a.height), "rows touch: no pixel between them is owned by no row").toBeLessThanOrEqual(0.5);
  const mid = (a.y + a.height + b.y) / 2 - a.y;
  expect(await wheel(rows.nth(0), [{ deltaY: 0, deltaX: 3 }, { deltaY: 100 }, NOTCH], { x: a.width / 2, y: mid })).toEqual([true, true, true]);
  expect(await wheel(rows.nth(0), [NOTCH], { x: a.width / 2, y: mid - 0.5 })).toEqual([true]);
  expect(await wheel(rows.nth(0), [NOTCH], { x: a.width / 2, y: mid + 0.5 })).toEqual([true]);
});

e2e("[SPM-118] a scroll over a box with typed text steps from valid text, else from the committed value", async (e) => {
  await e.openImage(FIX.photo);
  await e.page.locator(".editor-layers-list li").first().click();
  await e.toolTab("Effects");
  await e.tool("Outline").click();
  const root = e.page.locator('[role=group][aria-label="Outline settings"]');
  const row = root.locator("label.editor-slider").first();
  const field = root.locator('input[aria-label="Width value"]');
  await field.click();
  await field.fill("20");
  await wheel(row, [NOTCH]);
  await e.settle(100);
  expect(await field.inputValue(), "valid typed text is the base").toBe("21");
  await field.fill("abc");
  await wheel(row, [{ deltaY: 100 }]);
  await e.settle(100);
  expect(await field.inputValue(), "garbage falls back to the committed value").toBe("20");
});

e2e("[SPM-118] a scrolled number field keeps focus: a field clicked into stays focused, scrolling or not", async (e) => {
  await e.openImage(FIX.photo);
  await e.toolTab("Text");
  const focusedLabel = () => e.page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? "");
  for (const label of ["Font size", "Text outline width"]) {
    const field = e.field(label);
    await field.click();
    expect(await focusedLabel()).toBe(label);
    await wheel(field, [NOTCH, NOTCH]);
    await e.settle(150);
    expect(await focusedLabel(), `${label} keeps focus after scrolled steps`).toBe(label);
    // Typing and Enter still behave as before: the commit gives focus up.
    await field.fill("12");
    await field.press("Enter");
    await e.settle(100);
    expect(await focusedLabel(), `${label}: a typed Enter still blurs`).toBe("");
  }
  for (const [tab, label] of [["Paint", "Brush"], ["Select", "Tolerance"]] as const) {
    await e.toolTab(tab);
    const field = e.field(label);
    await field.click();
    await wheel(field, [NOTCH]);
    await e.settle(100);
    expect(await focusedLabel(), `${label} keeps focus after a scrolled step`).toBe(label);
  }
});

e2e("[SPM-118] a wheel over a tooltip acts as if it were not there: the control beneath steps, the event is cancelled", async (e) => {
  await e.openImage(FIX.photo);
  await e.page.locator(".editor-layers-list li").first().click();
  await e.toolTab("Effects");
  await e.tool("Outline").click();
  const root = e.page.locator('[role=group][aria-label="Outline settings"]');
  const row = root.locator("label.editor-slider").first();
  const range = root.locator('input[type=range][aria-label="Width"]');
  const start = Number(await range.inputValue());
  // Open a tooltip that overlaps the row: hover a control, then dispatch at the popup itself.
  await e.hoverTip(e.tool("Outline"));
  const result = await e.page.evaluate(
    ([rowBox]) => {
      const popup = document.querySelector("[data-slot=tooltip-content]") as HTMLElement;
      // Park the popup over the slider row so the point under it is the row.
      const positioner = popup.parentElement as HTMLElement;
      const r = (rowBox as { x: number; y: number; width: number; height: number });
      positioner.style.transform = "none";
      positioner.style.position = "fixed";
      positioner.style.left = `${r.x + 2}px`;
      positioner.style.top = `${r.y}px`;
      const p = popup.getBoundingClientRect();
      const x = p.left + p.width / 2;
      const y = r.y + r.height / 2;
      const hit = document.elementFromPoint(x, y);
      const ev = new WheelEvent("wheel", { bubbles: true, cancelable: true, clientX: x, clientY: y, deltaY: -100 });
      (hit ?? popup).dispatchEvent(ev);
      return { onPopup: !!hit && popup.contains(hit), prevented: ev.defaultPrevented };
    },
    [await row.boundingBox()] as const,
  );
  await e.settle(150);
  expect(result.onPopup, "the popup really sits under the pointer").toBe(true);
  expect(result.prevented).toBe(true);
  expect(Number(await range.inputValue()), "the slider under the tooltip stepped").toBe(start + 1);
  expect(await e.page.locator("[data-slot=tooltip-content][data-open]").count(), "the wheel closed the tooltip").toBe(0);
});

e2e("[SPM-118] a burst of scrolls on Text Size is one undo step; a pause over a second splits it", async (e) => {
  await e.openImage(FIX.photo);
  await e.addText("burst");
  const size = e.field("Font size");
  const start = Number(await size.inputValue());
  const trail = async () => (await e.actions()).filter((a) => a === "Restyle text").length;
  const layerSize = async () => (await e.sessionDoc()).layers.find((l: any) => l.kind === "text")!.fontSize;
  for (let i = 0; i < 5; i++) {
    await wheel(size, [NOTCH]);
    await e.settle(60);
  }
  await e.settle(300);
  expect(await layerSize(), "every step updated the layer live").toBe(start + 5);
  expect(await trail(), "five steps, one history entry").toBe(1);
  await e.btn("Undo").click();
  await e.settle(300);
  expect(await layerSize(), "one undo restores the pre-scroll size").toBe(start);
  // Redo, then a pause splits a second burst off.
  await e.btn("Redo").click();
  await e.settle(300);
  await wheel(size, [NOTCH]);
  await e.settle(1200);
  await wheel(size, [NOTCH]);
  await e.settle(300);
  expect(await layerSize()).toBe(start + 7);
  await e.btn("Undo").click();
  await e.settle(300);
  expect(await layerSize(), "a pause over 1 s makes a separate entry").toBe(start + 6);
  // Scrolling a different control ends the burst too.
  await e.btn("Redo").click();
  await e.settle(300);
  await wheel(size, [NOTCH]);
  await e.settle(100);
  await wheel(e.field("Text outline width"), [NOTCH]);
  await e.settle(100);
  await wheel(size, [NOTCH]);
  await e.settle(300);
  expect(await trail()).toBe(2 + 1 + 3);
});

e2e("[SPM-118] a tooltip popping up under the pointer does not end a scroll burst; stacked tooltips do not loop", async (e) => {
  await e.openImage(FIX.photo);
  await e.addText("tip");
  const size = e.field("Font size");
  const start = Number(await size.inputValue());
  const trail = async () => (await e.actions()).filter((a) => a === "Restyle text").length;
  // The tooltip opens only after its 2 s delay, longer than a burst's 1 s pause: open it first.
  await e.hoverTip(e.btn("Undo"));
  await wheel(size, [NOTCH]);
  await e.settle(80);
  // The pointer "leaves" the label onto the popup, as a tooltip appearing under it does.
  await e.page.evaluate(() => {
    const popup = document.querySelector("[data-slot=tooltip-content]") as HTMLElement;
    const label = document.querySelector('input[aria-label="Font size"]')!.closest("label")!;
    label.dispatchEvent(new PointerEvent("pointerleave", { relatedTarget: popup }));
  });
  await wheel(size, [NOTCH]);
  await e.settle(300);
  expect(await trail(), "one burst on one control is one history entry").toBe(1);
  // Two stacked popups: a wheel on each must terminate (no mutual forwarding).
  const done = await e.page.evaluate(() => {
    const popup = document.querySelector("[data-slot=tooltip-content]") as HTMLElement;
    const positioner = popup.parentElement as HTMLElement;
    const twin = positioner.cloneNode(true) as HTMLElement;
    positioner.after(twin);
    const r = popup.getBoundingClientRect();
    const x = r.left + r.width / 2;
    const y = r.top + r.height / 2;
    for (const p of document.querySelectorAll("[data-slot=tooltip-content]")) {
      p.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, clientX: x, clientY: y, deltaY: 1 }));
    }
    twin.remove();
    return true;
  });
  expect(done).toBe(true);
  expect(Number(await size.inputValue())).toBe(start + 2);
});

e2e("[SPM-118] the outline colour is kept when the width reaches 0 (scroll or typing) and comes back when the width rises again (owner 2026-12-10)", async (e) => {
  await e.openImage(FIX.photo);
  await e.toolTab("Text");
  const width = e.field("Text outline width");
  const picker = e.field("Text outline colour");
  await picker.fill("#00ff00");
  // Scroll up from 0 to 1: the chosen colour is used.
  await wheel(width, [NOTCH]);
  await e.settle(80);
  expect((await nextStyle(e)).outline).toEqual({ color: "#00ff00", width: 1 });
  // Scroll down to 0: no outline, but the picker keeps its colour.
  await wheel(width, [{ deltaY: 100 }]);
  await e.settle(80);
  expect((await nextStyle(e)).outline).toBeNull();
  expect(await picker.inputValue()).toBe("#00ff00");
  await wheel(width, [NOTCH]);
  await e.settle(80);
  expect((await nextStyle(e)).outline).toEqual({ color: "#00ff00", width: 1 });
  // Typing 0 does the same.
  await width.fill("0");
  await width.press("Enter");
  await e.settle(80);
  expect((await nextStyle(e)).outline).toBeNull();
  expect(await picker.inputValue()).toBe("#00ff00");
  await width.fill("4");
  await width.press("Enter");
  await e.settle(80);
  expect((await nextStyle(e)).outline).toEqual({ color: "#00ff00", width: 4 });
});

e2e("[SPM-118] a fast scroll over Size keeps the field enabled and loses no step while the restyle draws", async (e) => {
  await e.openImage(FIX.photo);
  await e.toolTab("Text");
  await e.addText("fast");
  const size = e.field("Font size");
  const start = Number(await size.inputValue());
  let everDisabled = false;
  await e.page.exposeFunction("__spmSeenDisabled", () => (everDisabled = true));
  await e.page.evaluate(() => {
    const input = document.querySelector('input[aria-label="Font size"]') as HTMLInputElement;
    new MutationObserver(() => input.disabled && (globalThis as any).__spmSeenDisabled()).observe(input, { attributes: true, attributeFilter: ["disabled"] });
  });
  // Ten notches in a row, faster than a text render finishes.
  expect(await wheel(size, Array.from({ length: 10 }, () => NOTCH))).toEqual(Array.from({ length: 10 }, () => true));
  await e.settle(1500);
  expect(everDisabled, "the field never went disabled while scrolling").toBe(false);
  expect(await size.inputValue()).toBe(String(start + 10));
  const layers = (await e.sessionDoc()).layers.filter((l) => l.kind === "text") as { fontSize: number }[];
  expect(layers[0].fontSize, "the layer holds the final scrolled size").toBe(start + 10);
  expect((await e.actions()).filter((a) => a === "Restyle text").length, "ten steps, one history entry").toBe(1);
  await e.btn("Undo").click();
  await e.settle(500);
  expect(await size.inputValue(), "one undo returns Size to the start").toBe(String(start));
});

e2e("[SPM-118] Size then Outline width scrolled mid-run are two history entries, each undo restores its own control", async (e) => {
  await e.openImage(FIX.photo);
  await e.toolTab("Text");
  await e.addText("two");
  const size = e.field("Font size");
  const width = e.field("Text outline width");
  const start = Number(await size.inputValue());
  const startWidth = Number(await width.inputValue());
  const layer = async () => (await e.sessionDoc()).layers.find((l: any) => l.kind === "text") as any;
  await wheel(size, Array.from({ length: 4 }, () => NOTCH));
  await wheel(width, Array.from({ length: 3 }, () => NOTCH)); // straight away, while Size's restyle still draws
  await e.settle(1500);
  expect((await layer()).fontSize).toBe(start + 4);
  expect((await layer()).outline?.width ?? 0).toBe(startWidth + 3);
  expect((await e.actions()).filter((a) => a === "Restyle text").length, "one entry per control").toBe(2);
  await e.btn("Undo").click();
  await e.settle(500);
  expect((await layer()).outline?.width ?? 0, "the first undo restores Outline width").toBe(startWidth);
  expect((await layer()).fontSize, "and leaves Size").toBe(start + 4);
  await e.btn("Undo").click();
  await e.settle(500);
  expect((await layer()).fontSize, "the second undo restores Size").toBe(start);
});
