// The controller's replay of scroll restyles queued behind a drawing one (SPM-118):
// order and burst keys, the queue always lifting, and the steps it drops.
// restyleLayers is stubbed on the instance: only the drain's own rules are under test.
import { expect, mock, test } from "bun:test";
import { STICKER, startCanvas } from "../src/editor/model/constraints";
import { addTextLayer, IDENTITY, newDocument, type TextRender, type TextStyle } from "../src/editor/model/document";
import { EditorSession } from "../src/editor/model/session";

mock.module("@tauri-apps/api/core", () => ({
  invoke: async (cmd: string) => {
    throw new Error(`unexpected command ${cmd}`);
  },
  Channel: class {},
}));
const { EditorController } = await import("../src/editor/app/editor-controller");

const HI: TextStyle = { text: "hi", fontFamily: "Arial", fontSize: 50, color: "#ff0000", outline: null };
const image = (w: number, h: number) => ({ width: w, height: h, pixels: new Uint8ClampedArray(w * h * 4) });
const render = (): TextRender => ({ image: image(3, 2), metrics: { originX: 1.5, originY: 0, ascent: 40, descent: 10, lineHeight: 55 } });

function started() {
  const controller = new EditorController();
  const doc = addTextLayer(newDocument(image(100, 100), "base", startCanvas(STICKER)), HI, render(), { ...IDENTITY, x: 100, y: 100 });
  controller.session = new EditorSession(doc);
  controller.session.select("layer-2");
  return { controller, doc };
}

type Call = { ids: readonly string[]; patch: unknown; burst: string | null };

/** Stub restyleLayers: the first call waits for `release`, and `fail` makes a call throw. */
function stub(controller: InstanceType<typeof EditorController>, fail: (n: number) => boolean = () => false) {
  const calls: Call[] = [];
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => (release = resolve));
  controller.restyleLayers = async (ids, patch, burst = null) => {
    calls.push({ ids, patch, burst });
    if (calls.length === 1) await gate;
    if (fail(calls.length)) throw new Error(`failed ${calls.length}`);
  };
  return { calls, release };
}

const settle = async (c: { busy: boolean }) => {
  while (c.busy) await new Promise((r) => setTimeout(r, 0));
  await new Promise((r) => setTimeout(r, 0));
};

test("queued steps replay in order with their own burst keys, then the queue lifts", async () => {
  const { controller } = started();
  const { calls, release } = stub(controller);
  controller.restyle({ fontSize: 10 }, "b1");
  expect(controller.scrollQueue).toEqual([]);
  controller.restyle({ fontSize: 11 }, "b1");
  controller.restyle({ fontSize: 12 }, "b1"); // merges into the previous
  controller.restyle({ outline: null }, "b2");
  release();
  await settle(controller);
  expect(calls.map((c) => [c.burst, c.patch])).toEqual([["b1", { fontSize: 10 }], ["b1", { fontSize: 12 }], ["b2", { outline: null }]]);
  expect(controller.scrollQueue).toBeNull();
});

test("a failing replay stops the drain, keeps its error visible and lifts the queue", async () => {
  const { controller } = started();
  const { calls, release } = stub(controller, (n) => n === 2);
  controller.restyle({ fontSize: 10 }, "b1");
  controller.restyle({ fontSize: 11 }, "b2");
  controller.restyle({ fontSize: 12 }, "b3");
  release();
  await settle(controller);
  expect(calls).toHaveLength(2); // the third was dropped
  expect(controller.message.text).toBe("failed 2");
  expect(controller.message.tone).toBe("error");
  expect(controller.scrollQueue).toBeNull();
});

test("a failing original run keeps its error, drops the queued steps and lifts the queue", async () => {
  const { controller } = started();
  const { calls, release } = stub(controller, (n) => n === 1);
  controller.restyle({ fontSize: 10 }, "b1");
  controller.restyle({ fontSize: 11 }, "b2");
  controller.restyle({ fontSize: 12 }, "b3");
  release();
  await settle(controller);
  expect(calls).toHaveLength(1); // nothing replayed
  expect(controller.message.text).toBe("failed 1");
  expect(controller.message.tone).toBe("error");
  expect(controller.scrollQueue).toBeNull();
});

test("an original run refused as stale (said, not thrown) also drops the queue and keeps the line", async () => {
  const { controller } = started();
  const calls: Call[] = [];
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => (release = resolve));
  controller.restyleLayers = async (ids, patch, burst = null) => {
    calls.push({ ids, patch, burst });
    await gate;
    controller.say("The layers changed while drawing the text; nothing was changed. Try again.");
  };
  controller.restyle({ fontSize: 10 }, "b1");
  controller.restyle({ fontSize: 11 }, "b2");
  release();
  await settle(controller);
  expect(calls).toHaveLength(1);
  expect(controller.message.text).toContain("The layers changed");
  expect(controller.scrollQueue).toBeNull();
});

test("the queue lifts when the session goes away mid-run, dropping the steps", async () => {
  const { controller } = started();
  const { calls, release } = stub(controller);
  controller.restyle({ fontSize: 10 }, "b1");
  controller.restyle({ fontSize: 11 }, "b2");
  controller.session = null;
  release();
  await settle(controller);
  expect(calls).toHaveLength(1);
  expect(controller.scrollQueue).toBeNull();
});

test("steps for another session are dropped", async () => {
  const { controller, doc } = started();
  const { calls, release } = stub(controller);
  controller.restyle({ fontSize: 10 }, "b1");
  controller.restyle({ fontSize: 11 }, "b2");
  controller.session = new EditorSession(doc); // same layer ids, a different session
  controller.session.select("layer-2");
  release();
  await settle(controller);
  expect(calls).toHaveLength(1);
  expect(controller.scrollQueue).toBeNull();
});

test("steps for layers that vanished are dropped", async () => {
  const { controller } = started();
  const { calls, release } = stub(controller);
  controller.restyle({ fontSize: 10 }, "b1");
  controller.restyle({ fontSize: 11 }, "b2");
  const session = controller.session!;
  session.apply("Delete", (d) => ({ ...d, layers: d.layers.filter((l) => l.id !== "layer-2") }));
  release();
  await settle(controller);
  expect(calls).toHaveLength(1);
  expect(controller.scrollQueue).toBeNull();
});
