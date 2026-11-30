// The typing overlay's edit session (SPM-87, owner decision 2026-11-30): the
// pending edit style a Text-tab control writes mid-edit, the restyle that
// never touches the document, and the ONE undo step Enter lands for the text
// and every style change together. Pure state checks: no DOM, no view. The
// Rust side is stubbed at the Tauri invoke boundary, as tests/editor-api.test.ts
// does it, so a text render is the frame src/editor/api.ts decodes.
import { expect, mock, test } from "bun:test";
import { STICKER, startCanvas } from "../src/editor/model/constraints";
import { addTextLayer, deleteLayers, IDENTITY, newDocument, type TextRender, type TextStyle } from "../src/editor/model/document";
import type { RgbaImage } from "../src/editor/model/image";
import { EditorSession } from "../src/editor/model/session";
import type { EditorController as Controller } from "../src/editor/app/editor-controller";

/** A frame as Rgba::to_frame writes it. */
function frame(width: number, height: number, fill: number): ArrayBuffer {
  const buf = new ArrayBuffer(8 + width * height * 4);
  const view = new DataView(buf);
  view.setUint32(0, width, true);
  view.setUint32(4, height, true);
  new Uint8Array(buf, 8).fill(fill);
  return buf;
}

/** A frame as TextRender::to_frame writes it: five f32 metrics, then a 3x2 image. */
function textFrame(): ArrayBuffer {
  const image = new Uint8Array(frame(3, 2, 4));
  const out = new Uint8Array(20 + image.length);
  const view = new DataView(out.buffer);
  [1.5, 0, 40, 10, 55].forEach((v, i) => view.setFloat32(i * 4, v, true));
  out.set(image, 20);
  return out.buffer;
}

/** Every Rust command the controller asked for: a text commit is one editor_render_text. */
const calls: string[] = [];

mock.module("@tauri-apps/api/core", () => ({
  invoke: async (cmd: string) => {
    calls.push(cmd);
    if (cmd === "editor_render_text") return textFrame();
    throw new Error(`unexpected command ${cmd}`);
  },
  Channel: class {},
}));

// Imported after the mock is registered: the commands' api module must see it.
const { EditorController } = await import("../src/editor/app/editor-controller");

function image(width: number, height: number): RgbaImage {
  return { width, height, pixels: new Uint8ClampedArray(width * height * 4) };
}

/** The layer's own rendering, as a committed Rust render left it. */
function render(): TextRender {
  return { image: image(3, 2), metrics: { originX: 1.5, originY: 0, ascent: 40, descent: 10, lineHeight: 55 } };
}

const HI: TextStyle = { text: "hi", fontFamily: "Arial", fontSize: 50, color: "#ff0000", outline: null };

/** A live session: a 100×100 base image, with the text layer "layer-2" on top. */
function startedWithText(): { controller: Controller; session: EditorSession; id: string } {
  const controller = new EditorController();
  const doc = addTextLayer(newDocument(image(100, 100), "base", startCanvas(STICKER)), HI, render(), { ...IDENTITY, x: 100, y: 100 });
  const session = new EditorSession(doc);
  controller.session = session;
  return { controller, session, id: "layer-2" };
}

/** Counts notifies through the store's own subscribe: the view's path. */
function counter(controller: Controller): () => number {
  let count = 0;
  controller.subscribe(() => count++);
  return () => count;
}

/** Let the command's own async step finish: its run() clears busy at its finally. */
async function settle(controller: Controller): Promise<void> {
  while (controller.busy) await new Promise((resolve) => setTimeout(resolve, 0));
}

/** The one text layer of a session's document, checked as text. */
function textLayer(session: EditorSession, id = "layer-2"): TextStyle & { name: string } {
  const layer = session.doc.layers.find((l) => l.id === id);
  if (!layer || layer.kind !== "text") throw new Error(`${id} is not a text layer`);
  return layer;
}

test("beginTextEdit opens the whole edit as one command: Move, Text, the layer selected, its style pending", () => {
  const { controller, session, id } = startedWithText();
  const notifies = counter(controller);
  expect(controller.beginTextEdit(id)).toBe(true);
  expect(notifies()).toBe(1); // the select and openTextEditing's pair nest inside it
  expect(controller.overlayLayerId).toBe(id);
  expect(controller.editStyle).toEqual(HI);
  expect(controller.tool).toBe("move");
  expect(controller.leftTab).toBe("text");
  expect(session.selection).toEqual([id]);
});

