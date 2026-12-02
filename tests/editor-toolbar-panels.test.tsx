// The Editor's toolbar, tools panel and status strip (S09, SPM-49), rendered
// server-side from controller state: the class strings, the blocked-title
// reasons and the disabled rules the el() build had, and the tab/tool state
// they now render straight from the controller.
import { beforeEach, expect, test } from "bun:test";
import "./editor-embed-stubs";
import { renderToStaticMarkup } from "react-dom/server";
import { editorController } from "../src/editor/app/editor-controller";
import { startCanvas, STICKER } from "../src/editor/model/constraints";
import { newDocument } from "../src/editor/model/document";
import { EditorSession } from "../src/editor/model/session";
import { StatusStrip } from "../src/views/editor/StatusStrip";
import { Toolbar } from "../src/views/editor/Toolbar";

// Dynamic, after the embed stubs are registered: a static import would load the
// real FontPicker first (bun hoists static imports above mock.module).
const { ToolsPanel } = await import("../src/views/editor/ToolsPanel");

const node = {} as HTMLElement;
const effectControls = { warpBlock: node, outlineBlock: node, glowBlock: node, actions: node } as never;
const panel = () => renderToStaticMarkup(<ToolsPanel effectControls={effectControls} />);

const open = (): EditorSession =>
  (editorController.session = new EditorSession(newDocument({ width: 2, height: 2, pixels: new Uint8ClampedArray(16) }, "image", startCanvas(STICKER))));

beforeEach(() => {
  editorController.session = null;
  editorController.busy = false;
  editorController.tool = "move";
  editorController.leftTab = "select";
  editorController.downloadNote = null;
  editorController.cancelDownloadShown = false;
  editorController.freeSide = "longest";
  editorController.zoom = 1;
});

test("all three render hidden with no session", () => {
  expect(renderToStaticMarkup(<Toolbar />)).toStartWith('<div class="editor-toolbar" hidden="">');
  expect(panel()).toStartWith('<aside class="editor-tools" aria-label="Tools" hidden="">');
  expect(renderToStaticMarkup(<StatusStrip />)).toStartWith('<div class="editor-status" hidden="">');
});

test("the toolbar keeps today's groups, classes and order", () => {
  open();
  const html = renderToStaticMarkup(<Toolbar />);
  const marks = [
    '<div class="editor-toolbar">',
    'class="editor-tool-group" role="group" aria-label="Session"',
    '<span class="editor-sep" aria-hidden="true"></span>',
    'role="group" aria-label="Size"',
    'role="group" aria-label="Free resize"',
    '<span class="editor-side"><select class="editor-side-kind"',
    ' side<input class="editor-side-input" type="number"',
    ' px</span>',
    'role="group" aria-label="Crop"',
    '<span class="editor-spacer"></span>',
    '<span class="editor-session-actions" role="group" aria-label="Session actions">',
    '<button class="primary"',
    '<button class="danger"',
  ];
  let at = 0;
  for (const mark of marks) {
    const found = html.indexOf(mark, at);
    expect(found).toBeGreaterThanOrEqual(at);
    at = found + mark.length;
  }
  const labels = [...html.matchAll(/<button[^>]*>([^<]*)<\/button>/g)].map((m) => m[1]);
  expect(labels).toEqual(["Undo", "Redo", "Fit in 512", "Cover 512", "Long side 512", "Resize", "Guide", "Crop to 512×512", "Save…", "Close"]);
});

test("blocked controls keep their name and say the SPEC §2 reason", () => {
  open();
  const html = renderToStaticMarkup(<Toolbar />);
  // Disabled controls carry the reason as the native title (SPEC §2), beside
  // data-tooltip so one assertion covers both tooltip cases.
  expect(html).toContain('title="Undo (Ctrl+Z) — Nothing to step back to yet"');
  expect(html).toContain('title="Redo (Ctrl+Y) — Nothing to step forward to yet"');
  expect(html).toContain('title="Fit in 512 — There is nothing to resize."');
  // Resize follows the (empty) field and the side kind.
  expect(html).toContain('title="Resize — The longest side must be a whole number of pixels from 1 to 2000."');
  expect(html).toContain('data-tooltip="Fit in 512 — There is nothing to resize."');
  editorController.freeSide = "shortest";
  expect(renderToStaticMarkup(<Toolbar />)).toContain('aria-label="Short side"');
});

test("busy disables the toolbar, the tool buttons and Reset view; a download note leads Save's title", () => {
  open();
  editorController.busy = true;
  editorController.downloadNote = "Downloading the model: 40%";
  const bar = renderToStaticMarkup(<Toolbar />);
  expect(bar).toContain('title="Save… (Ctrl+S) — Downloading the model: 40%"');
  expect(bar).toContain('<button class="danger" disabled=""');
  // Every disabled control keeps the native title the styled tooltip cannot show.
  expect(bar).toContain('title="Long side — The entered size applies to the image&#x27;s longest side (Short side: its shortest)"');
  expect(panel()).toContain('disabled="" title="Move (V)');
  expect(renderToStaticMarkup(<StatusStrip />)).toContain('disabled="" title="Reset view');
});

test("the tools panel renders the active tab and the pressed tool from the controller", () => {
  open();
  editorController.leftTab = "effects";
  editorController.tool = "glow";
  const html = panel();
  expect(html).toContain('id="editor-tool-tab-effects" aria-selected="true"');
  expect(html).toContain('id="editor-tool-tab-select" aria-selected="false"');
  expect(html).toMatch(/id="editor-tool-panel-effects" aria-labelledby="editor-tool-tab-effects"><h3/); // shown
  expect(html).toContain('id="editor-tool-panel-select" aria-labelledby="editor-tool-tab-select" hidden=""');
  // Enabled tools show the styled tooltip: data-tooltip, no native title.
  expect(html).toMatch(/aria-pressed="true"[^>]*data-tooltip="Glow \(G\)/);
  expect(html).toMatch(/aria-pressed="false"[^>]*data-tooltip="Move \(V\)/);
});

test("tool buttons follow the tool with no session too (SPM-8), and Cancel download follows the controller", () => {
  editorController.tool = "wand";
  editorController.cancelDownloadShown = true;
  const html = panel();
  expect(html).toMatch(/aria-pressed="true"[^>]*data-tooltip="Wand \(W\)/);
  expect(html).not.toContain('<button class="secondary" hidden="">Cancel download');
  editorController.cancelDownloadShown = false;
  expect(panel()).toContain('<button class="secondary" hidden="">Cancel download</button>');
});

test("the status strip shows the readout, the zoom label and the dirty dot", () => {
  const session = open();
  editorController.zoom = 0.456;
  let html = renderToStaticMarkup(<StatusStrip />);
  expect(html).toContain('<span class="editor-readout" aria-live="polite">512×512 px');
  expect(html).toContain('<span class="editor-zoom muted">46%</span>');
  expect(html).toContain('<span class="editor-dirty" hidden="">● Unsaved changes</span>');
  session.apply("Test edit", (doc) => ({ ...doc }));
  html = renderToStaticMarkup(<StatusStrip />);
  expect(html).toContain('<span class="editor-dirty">● Unsaved changes</span>');
});
