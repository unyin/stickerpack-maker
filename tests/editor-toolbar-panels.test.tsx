// The Editor's toolbar, tools panel and status strip (S09, SPM-49), rendered
// server-side from controller state: the blocked-title reasons and the disabled
// rules the el() build had, the tab/tool state they render straight from the
// controller, and — since SPM-56 — which shadcn variant paints each control and
// which of the row's own classes each control carries.
import { beforeEach, expect, test } from "bun:test";
import "./editor-embed-stubs";
import { renderToStaticMarkup } from "react-dom/server";
import { editorController } from "../src/editor/app/editor-controller";
import { startCanvas, STICKER } from "../src/editor/model/constraints";
import { newDocument } from "../src/editor/model/document";
import { EditorSession } from "../src/editor/model/session";
import { EffectControls } from "../src/editor/view/effect-controls";
import { StatusStrip } from "../src/views/editor/StatusStrip";
import { Toolbar } from "../src/views/editor/Toolbar";
import { cls, tagOf } from "./shadcn-markup";

// Dynamic, after the embed stubs are registered: a static import would load the
// real FontPicker first (bun hoists static imports above mock.module).
const { ToolsPanel } = await import("../src/views/editor/ToolsPanel");

// The effect settings' values, as views/editor.ts builds them once per app run.
const effectControls = () => new EffectControls({ change: () => {}, pick: () => {}, apply: () => {}, cancel: () => {} });
const panel = () => renderToStaticMarkup(<ToolsPanel effectControls={effectControls()} />);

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
    '<span class="editor-side"><div class="group/native-select',
    ' side<input',
    ' px</span>',
    'role="group" aria-label="Crop"',
    '<span class="editor-spacer"></span>',
    '<span class="editor-session-actions" role="group" aria-label="Session actions">',
    'data-tooltip="Save… (Ctrl+S)',
    'data-tooltip="Close —',
  ];
  let at = 0;
  for (const mark of marks) {
    const found = html.indexOf(mark, at);
    expect(found).toBeGreaterThanOrEqual(at);
    at = found + mark.length;
  }
  const labels = [...html.matchAll(/<button[^>]*>([^<]*)<\/button>/g)].map((m) => m[1]);
  expect(labels).toEqual(["Undo", "Redo", "Fit in 512", "Cover 512", "Long side 512", "Resize", "Guide", "Crop to 512×512", "Save…", "Close"]);
  // SPM-56: Save… is the primary variant and Close the destructive one (the
  // shared danger tone, SPEC §6's implementation note); the rest are outline.
  expect(cls(tagOf(html, 'data-tooltip="Save… (Ctrl+S)'))).toContain("bg-primary");
  expect(cls(tagOf(html, 'data-tooltip="Close —'))).toContain("tone-danger tone-surface");
  expect(cls(tagOf(html, 'data-tooltip="Undo (Ctrl+Z)'))).toContain("border-input");
  // The row's own classes: the flexible spacer and the 1px rules are the layout.
  expect(html).toContain('<span class="editor-spacer"></span>');
  expect(html.match(/<span class="editor-sep" aria-hidden="true"><\/span>/g)).toHaveLength(4);
});

test("blocked controls keep their name and say the SPEC §2 reason", () => {
  open();
  const html = renderToStaticMarkup(<Toolbar />);
  // Disabled buttons carry the reason as the styled tooltip (SPEC §2); other disabled controls keep the native title, beside
  // data-tooltip so one assertion covers both tooltip cases.
  expect(html).toContain('data-tooltip="Undo (Ctrl+Z) — Nothing to step back to yet"');
  expect(html).toContain('data-tooltip="Redo (Ctrl+Y) — Nothing to step forward to yet"');
  expect(html).toContain('data-tooltip="Fit in 512 — There is nothing to resize."');
  // Resize follows the (empty) field and the side kind.
  expect(html).toContain('data-tooltip="Resize — The longest side must be a whole number of pixels from 1 to 2000."');
  expect(html).toContain('data-tooltip="Fit in 512 — There is nothing to resize."');
  editorController.freeSide = "shortest";
  expect(renderToStaticMarkup(<Toolbar />)).toContain('aria-label="Short side"');
});

test("busy disables the toolbar, the tool buttons and Reset view; a download note leads Save's title", () => {
  open();
  editorController.busy = true;
  editorController.downloadNote = "Downloading the model: 40%";
  const bar = renderToStaticMarkup(<Toolbar />);
  const save = tagOf(bar, 'data-tooltip="Save… (Ctrl+S) — Downloading the model: 40%"');
  expect(save).toContain('disabled=""');
  expect(cls(save)).toContain("bg-primary");
  expect(tagOf(bar, 'data-tooltip="Close —')).toContain('disabled=""');
  const kind = tagOf(bar, 'aria-label="Long side"');
  expect(kind).toStartWith("<select");
  expect(kind).toContain('disabled=""');
  expect(kind).toContain('title="Long side — The entered size applies to the image&#x27;s longest side (Short side: its shortest)"');
  const move = tagOf(panel(), 'data-tooltip="Move (V)');
  expect(move).toContain('aria-pressed="true"');
  expect(move).toContain('disabled=""');
  const reset = tagOf(renderToStaticMarkup(<StatusStrip />), 'data-tooltip="Reset view');
  expect(reset).toContain('disabled=""');
  expect(cls(reset)).toContain("border-input");
});

test("the tools panel renders the active tab and the pressed tool from the controller", () => {
  open();
  editorController.leftTab = "effects";
  editorController.tool = "glow";
  const html = panel();
  const effects = tagOf(html, 'id="editor-tool-tab-effects"');
  expect(effects).toContain('aria-selected="true"');
  expect(tagOf(html, 'id="editor-tool-tab-select"')).toContain('aria-selected="false"');
  // SPM-56: the leaves are Buttons (the leaf variant); the leaf's shape is the
  // app's own class.
  expect(effects).toStartWith("<button");
  expect(cls(effects)).toContain("editor-tool-tab");
  expect(html).toMatch(/id="editor-tool-panel-effects" aria-labelledby="editor-tool-tab-effects"><h3/); // shown
  expect(html).toContain('id="editor-tool-panel-select" aria-labelledby="editor-tool-tab-select" hidden=""');
  expect(html).toMatch(/aria-pressed="true"[^>]*data-tooltip="Glow \(G\)/);
  expect(html).toMatch(/aria-pressed="false"[^>]*data-tooltip="Move \(V\)/);
});

test("tool buttons follow the tool with no session too (SPM-8), and Cancel download follows the controller", () => {
  editorController.tool = "wand";
  editorController.cancelDownloadShown = true;
  const html = panel();
  expect(html).toMatch(/aria-pressed="true"[^>]*data-tooltip="Wand \(W\)/);
  expect(tagOf(html, '>Cancel download</button>')).not.toContain('hidden=""');
  editorController.cancelDownloadShown = false;
  expect(tagOf(panel(), '>Cancel download</button>')).toContain('hidden=""');
});

test("an off readout takes the shared danger tone, not the retired .off class (SPM-56)", () => {
  // A 2×2 canvas misses the sticker set, so the readout is off.
  editorController.session = new EditorSession(newDocument({ width: 2, height: 2, pixels: new Uint8ClampedArray(16) }, "image", { width: 2, height: 2 }));
  const readout = tagOf(renderToStaticMarkup(<StatusStrip />), "editor-readout");
  expect(cls(readout)).toContain("tone-danger");
  expect(cls(readout)).toContain("tone-text");
  expect(cls(readout)).not.toContain("off");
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