test("beginTextEdit for a new text takes its pending style from the next-text style", () => {
  const { controller } = startedWithText();
  controller.nextStyle = { fontFamily: "Impact", fontSize: 72, color: "#00ff00", outline: { color: "#000000", width: 4 } };
  const notifies = counter(controller);
  expect(controller.beginTextEdit(null)).toBe(true);
  expect(notifies()).toBe(1);
  expect(controller.overlayLayerId).toBeNull();
  expect(controller.editStyle).toEqual({ ...controller.nextStyle, text: "" });
  expect(controller.leftTab).toBe("text");
});

test("beginTextEdit refuses without a session, or for an id that is no text layer, writing nothing", () => {
  const empty = new EditorController();
  const notifies = counter(empty);
  expect(empty.beginTextEdit(null)).toBe(false);
  expect(notifies()).toBe(0);
  expect(empty.editStyle).toBeNull();

  const { controller, session } = startedWithText();
  const trail = session.actionTrail();
  const rest = counter(controller);
  expect(controller.beginTextEdit("layer-1")).toBe(false); // the base image, not text
  expect(controller.beginTextEdit("layer-9")).toBe(false); // no such layer
  expect(rest()).toBe(0);
  expect(controller.editStyle).toBeNull();
  expect(controller.overlayLayerId).toBeNull();
  expect(session.actionTrail()).toEqual(trail);
});

test("restyle during an open edit writes the pending style only: no document, no undo step, no next-text style, one notify", () => {
  const { controller, session, id } = startedWithText();
  controller.beginTextEdit(id);
  const before = session.doc;
  const next = controller.nextStyle;
  calls.length = 0;
  const notifies = counter(controller);
  controller.restyle({ fontFamily: "Comic Sans MS", fontSize: 80, color: "#0000ff" });
  expect(notifies()).toBe(1);
  expect(calls).toEqual([]); // no Rust round-trip: nothing was rendered or committed
  expect(controller.busy).toBe(false); // no run() started
  expect(session.doc).toBe(before);
  expect(session.canUndo).toBe(false);
  expect(controller.editStyle).toEqual({ ...HI, fontFamily: "Comic Sans MS", fontSize: 80, color: "#0000ff" });
  // Owner decision 2026-11-30: the next-text style waits for the commit.
  expect(controller.nextStyle).toBe(next);
});

test("commitTextEdit lands the text and every mid-edit style change as ONE undo step", async () => {
  const { controller, session, id } = startedWithText();
  controller.beginTextEdit(id);
  controller.restyle({ fontSize: 80, outline: { color: "#000000", width: 3 } });
  calls.length = 0;
  controller.commitTextEdit("bye");
  expect(controller.editStyle).toBeNull(); // the edit surface ends first, one command
  expect(controller.overlayLayerId).toBeNull();
  expect(controller.leftTab).toBe("text"); // the Move rule: ending an edit leaves the panel on Text
  await settle(controller);
  expect(calls).toEqual(["editor_render_text"]); // one render for the whole edit
  const trail = session.actionTrail();
  expect(trail.labels).toEqual([null, "Restyle text"]);
  expect(trail.currentIndex).toBe(1);
  const text = textLayer(session, id);
  expect([text.text, text.name, text.fontSize, text.color, text.outline]).toEqual([
    "bye",
    "bye",
    80,
    "#ff0000",
    { color: "#000000", width: 3 },
  ]);
  // A committed non-blank edit carries its style into the next-text style:
  // the two fields the edit changed, over the next-text style as it was.
  expect(controller.nextStyle).toEqual({ fontFamily: "", fontSize: 80, color: "#000000", outline: { color: "#000000", width: 3 } });
});

test("a mid-edit restyle carries into the next-text style only when the edit commits non-blank text", async () => {
  const { controller, id } = startedWithText();
  const before = controller.nextStyle;
  controller.beginTextEdit(id);
  controller.restyle({ fontFamily: "Impact", fontSize: 96, color: "#00ff00", outline: { color: "#ffffff", width: 2 } });
  expect(controller.nextStyle).toBe(before); // pending only
  controller.commitTextEdit("bye");
  await settle(controller);
  expect(controller.nextStyle).toEqual({ fontFamily: "Impact", fontSize: 96, color: "#00ff00", outline: { color: "#ffffff", width: 2 } });
});

