// The Editor's React root (S08, SPM-48): the markup EditorApp renders from
// controller state, checked server-side so no DOM is needed. The el()-built
// panels are stubbed (ImperativeNode only renders their host), so what is
// asserted is React's own half: the DOM order the stylesheet depends on, and
// the message row, empty state and workspace rendering from controller state.
import { beforeEach, expect, mock, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { IMPORT_MAX_SIDE } from "../src/editor/api";
import { editorController } from "../src/editor/app/editor-controller";
import { startCanvas, STICKER } from "../src/editor/model/constraints";
import { newDocument } from "../src/editor/model/document";
import { EditorSession } from "../src/editor/model/session";

// The Tauri webview binding is not loadable outside the app (its effect never runs here).
mock.module("@tauri-apps/api/webview", () => ({ getCurrentWebview: () => ({ onDragDropEvent: () => new Promise(() => {}) }) }));
// The lazy el() build needs a document; the root only needs its parts as opaque nodes.
const node = {};
mock.module("../src/views/editor", () => ({
  renderEditor: () => ({
    textSection: node,
    effectControls: { warpBlock: node, outlineBlock: node, glowBlock: node, actions: node },
    layersPanel: node,
    refresh: () => {},
  }),
  isSaveShortcut: () => false,
  editText: () => {},
  placeTextOverlay: () => {},
}));
const { EditorApp } = await import("../src/views/editor/EditorApp");

const HOST = '<div style="display:contents"></div>';
const SPAN_HOST = '<span style="display:contents"></span>';

beforeEach(() => {
  editorController.session = null;
  editorController.busy = false;
  editorController.message = { text: "", tone: "error", links: [] };
});

test("renders today's DOM order: toolbar, message, empty state, workspace(tools, canvas, layers), status strip", () => {
  const html = renderToStaticMarkup(<EditorApp />);
  // The toolbar, tools panel and status strip are React's own markup now (S09); the layers panel is still an embed host.
  const landmarks = [
    '<section class="view editor"><div class="editor-toolbar" hidden="">',
    '<p class="message editor-message" role="alert"></p>',
    '<div class="editor-empty">',
    '<div class="editor-workspace" hidden=""><aside class="editor-tools" aria-label="Tools" hidden="">',
    `</aside>${""}<div class="editor-canvas"></div>${HOST}</div>`,
    '<div class="editor-status" hidden="">',
  ];
  let at = 0;
  for (const mark of landmarks) {
    const found = html.indexOf(mark, at);
    expect(found).toBeGreaterThanOrEqual(at);
    at = found + mark.length;
  }
  expect(html.endsWith("</div></section>")).toBe(true);
});

test("visibility derives from session presence: a session hides the empty state and shows the workspace", () => {
  editorController.session = new EditorSession(newDocument({ width: 2, height: 2, pixels: new Uint8ClampedArray(16) }, "image", startCanvas(STICKER)));
  const html = renderToStaticMarkup(<EditorApp />);
  expect(html).toContain('<div class="editor-empty" hidden="">');
  expect(html).toContain('<div class="editor-workspace">');
});

test("Open image disables while the controller is busy", () => {
  editorController.busy = true;
  expect(renderToStaticMarkup(<EditorApp />)).toContain('<button class="primary" disabled="">Open image</button>');
});

test("the message row renders the controller's text, tone and links (each node embedded in a span host)", () => {
  const link = {} as Node;
  editorController.message = { text: "Saved. ", tone: "note", links: [link, " tail"] };
  const html = renderToStaticMarkup(<EditorApp />);
  expect(html).toContain(`<p class="message editor-message is-note" role="alert">Saved. ${SPAN_HOST} tail</p>`);
});
