// Wheel and trackpad scroll as whole steps (SPM-118): a mouse notch is one
// step, trackpad deltas accumulate, the remainder resets on reversal and idle.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { looksLikeTrackpad } from "../src/editor/view/scroll";
import { createWheelStepper, WHEEL_IDLE_RESET_MS, TRACKPAD_STEP_PX } from "../src/editor/view/wheel-steps";

const ev = (deltaY: number, o: { deltaX?: number; deltaMode?: number; wheelDeltaY?: number } = {}) => ({ deltaX: 0, deltaMode: 0, deltaY, ...o });

test("a mouse-wheel notch is exactly one step, up increases, whatever its size", () => {
  const s = createWheelStepper();
  expect(s.step(ev(-100, { wheelDeltaY: 120 }), 0)).toBe(1);
  expect(s.step(ev(100, { wheelDeltaY: -120 }), 10)).toBe(-1);
  expect(s.step(ev(-300), 20)).toBe(1);
  expect(s.step(ev(-120), 30)).toBe(1);
  expect(s.step(ev(-120), 40)).toBe(1); // no carried remainder grows into a second step
});

test("a zero deltaY gives no step", () => {
  expect(createWheelStepper().step(ev(0, { deltaX: 5 }), 0)).toBe(0);
});

test("line and page deltas from a mouse are one step per event", () => {
  const s = createWheelStepper();
  expect(s.step(ev(-3, { deltaMode: 1 }), 0)).toBe(1);
  expect(s.step(ev(1, { deltaMode: 2 }), 10)).toBe(-1);
});

test("trackpad deltas accumulate: one step per TRACKPAD_STEP_PX of distance, remainder kept", () => {
  const s = createWheelStepper();
  // 12 px per step: 1.5 px events with a horizontal wobble (a trackpad), 7 of them = 10.5 px
  for (let i = 0; i < 7; i++) expect(s.step(ev(-1.5, { deltaX: 1 }), i * 16)).toBe(0);
  expect(s.step(ev(-3, { deltaX: 1 }), 7 * 16)).toBe(1); // 13.5: one step, 1.5 left
  expect(s.step(ev(-10, { deltaX: 1 }), 8 * 16)).toBe(0); // 11.5
  expect(s.step(ev(-1, { deltaX: 1 }), 9 * 16)).toBe(1); // 12.5
  expect(TRACKPAD_STEP_PX).toBe(12);
});

test("one big trackpad flick makes several steps, never more than one per TRACKPAD_STEP_PX", () => {
  const s = createWheelStepper();
  expect(s.step(ev(-3.5 * TRACKPAD_STEP_PX + 0.5, { deltaX: 1 }), 0)).toBe(3);
});

test("a trackpad momentum event that opens large stays a trackpad (no one-step-per-event)", () => {
  const s = createWheelStepper();
  s.step(ev(-5, { deltaX: 1 }), 0);
  expect(s.step(ev(-60), 16)).toBe(5); // 65px: five whole steps, 5 left; a mouse would give 1
});

test("reversing direction drops the remainder", () => {
  const s = createWheelStepper();
  expect(s.step(ev(-8, { deltaX: 1 }), 0)).toBe(0);
  expect(s.step(ev(3, { deltaX: 1 }), 16)).toBe(0); // would be -5 if kept; reset to -3
  expect(s.step(ev(10, { deltaX: 1 }), 32)).toBe(-1); // -13
});

test("an idle gap drops the remainder", () => {
  const s = createWheelStepper();
  expect(s.step(ev(-8, { deltaX: 1 }), 0)).toBe(0);
  expect(s.step(ev(-8, { deltaX: 1 }), WHEEL_IDLE_RESET_MS + 1)).toBe(0);
  expect(s.step(ev(-8, { deltaX: 1 }), WHEEL_IDLE_RESET_MS + 20)).toBe(1);
});

// Real recordings from the owner's Mac (WKWebView), 2026-12-10, SPM-118.
// Each event: [timeStamp, deltaY, deltaX, deltaMode, wheelDeltaY].
type Rec = [number, number, number, number, number];
const load = (name: string): Rec[] => JSON.parse(readFileSync(new URL(`./fixtures/wheel-mac/${name}.json`, import.meta.url), "utf8"));
const asEvent = ([, deltaY, deltaX, deltaMode, wheelDeltaY]: Rec) => ({ deltaY, deltaX, deltaMode, wheelDeltaY });
/** Steps per swipe: events grouped by a direction change or a pause over 500 ms, replayed through one stepper. */
function replay(rec: Rec[]): number[][] {
  const s = createWheelStepper();
  const swipes: number[][] = [];
  let sign = 0;
  let prev = -Infinity;
  for (const r of rec) {
    const d = Math.sign(r[1]);
    if (d !== 0 && (d !== sign || r[0] - prev > 500)) {
      swipes.push([]);
      sign = d;
    }
    prev = r[0];
    swipes[swipes.length - 1]!.push(s.step(asEvent(r), r[0]));
  }
  return swipes;
}
const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);

