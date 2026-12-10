// Wheel and trackpad scroll as whole steps (SPM-118): a mouse notch is one
// step, trackpad deltas accumulate, the remainder resets on reversal and idle.
import { expect, test } from "bun:test";
import { createWheelStepper, WHEEL_IDLE_RESET_MS, WHEEL_NOTCH_PX } from "../src/editor/view/wheel-steps";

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

test("trackpad deltas accumulate: one step per notch of distance, remainder kept", () => {
  const s = createWheelStepper();
  let total = 0;
  for (let i = 0; i < 9; i++) {
    expect(s.step(ev(-10, { deltaX: 1 }), i * 16)).toBe(0); // 90px so far
    total = 0;
  }
  expect(s.step(ev(-15, { deltaX: 1 }), 9 * 16)).toBe(1); // 105: one step, 5 left
  for (let i = 0; i < 9; i++) total += s.step(ev(-10, { deltaX: 1 }), (10 + i) * 16);
  expect(total).toBe(0); // 95
  expect(s.step(ev(-10, { deltaX: 1 }), 20 * 16)).toBe(1); // 105
});

test("one big trackpad flick makes several steps, never more than one per notch of distance", () => {
  const s = createWheelStepper();
  expect(s.step(ev(-3.5 * WHEEL_NOTCH_PX + 0.5, { deltaX: 1 }), 0)).toBe(3);
});

test("a trackpad momentum event that opens large stays a trackpad (no one-step-per-event)", () => {
  const s = createWheelStepper();
  s.step(ev(-5, { deltaX: 1 }), 0);
  expect(s.step(ev(-60), 16)).toBe(0); // 65px, not a mouse notch
});

test("reversing direction drops the remainder", () => {
  const s = createWheelStepper();
  expect(s.step(ev(-80, { deltaX: 1 }), 0)).toBe(0);
  expect(s.step(ev(30, { deltaX: 1 }), 16)).toBe(0); // would be -50 if kept; reset to -30
  expect(s.step(ev(75, { deltaX: 1 }), 32)).toBe(-1); // -105
});

test("an idle gap drops the remainder", () => {
  const s = createWheelStepper();
  expect(s.step(ev(-80, { deltaX: 1 }), 0)).toBe(0);
  expect(s.step(ev(-80, { deltaX: 1 }), WHEEL_IDLE_RESET_MS + 1)).toBe(0);
  expect(s.step(ev(-80, { deltaX: 1 }), WHEEL_IDLE_RESET_MS + 20)).toBe(1);
});