test("Esc leaves the next-text style exactly as it was before the edit opened", () => {
  const { controller, session, id } = startedWithText();
  controller.nextStyle = { fontFamily: "Impact", fontSize: 72, color: "#00ff00", outline: { color: "#000000", width: 4 } };
  const next = controller.nextStyle;
  // An existing layer's edit: the layer is Arial at 50 px, so every field
  // restyled here would carry over if Esc kept the changes.
  controller.beginTextEdit(id);
  controller.restyle({ fontFamily: "Comic Sans MS", fontSize: 20, color: "#0000ff", outline: null });
  controller.cancelTextEdit();
  expect(controller.nextStyle).toBe(next);
  expect(textLayer(session, id).fontSize).toBe(50); // the document never saw it
  // A new text's edit starts from the next-text style, so it has the same rule.
  controller.beginTextEdit(null);
  controller.restyle({ fontSize: 30, outline: { color: "#000000", width: 9 } });
  controller.cancelTextEdit();
  expect(controller.nextStyle).toBe(next);
});

test("a blank commit changes nothing, its mid-edit style changes discarded with it", async () => {
  const { controller, session, id } = startedWithText();
  const before = session.doc;
  const next = controller.nextStyle;
  controller.beginTextEdit(id);
  controller.restyle({ fontSize: 80 });
  calls.length = 0;
  controller.commitTextEdit("   ");
  expect(controller.editStyle).toBeNull();
  expect(controller.busy).toBe(false); // no work at all
  await settle(controller);
  expect(calls).toEqual([]);
  expect(session.doc).toBe(before);
  expect(session.canUndo).toBe(false);
  expect(controller.nextStyle).toBe(next); // a blank commit carries nothing over
});

test("committing unchanged text and unchanged style lands no step and makes no Rust call", async () => {
  const { controller, session, id } = startedWithText();
  const before = session.doc;
  controller.beginTextEdit(id);
  calls.length = 0;
  controller.commitTextEdit("hi");
  expect(controller.busy).toBe(false);
  await settle(controller);
  expect(calls).toEqual([]);
  expect(session.doc).toBe(before);
  expect(session.canUndo).toBe(false);
});

test("a new text commits as ONE Add text step, with the style set during the edit", async () => {
  const { controller, session } = startedWithText();
  const count = session.doc.layers.length;
  controller.beginTextEdit(null);
  controller.restyle({ fontFamily: "Impact", fontSize: 96, color: "#00ff00" });
  controller.commitTextEdit("New");
  await settle(controller);
  const trail = session.actionTrail();
  expect(trail.labels).toEqual([null, "Add text"]);
  expect(session.doc.layers.length).toBe(count + 1);
  const added = session.doc.layers.at(-1);
  if (!added || added.kind !== "text") throw new Error("no text layer was added");
  expect([added.text, added.name, added.fontFamily, added.fontSize, added.color, added.outline]).toEqual([
    "New",
    "New",
    "Impact",
    96,
    "#00ff00",
    null,
  ]);
  expect(session.selection).toEqual([added.id]);
  // A committed new text's style sticks for the next one, as a committed
  // restyle does (owner decision 2026-11-30).
  expect(controller.nextStyle).toEqual({ fontFamily: "Impact", fontSize: 96, color: "#00ff00", outline: null });
});

test("a blank new text creates no layer", async () => {
  const { controller, session } = startedWithText();
  const before = session.doc;
  const next = controller.nextStyle;
  controller.beginTextEdit(null);
  controller.restyle({ fontSize: 96 });
  calls.length = 0;
  controller.commitTextEdit("");
  expect(controller.busy).toBe(false);
  await settle(controller);
  expect(calls).toEqual([]);
  expect(session.doc).toBe(before);
  expect(session.canUndo).toBe(false);
  expect(controller.nextStyle).toBe(next); // nothing committed, nothing carried over
});

