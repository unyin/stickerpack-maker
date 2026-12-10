// Canvas scroll, trackpad and pinch rules (SPM-114): the wheel guess, the
// (setting, event) -> action map, and the pinch scale math.
import { expect, test } from "bun:test";
import { panDelta } from "../src/lib/wheel-units";
import { pinchFactor, looksLikeTrackpad, wheelAction, type WheelLike } from "../src/editor/view/scroll";
import type { ScrollMode } from "../src/api";
import { ZOOM_STEP, MAX_ZOOM, MIN_ZOOM, panBy, scaleAround, zoomAround } from "../src/editor/view/geometry";

const ev = (o: Partial<WheelLike>): WheelLike => ({ deltaX: 0, deltaY: 0, deltaMode: 0, ctrlKey: false, metaKey: false, ...o });
const mouse = ev({ deltaY: 100, wheelDeltaY: -120 });
const trackpad = ev({ deltaY: 7, deltaX: 3 });
/** Classify once, then map: what the stage does. */
const act = (mode: ScrollMode, e: WheelLike, recent = false) => wheelAction(mode, e, looksLikeTrackpad(e, recent));

test("the guess: lines and pages, big whole steps and 120-multiples are a mouse wheel", () => {
  expect(looksLikeTrackpad(ev({ deltaY: 3, deltaMode: 1 }))).toBe(false);
  expect(looksLikeTrackpad(ev({ deltaY: 1, deltaMode: 2 }))).toBe(false);
  expect(looksLikeTrackpad(mouse)).toBe(false);
  expect(looksLikeTrackpad(ev({ deltaY: -120, wheelDeltaY: 120 }))).toBe(false);
  expect(looksLikeTrackpad(ev({ deltaY: -300 }))).toBe(false);
});

test("the guess: horizontal, fractional and small deltas are a trackpad", () => {
  expect(looksLikeTrackpad(trackpad)).toBe(true);
  expect(looksLikeTrackpad(ev({ deltaX: 1 }))).toBe(true);
  expect(looksLikeTrackpad(ev({ deltaY: 12.5 }))).toBe(true);
  expect(looksLikeTrackpad(ev({ deltaY: 8 }))).toBe(true);
  // A trackpad's wheelDeltaY is 3x its pixel delta: 120 here is not a mouse notch.
  expect(looksLikeTrackpad(ev({ deltaY: -40, wheelDeltaY: 120 }))).toBe(true);
});

test("the guess: a trackpad moments ago keeps a large flick delta a trackpad", () => {
  expect(looksLikeTrackpad(ev({ deltaY: 90 }), true)).toBe(true);
  expect(looksLikeTrackpad(ev({ deltaY: 90 }), false)).toBe(false);
  expect(looksLikeTrackpad(ev({ deltaY: 3, deltaMode: 1 }), true)).toBe(false); // lines are never a trackpad
});

test("Zoom: a plain scroll zooms, a trackpad pinch zooms smoothly", () => {
  expect(act("zoom", mouse)).toBe("zoom");
  expect(act("zoom", trackpad)).toBe("zoom");
  expect(act("zoom", ev({ ctrlKey: true, deltaY: -2.5 }))).toBe("pinch");
  expect(act("zoom", ev({ ctrlKey: true, deltaY: -120, wheelDeltaY: 120 }))).toBe("zoom");
});

test("Pan: every plain scroll pans, Cmd/Ctrl zooms", () => {
  expect(act("pan", mouse)).toBe("pan");
  expect(act("pan", trackpad)).toBe("pan");
  expect(act("pan", { ...mouse, ctrlKey: true })).toBe("zoom");
  expect(act("pan", { ...mouse, metaKey: true })).toBe("zoom");
  expect(act("pan", ev({ metaKey: true, deltaY: 4.5 }))).toBe("pinch");
  expect(act("pan", ev({ ctrlKey: true, deltaY: -2.5 }))).toBe("pinch");
});

test("Adaptive: a wheel zooms, a trackpad pans, a pinch zooms", () => {
  expect(act("adaptive", mouse)).toBe("zoom");
  expect(act("adaptive", trackpad)).toBe("pan");
  expect(act("adaptive", ev({ ctrlKey: true, deltaY: 3.2 }))).toBe("pinch");
  expect(act("adaptive", { ...mouse, ctrlKey: true })).toBe("zoom");
});

test("panDelta scales line and page deltas to pixels", () => {
  expect(panDelta(ev({ deltaX: 5, deltaY: -7 }))).toEqual({ x: 5, y: -7 });
  expect(panDelta(ev({ deltaY: 3, deltaMode: 1 })).y).toBeGreaterThan(3);
  expect(panDelta(ev({ deltaY: 1, deltaMode: 2 })).y).toBeGreaterThan(panDelta(ev({ deltaY: 1, deltaMode: 1 })).y);
});

test("panBy moves the view by the delta and keeps the scale", () => {
  expect(panBy({ scale: 2, x: 10, y: 20 }, -4, 6)).toEqual({ scale: 2, x: 6, y: 26 });
});

test("pinchFactor: negative deltaY zooms in, positive out, continuous and capped", () => {
  expect(pinchFactor(-5)).toBeGreaterThan(1);
  expect(pinchFactor(5)).toBeLessThan(1);
  expect(pinchFactor(0)).toBe(1);
  expect(pinchFactor(-2) * pinchFactor(2)).toBeCloseTo(1, 12);
  expect(pinchFactor(-5000)).toBe(pinchFactor(-50));
});

test("pinchFactor never zooms further than one wheel notch per event, either way", () => {
  expect(pinchFactor(-50)).toBeCloseTo(ZOOM_STEP, 12);
  expect(pinchFactor(50)).toBeCloseTo(1 / ZOOM_STEP, 12);
  expect(pinchFactor(-1e6)).toBe(ZOOM_STEP);
  expect(pinchFactor(1e6)).toBe(1 / ZOOM_STEP);
  expect(pinchFactor(-9)).toBeLessThanOrEqual(ZOOM_STEP);
});

test("WebKit gesture scale maps onto the gesture's starting view and keeps the centre fixed", () => {
  const start = { scale: 1, x: 40, y: 30 };
  const centre = { x: 200, y: 100 };
  const spread = scaleAround(start, centre, 2);
  expect(spread.scale).toBeCloseTo(2, 12);
  // The document point under the centre stays under it.
  expect((centre.x - spread.x) / spread.scale).toBeCloseTo((centre.x - start.x) / start.scale, 9);
  expect((centre.y - spread.y) / spread.scale).toBeCloseTo((centre.y - start.y) / start.scale, 9);
  // Pinching in halves it; scale is relative to the START, not cumulative.
  expect(scaleAround(start, centre, 0.5).scale).toBeCloseTo(0.5, 12);
  // Same clamps as a wheel notch.
  expect(scaleAround(start, centre, 1e6).scale).toBe(MAX_ZOOM);
  expect(scaleAround(start, centre, 1e-9).scale).toBe(MIN_ZOOM);
  expect(zoomAround(start, centre, -1).scale).toBeCloseTo(1.1, 12);
});
