// A burst of scroll steps on one control is one burst id (SPM-118).
import { expect, test } from "bun:test";
import { BURST_IDLE_MS, createBurstTracker } from "../src/editor/view/scroll-burst";

test("steps on one control within the idle gap share a burst; a pause past it starts a new one", () => {
  const t = createBurstTracker();
  const a = t.touch("size", 0);
  expect(t.touch("size", 500)).toBe(a);
  expect(t.touch("size", 500 + BURST_IDLE_MS)).toBe(a); // the gap is measured from the last step
  expect(t.touch("size", 500 + 2 * BURST_IDLE_MS + 1)).not.toBe(a);
});

test("scrolling another control, or end(), starts a new burst", () => {
  const t = createBurstTracker();
  const a = t.touch("size", 0);
  const b = t.touch("outline", 10);
  expect(b).not.toBe(a);
  expect(t.touch("size", 20)).not.toBe(b);
  const c = t.touch("size", 30);
  t.end();
  expect(t.touch("size", 40)).not.toBe(c);
});