test("cancelTextEdit ends the edit with no document write and leaves the next-text style as it was", () => {
  const { controller, session, id } = startedWithText();
  const before = session.doc;
  const next = controller.nextStyle;
  controller.beginTextEdit(id);
  controller.restyle({ color: "#00ff00" });
  const notifies = counter(controller);
  controller.cancelTextEdit();
  expect(notifies()).toBe(1);
  expect(controller.editStyle).toBeNull();
  expect(controller.overlayLayerId).toBeNull();
  expect(controller.leftTab).toBe("text"); // the Move rule: the panel stays where the edit opened it
  expect(session.doc).toBe(before);
  expect(session.canUndo).toBe(false);
  expect(controller.nextStyle).toBe(next); // Esc drops the edit, the abandoned style with it
});

test("beginTextEdit over an open edit replaces its pending state in one command", () => {
  const { controller, id } = startedWithText();
  controller.beginTextEdit(id);
  const notifies = counter(controller);
  expect(controller.beginTextEdit(null)).toBe(true); // a second Add text, the overlay letting go
  expect(notifies()).toBe(1);
  expect(controller.overlayLayerId).toBeNull();
  expect(controller.editStyle?.text).toBe(""); // the new text, not the layer's
});

test("commitTextEdit after the edited layer is gone, or after the session ended, writes nothing", async () => {
  const { controller, session, id } = startedWithText();
  controller.beginTextEdit(id);
  session.apply("Delete layers", (doc) => deleteLayers(doc, [id]));
  calls.length = 0;
  controller.commitTextEdit("bye");
  expect(controller.busy).toBe(false);
  await settle(controller);
  expect(calls).toEqual([]); // nothing to restyle, nothing rendered
  expect(controller.editStyle).toBeNull();

  const second = startedWithText();
  second.controller.beginTextEdit(second.id);
  second.controller.endSession();
  second.controller.commitTextEdit("bye"); // the edit state went with the session
  expect(second.controller.busy).toBe(false);
  expect(second.controller.editStyle).toBeNull();
});

test("ending an edit twice changes nothing the second time", () => {
  const { controller, id } = startedWithText();
  controller.beginTextEdit(id);
  controller.cancelTextEdit();
  const notifies = counter(controller);
  const shows = controller.leftTabShows;
  controller.cancelTextEdit(); // no edit is open: no notify, no tab write
  controller.commitTextEdit("bye");
  expect(notifies()).toBe(0);
  expect(controller.leftTabShows).toBe(shows); // one tab write for the one edit, not two
  expect(controller.leftTab).toBe("text");
});

test("endSession drops an open edit's pending state with the session", () => {
  const { controller, id } = startedWithText();
  controller.beginTextEdit(id);
  controller.endSession();
  expect(controller.session).toBeNull();
  expect(controller.editStyle).toBeNull();
  expect(controller.overlayLayerId).toBeNull();
});

test("restyle with no edit open is unchanged: the selected text layers restyle as one step", async () => {
  const { controller, session, id } = startedWithText();
  session.select(id);
  calls.length = 0;
  controller.restyle({ color: "#00ff00" });
  await settle(controller);
  expect(calls).toEqual(["editor_render_text"]);
  const trail = session.actionTrail();
  expect(trail.labels).toEqual([null, "Restyle text"]);
  expect(textLayer(session, id).color).toBe("#00ff00");
  expect(session.selection).toEqual([id]);
});

test("ending a text edit leaves the left panel on Text, committed or cancelled (the Move rule)", () => {
  // Committing: the edit ends on Move, which never surfaces its own tab, so
  // the panel stays where opening the edit put it (SPEC §6 Layout, SPM-88).
  const committed = startedWithText();
  committed.controller.beginTextEdit(committed.id);
  expect(committed.controller.leftTab).toBe("text");
  const commitShows = committed.controller.leftTabShows;
  committed.controller.commitTextEdit("bye");
  expect(committed.controller.leftTab).toBe("text");
  expect(committed.controller.leftTabShows).toBe(commitShows); // no tab write at all

  // Cancelling: the same, and a new text's edit too.
  const cancelled = startedWithText();
  cancelled.controller.beginTextEdit(cancelled.id);
  cancelled.controller.cancelTextEdit();
  expect(cancelled.controller.leftTab).toBe("text");
  cancelled.controller.beginTextEdit(null);
  cancelled.controller.cancelTextEdit();
  expect(cancelled.controller.leftTab).toBe("text");

  // The one Move path that does surface Select still does: Move's shortcut.
  cancelled.controller.setToolByShortcut("move");
  expect(cancelled.controller.leftTab).toBe("select");
});
