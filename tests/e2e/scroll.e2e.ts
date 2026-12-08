// SPM-114: scroll on the canvas. A synthetic wheel event stands for the mouse
// wheel, the trackpad scroll and Chromium's trackpad pinch (ctrl+wheel with
// small deltas). WebKit's gesturestart/gesturechange path cannot run in
// Chromium; its scale math is unit-tested (tests/editor-scroll.test.ts) and
// the real check is the owner's, on the Mac's trackpad.
import { expect } from "bun:test";
import { e2e } from "./harness/test";
import { FIX, type Ed } from "./harness/editor";
import { Pm } from "./harness/pack-manager";
import type { ScrollMode } from "../../src/api";

/** Choose the mode through Settings' own select, then open the photo in the Editor. */
async function openWith(e: Ed, mode: ScrollMode): Promise<Pm> {
  const pm = new Pm(e);
  await pm.showSettings();
  await pm.card("Scroll on the canvas").locator("select").selectOption(mode);
  await pm.settle(150);
  expect(await pm.page.evaluate(() => (window as any).__e2e.backend.scrollMode), "the choice reached the config").toBe(mode);
  await e.tab("Editor");
  await e.openImage(FIX.photo);
  return pm;
}

/** Dispatch one wheel event on the canvas at the centre of the document. */
async function wheel(e: Ed, init: { deltaX?: number; deltaY: number; deltaMode?: number; ctrlKey?: boolean; metaKey?: boolean }): Promise<void> {
  const c = await e.toClient(256, 256);
  await e.page.evaluate(
    ([x, y, i]) => {
      const target = document.querySelector(".editor-canvas .konvajs-content")!;
      target.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, clientX: x, clientY: y, ...i }));
    },
    [c.x, c.y, init] as const,
  );
  await e.settle(60);
}

const MOUSE = { deltaY: -120 };
const TRACKPAD = { deltaX: 12, deltaY: 30 };

e2e("[SPM-114] Zoom: a plain wheel and a trackpad scroll zoom (today's behaviour)", async (e) => {
  await openWith(e, "zoom");
  const v0 = await e.view();
  await wheel(e, MOUSE);
  const v1 = await e.view();
  expect(v1.scale, "the wheel zooms in").toBeGreaterThan(v0.scale);
  await wheel(e, TRACKPAD);
  const v2 = await e.view();
  expect(v2.scale, "a trackpad scroll (down) zooms out in Zoom mode").toBeLessThan(v1.scale);
});

e2e("[SPM-114] Pan: every scroll pans by its deltas, as a hand move; Reset view re-fits", async (e) => {
  await openWith(e, "pan");
  const fitted = await e.view();
  const before = await e.zoomText();
  await wheel(e, { deltaX: 12, deltaY: 30 });
  const v1 = await e.view();
  expect(v1.scale, "panning never zooms").toBeCloseTo(fitted.scale, 6);
  expect(v1.x - fitted.x, "scroll right moves the content left by deltaX").toBeCloseTo(-12, 0);
  expect(v1.y - fitted.y, "scroll down moves the content up by deltaY").toBeCloseTo(-30, 0);
  expect(await e.zoomText()).toBe(before);
  // A mouse notch pans too in Pan mode.
  await wheel(e, MOUSE);
  const v2 = await e.view();
  expect(v2.scale).toBeCloseTo(fitted.scale, 6);
  expect(v2.y - v1.y, "a wheel notch pans by its deltaY").toBeCloseTo(120, 0);
  // A hand move: a resize does not re-fit it; Reset view does.
  await e.page.setViewportSize({ width: 1180, height: 760 });
  await e.settle(300);
  const kept = await e.view();
  expect(kept.x, "an automatic fit never overrides a scroll pan").toBeCloseTo(v2.x, 0);
  await e.btn("Reset view").click();
  await e.settle(200);
  const reset = await e.view();
  expect(Math.abs(reset.x - v2.x) + Math.abs(reset.y - v2.y), "Reset view re-fits").toBeGreaterThan(5);
});

e2e("[SPM-114] Pan: Ctrl+wheel and a pinch zoom; the zoom readout follows; the pointer's document point holds", async (e) => {
  await openWith(e, "pan");
  const v0 = await e.view();
  await wheel(e, { ...MOUSE, ctrlKey: true });
  const v1 = await e.view();
  expect(v1.scale, "Ctrl+wheel zooms in").toBeGreaterThan(v0.scale);
  expect(await e.zoomText()).toBe(`${Math.round(v1.scale * 100)}%`);
  await wheel(e, { ...MOUSE, metaKey: true });
  expect((await e.view()).scale, "Cmd+wheel zooms in").toBeGreaterThan(v1.scale);
  // Chromium's pinch: ctrl+wheel with small fractional deltas, smooth not stepped.
  const p0 = await e.view();
  await wheel(e, { ctrlKey: true, deltaY: -2.5 });
  const p1 = await e.view();
  expect(p1.scale / p0.scale, "a small pinch event is a small zoom").toBeGreaterThan(1);
  expect(p1.scale / p0.scale, "and well under a wheel step (1.1)").toBeLessThan(1.1);
  await wheel(e, { ctrlKey: true, deltaY: 2.5 });
  expect((await e.view()).scale, "pinching back in the other direction zooms out").toBeLessThan(p1.scale);
  const c = await e.toClient(256, 256);
  const r = await e.canvasRect();
  const doc = (v: { scale: number; x: number; y: number }) => ({ x: (c.x - r.x - v.x) / v.scale, y: (c.y - r.y - v.y) / v.scale });
  const a = doc(p0);
  const b = doc(p1);
  expect(Math.abs(a.x - b.x) + Math.abs(a.y - b.y), "the pinch centre's document point stays under the pointer").toBeLessThan(1);
});

e2e("[SPM-114] Adaptive: a mouse notch zooms, a trackpad scroll pans, a pinch zooms", async (e) => {
  await openWith(e, "adaptive");
  const v0 = await e.view();
  await wheel(e, MOUSE);
  const v1 = await e.view();
  expect(v1.scale, "a whole 120-pixel notch is a wheel: zoom").toBeGreaterThan(v0.scale);
  await e.settle(300);
  await wheel(e, { deltaX: 4, deltaY: 9.5 });
  const v2 = await e.view();
  expect(v2.scale, "small fractional two-axis deltas are a trackpad: pan, no zoom").toBeCloseTo(v1.scale, 6);
  expect(v2.x - v1.x).toBeCloseTo(-4, 0);
  expect(v2.y - v1.y).toBeCloseTo(-9.5, 0);
  await wheel(e, { ctrlKey: true, deltaY: -3.5 });
  expect((await e.view()).scale, "a pinch zooms in every mode").toBeGreaterThan(v2.scale);
});

e2e("[SPM-114] Settings: Scroll on the canvas offers Adaptive, Pan and Zoom, and says Adaptive can be unreliable", async (e) => {
  const pm = new Pm(e);
  await pm.showSettings();
  const card = pm.card("Scroll on the canvas");
  expect(await card.locator("select").inputValue(), "the fake config starts on Zoom, the Windows default").toBe("zoom");
  expect(await card.locator("option").allInnerTexts()).toEqual([
    "Adaptive (guess mouse or trackpad)",
    "Pan (scroll moves the canvas)",
    "Zoom (scroll zooms)",
  ]);
  expect(await card.locator("p.muted").innerText()).toContain("unreliable");
});