test("Mac recording: single mouse notches are recognised as a mouse, one step each", () => {
  const rec = load("mouse");
  expect(rec).toHaveLength(5);
  for (const r of rec) expect(looksLikeTrackpad({ ...asEvent(r), ctrlKey: false, metaKey: false })).toBe(false);
  const s = createWheelStepper();
  expect(rec.map((r) => s.step(asEvent(r), r[0]))).toEqual([1, 1, 1, 1, 1]);
});

test("Mac recording: a mouse notch right after a trackpad swipe is still a mouse notch", () => {
  const s = createWheelStepper();
  s.step({ deltaY: -3, deltaX: 1, deltaMode: 0, wheelDeltaY: 9 }, 0);
  expect(s.step(asEvent(load("mouse")[0]!), 20)).toBe(1);
});

test("Mac recording: whole multiples of the WebKit line step are a mouse; trackpad whole deltas are not", () => {
  const mouse = (deltaY: number) => looksLikeTrackpad({ deltaX: 0, deltaY, deltaMode: 0, ctrlKey: false, metaKey: false }) === false;
  expect(mouse(-4.000244140625)).toBe(true);
  expect(mouse(-8.00048828125)).toBe(true);
  expect(mouse(12.000732421875)).toBe(true);
  expect(mouse(-4.01)).toBe(false);
  expect(mouse(-4)).toBe(false); // whole: the ordinary rules (a small whole delta is a trackpad)
});

test("Mac recording: slow trackpad swipes give few steps (at most 2 each)", () => {
  const swipes = replay(load("trackpad-slow")).map(sum);
  expect(swipes).toEqual([2, 1, 0]); // 33 px, 14 px, 11 px at 12 px per step
  for (const n of swipes) expect(n).toBeLessThanOrEqual(2);
});

test("Mac recording: normal trackpad swipes give 4 to 10 steps in the swipe's direction", () => {
  const swipes = replay(load("normal")).map(sum);
  expect(swipes).toEqual([4, -10, 6, -4]);
  swipes.forEach((n, i) => {
    expect(Math.abs(n)).toBeGreaterThanOrEqual(4);
    expect(Math.abs(n)).toBeLessThanOrEqual(10);
    expect(Math.sign(n)).toBe(i % 2 === 0 ? 1 : -1); // up, down, up, down
  });
});

// A fast mouse spin on macOS: one event per notch, the later deltas accelerated
// and fractional (owner recordings 2026-12-10, SPM-118).
test("Mac recording: a fast mouse spin counts one step per event", () => {
  expect(sum(replay(load("mouse-fast-2")).flat())).toBe(2);
  expect(sum(replay(load("mouse-fast-4")).flat())).toBe(4);
  expect(sum(replay(load("mouse-fast-8")).flat())).toBe(11);
  expect(replay(load("mouse-fast")).map(sum)).toEqual([7, -8]);
});

/** The Mac mouse notch: deltaY 4.000244140625 (wheelDeltaY 12 per notch). */
const MOUSE_NOTCH = { deltaY: -4.000244140625, deltaX: 0, deltaMode: 0, wheelDeltaY: 12 };

test("a whole-number trackpad event right after a mouse burst accumulates as a trackpad", () => {
  const s = createWheelStepper();
  expect(s.step(MOUSE_NOTCH, 0)).toBe(1);
  expect(s.step({ deltaY: -167.07, deltaX: 0, deltaMode: 0, wheelDeltaY: 500 }, 20)).toBe(1);
  // Whole number: ends the burst, so 5 px is a quarter of a step, not one.
  expect(s.step({ deltaY: -5, deltaX: 0, deltaMode: 0, wheelDeltaY: 15 }, 40)).toBe(0);
  expect(s.step({ deltaY: -9, deltaX: 0, deltaMode: 0, wheelDeltaY: 27 }, 60)).toBe(1);
});

test("a mouse burst ends after an idle gap and on a direction reversal it is one step the new way", () => {
  const s = createWheelStepper();
  s.step(MOUSE_NOTCH, 0);
  expect(s.step({ deltaY: 100.5, deltaX: 0, deltaMode: 0, wheelDeltaY: -300 }, 20)).toBe(-1);
  // After an idle gap the fractional event is classified afresh (a trackpad: accumulates).
  expect(s.step({ deltaY: -3.5, deltaX: 0, deltaMode: 0, wheelDeltaY: 10 }, 20 + WHEEL_IDLE_RESET_MS + 10)).toBe(0);
});
