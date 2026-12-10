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
    // A trackpad swipe: ten small two-axis deltas make one step, not ten.
    const swipe = Array.from({ length: 10 }, () => ({ deltaX: 1, deltaY: -10.5 }));
    expect(await wheel(field, swipe)).toEqual(swipe.map(() => true));
    await e.settle(80);
    expect(await read(), `${label}: ten small trackpad deltas are one step`).toBe(start + 1);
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
