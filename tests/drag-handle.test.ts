// The Upload list's drag gesture (SPM-80). The repo has no DOM test
// environment, so the cell and the window are EventTarget stand-ins; the
// gesture's own rules are what run.
import { expect, test } from "bun:test";
import { DRAG_THRESHOLD, makeDragHandle } from "../src/pack-manager/view/drag-handle";

function setup() {
  const cell = new EventTarget() as EventTarget & { ownerDocument?: unknown };
  const body = {};
  cell.ownerDocument = { body, activeElement: body };
  const win = new EventTarget();
  let starts = 0;
  const teardown = makeDragHandle(cell as unknown as HTMLElement, async () => void starts++, win as unknown as Window);
  const fire = (target: EventTarget, type: string, init: { button?: number; x?: number; y?: number } = {}) => {
    const e = new Event(type, { cancelable: true }) as Event & { button: number; clientX: number; clientY: number };
    e.button = init.button ?? 0;
    e.clientX = init.x ?? 0;
    e.clientY = init.y ?? 0;
    target.dispatchEvent(e);
    return e;
  };
  return { cell, win, fire, teardown, starts: () => starts };
}

test("a press and a move past the threshold starts the drag once, with no pointer events", () => {
  const t = setup();
  const down = t.fire(t.cell, "mousedown");
  expect(down.defaultPrevented).toBe(true);
  t.fire(t.win, "mousemove", { x: DRAG_THRESHOLD });
  t.fire(t.win, "mousemove", { x: 50 });
  expect(t.starts()).toBe(1);
});

test("two gestures in a row start twice, even when the mouse-up of the first never arrives", () => {
  const t = setup();
  t.fire(t.cell, "mousedown");
  t.fire(t.win, "mousemove", { x: 10 });
  t.fire(t.cell, "mousedown", { x: 100 });
  t.fire(t.win, "mousemove", { x: 110 });
  expect(t.starts()).toBe(2);
});

test("a move under the threshold, then a release, starts nothing", () => {
  const t = setup();
  t.fire(t.cell, "mousedown");
  t.fire(t.win, "mousemove", { x: 1, y: 2 });
  t.fire(t.win, "mouseup");
  t.fire(t.win, "mousemove", { x: 50 });
  expect(t.starts()).toBe(0);
});

test("a non-left button starts nothing", () => {
  const t = setup();
  const down = t.fire(t.cell, "mousedown", { button: 2 });
  expect(down.defaultPrevented).toBe(false);
  t.fire(t.win, "mousemove", { x: 50 });
  expect(t.starts()).toBe(0);
});

test("the teardown removes the listeners, a press in flight included, and dragstart is cancelled until then", () => {
  const t = setup();
  expect(t.fire(t.cell, "dragstart").defaultPrevented).toBe(true);
  t.fire(t.cell, "mousedown");
  t.teardown();
  t.fire(t.win, "mousemove", { x: 50 });
  t.fire(t.cell, "mousedown");
  t.fire(t.win, "mousemove", { x: 99 });
  expect(t.starts()).toBe(0);
  expect(t.fire(t.cell, "dragstart").defaultPrevented).toBe(false);
});

test("a press blurs the focused field, since preventDefault stops WebKit doing it", () => {
  const t = setup();
  let blurs = 0;
  const body = {};
  t.cell.ownerDocument = { body, activeElement: { blur: () => void blurs++ } };
  t.fire(t.cell, "mousedown");
  expect(blurs).toBe(1);
  // Nothing focused but the body: nothing to blur.
  t.cell.ownerDocument = { body, activeElement: body };
  t.fire(t.cell, "mousedown");
  expect(blurs).toBe(1);
});
