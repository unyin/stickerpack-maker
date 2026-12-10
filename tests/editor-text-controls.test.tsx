// The Text section as React (S11, SPM-51): its markup from controller state, and
// the SPM-87 rules the section carries — which presses and blurs keep an open
// text edit open and which end it (docs/SPEC.md §6). The repo has no DOM test
// environment, so the guards run against stand-in nodes and a stand-in document
// that records the listeners; the rules under test are the guards' own.
import { afterEach, beforeEach, expect, test } from "bun:test";
import "./editor-embed-stubs";
import { renderToStaticMarkup } from "react-dom/server";
import { editorController as controller } from "../src/editor/app/editor-controller";
import { cls, tagOf } from "./shadcn-markup";
import type { EditorStage } from "../src/editor/view/stage";
import type { TextEditOverlay } from "../src/editor/view/text-edit";
import { stripTooltipIds } from "./strip-tooltip-ids";
const { TextControls } = await import("../src/views/editor/TextControls");
const { bindTextEditGuards, keepEditOnLabelClick, withinStyleCluster } = await import("../src/views/editor/text-overlay");

// ---- Markup ----

const markup = () => renderToStaticMarkup(<TextControls section={{ current: null }} />);

beforeEach(() => {
  controller.session = null;
  controller.busy = false;
  controller.fonts = ["Arial"];
  controller.fontsProblem = null;
  controller.editStyle = null;
});

test("the controls keep the section's order, names and tooltips, on shadcn components (SPM-56)", () => {
  const html = markup();
  // The order the el() build had: the two actions, then the five style controls.
  let at = 0;
  for (const anchor of ['>Add text</button>', '>Edit text</button>', 'aria-label="Font size"', "Text colour", "Outline colour", 'aria-label="Text outline width"']) {
    const found = html.indexOf(anchor, at);
    expect(found).toBeGreaterThanOrEqual(at);
    at = found;
  }
  // Enabled, so every tooltip is the styled one: the text rides data-tooltip
  // and no native title is left behind (the two would show twice).
  for (const text of [
    "Add text — Type a new text layer in the chosen font, size and colour (Enter to finish, Shift+Enter for a new line)",
    "Edit text — Edit the selected text layer's text (or double-click it)".replace("'", "&#x27;"),
    "Font — The font of the next text",
    "Font size — The size of the next text in px (1–1000)",
    "Text colour — The colour of the next text",
    "Text outline colour — The outline colour of the next text",
    "Text outline width — The outline width of the next text in px (0 for no outline)",
  ]) expect(html).toContain(`data-tooltip="${text}"`);
  expect(html).not.toContain("title=");
  // The actions are outline Buttons; the two number fields are Inputs that keep
  // the panel's own class and their own range; the swatches stay the app's
  // native colour input (SPEC §2).
  expect(html).toContain('<div class="editor-tool-list">');
  expect(cls(tagOf(html, 'data-tooltip="Add text —'))).toContain("border-input");
  const size = tagOf(html, 'aria-label="Font size"');
  expect(size).toStartWith("<input");
  expect(size).toContain('type="number"');
  expect(size).toContain('min="1" max="1000"');
  expect(cls(size)).toContain("editor-side-input");
  const colour = tagOf(html, 'aria-label="Text colour"');
  expect(colour).toStartWith("<input");
  expect(colour).toContain('data-slot="input"');
  expect(cls(colour)).toContain("editor-color-input");
  expect(colour).toContain('type="color"');
  expect(html).toContain('<span class="editor-cap">Text colour</span>');
  expect(html).toContain('<span class="editor-cap">Outline colour</span>');
  // The two number rows keep the panel's field-row wrappers (the 4px column).
  expect(html).toContain('<label class="editor-field editor-field-indent editor-field-nowrap">Size ');
  expect(html).toContain('<label class="editor-field editor-field-indent editor-field-nowrap">Outline ');
  expect(tagOf(html, 'aria-label="Text outline width"')).toContain('min="0" max="100"');
});

test("while the fonts are loading or missing every control says why, name stem kept", () => {
  controller.fonts = null;
  // The inert trigger's id/marker ride the disabled controls too (stable tree); the contract is the rest.
  const html = stripTooltipIds(markup());
  // Disabled: the reason is the native title, the styled tooltip's fallback (SPEC §2).
  const addAction = tagOf(html, 'data-tooltip="Add text — Looking for the installed fonts…"');
  expect(addAction).toContain('disabled=""');
  expect(addAction).toContain('data-tooltip="Add text — Looking for the installed fonts…"');
  const size = tagOf(html, 'title="Font size — Looking for the installed fonts…"');
  expect(size).toContain('disabled=""');
  expect(size).toContain('aria-label="Font size"');
  expect(cls(size)).toContain("editor-side-input");
});

test("the open edit's pending style names the target in the tooltips (SPM-87)", () => {
  controller.editStyle = { text: "hi", fontFamily: "Arial", fontSize: 40, color: "#112233", outline: null };
  expect(markup()).toContain("The size of the text being edited in px");
});

test("busy disables the controls but not the Edit text rule's own reason", () => {
  controller.busy = true;
  const html = markup();
  // Disabled: the reason rides the native title fallback with the data-tooltip marker (SPEC §2).
  expect(tagOf(html, 'data-tooltip="Add text —')).toContain('disabled=""');
  expect(tagOf(html, 'title="Text colour — The colour of the next text"')).toContain('disabled=""');
});

test("during a scroll restyle only Size and Outline width stay enabled (SPM-118)", () => {
  controller.busy = true;
  controller.scrollQueue = [];
  try {
    const html = markup();
    expect(tagOf(html, 'aria-label="Font size"')).not.toContain('disabled=""');
    expect(tagOf(html, 'aria-label="Text outline width"')).not.toContain('disabled=""');
    expect(tagOf(html, 'data-tooltip="Add text —')).toContain('disabled=""');
    expect(tagOf(html, 'title="Text colour — The colour of the next text"')).toContain('disabled=""');
  } finally {
    controller.scrollQueue = null;
  }
});

// ---- The SPM-87 guards ----

type Listener = (e: never) => void;

/** A stand-in node: `contains` follows the children, as Node.contains does (itself included). */
class FakeNode {
  readonly own: { type: string; fn: Listener }[] = [];
  constructor(readonly children: FakeNode[] = []) {}
  addEventListener(type: string, fn: Listener): void {
    this.own.push({ type, fn });
  }
  removeEventListener(type: string, fn: Listener): void {
    const i = this.own.findIndex((l) => l.type === type && l.fn === fn);
    if (i >= 0) this.own.splice(i, 1);
  }
  contains(other: unknown): boolean {
    return other === this || this.children.some((c) => c.contains(other));
  }
}

const listeners: { type: string; fn: Listener; capture: boolean }[] = [];
const g = globalThis as { document?: unknown; Node?: unknown };
let savedDocument: unknown;
let savedNode: unknown;
const body = new FakeNode();

beforeEach(() => {
  savedDocument = g.document;
  savedNode = g.Node;
  g.Node = FakeNode;
  g.document = {
    body,
    addEventListener: (type: string, fn: Listener, capture?: boolean) => void listeners.push({ type, fn, capture: capture === true }),
    removeEventListener: (type: string, fn: Listener) => {
      const i = listeners.findIndex((l) => l.type === type && l.fn === fn);
      if (i >= 0) listeners.splice(i, 1);
    },
  };
});
afterEach(() => {
  g.document = savedDocument;
  g.Node = savedNode;
  listeners.length = 0;
  controller.textOverlay = null;
  controller.stage = null;
});

/** The Text tab as nodes: the section holds a blank row, a label row, the two actions and the cluster. */
function tab() {
  const blank = new FakeNode();
  const sizeLabel = new FakeNode();
  const addText = new FakeNode();
  const editTextButton = new FakeNode();
  const sizeField = new FakeNode();
  const eyedropper = new FakeNode();
  const section = new FakeNode([blank, sizeLabel, addText, editTextButton, sizeField, eyedropper]);
  const outside = new FakeNode(); // the canvas, a tool button, a layer row...
  return { blank, sizeLabel, addText, editTextButton, sizeField, eyedropper, section, outside };
}

/** An overlay stand-in recording what the guards ask of it. */
function overlay(state: { open?: boolean; parked?: boolean; textarea?: FakeNode } = {}) {
  const calls: string[] = [];
  const stand = {
    isOpen: state.open ?? true,
    isParked: state.parked ?? false,
    owns: (t: unknown) => t === state.textarea && t !== undefined,
    commitOpen: () => void calls.push("commit"),
    refocus: () => void calls.push("refocus"),
  };
  controller.textOverlay = stand as unknown as TextEditOverlay;
  return calls;
}

function bind(n: ReturnType<typeof tab>) {
  const cleanup = bindTextEditGuards({
    section: () => n.section as unknown as HTMLElement,
    actions: [n.addText, n.editTextButton] as unknown as HTMLElement[],
    cluster: [n.sizeField, n.eyedropper] as unknown as HTMLElement[],
  });
  return cleanup;
}

/** Fire the document's capture-phase pointerdown; returns whether the guard suppressed it. */
function press(target: unknown, button = 0): boolean {
  let prevented = false;
  const down = listeners.find((l) => l.type === "pointerdown")!;
  expect(down.capture).toBe(true);
  (down.fn as (e: unknown) => void)({ button, target, preventDefault: () => (prevented = true) });
  return prevented;
}

test("a press on blank space or a label row of the Text tab keeps the edit open and swallows the press", () => {
  const n = tab();
  const calls = overlay();
  bind(n);
  expect(press(n.blank)).toBe(true);
  expect(press(n.sizeLabel)).toBe(true);
  expect(press(n.section)).toBe(true);
  expect(calls).toEqual([]);
});

test("a press on Add text, Edit text, the canvas or any other panel commits the edit, unsuppressed", () => {
  const n = tab();
  const calls = overlay();
  bind(n);
  for (const target of [n.addText, n.editTextButton, n.outside]) expect(press(target)).toBe(false);
  expect(calls).toEqual(["commit", "commit", "commit"]);
});

test("the style cluster, the overlay's own textarea and a colour pick never commit", () => {
  const n = tab();
  const textarea = new FakeNode();
  const calls = overlay({ textarea });
  bind(n);
  expect(press(n.sizeField)).toBe(false);
  expect(press(n.eyedropper)).toBe(false);
  expect(press(textarea)).toBe(false);
  controller.stage = { isPicking: () => true } as unknown as EditorStage;
  expect(press(n.outside)).toBe(false);
  expect(calls).toEqual([]);
});

test("only the primary button ends or suppresses; with no edit open nothing happens", () => {
  const n = tab();
  const calls = overlay();
  bind(n);
  expect(press(n.outside, 1)).toBe(false); // a middle-button pan keeps the edit
  expect(press(n.blank, 2)).toBe(false); // a right-click too
  expect(calls).toEqual([]);
  const closed = overlay({ open: false });
  expect(press(n.outside)).toBe(false);
  expect(press(n.blank)).toBe(false);
  expect(closed).toEqual([]);
});

/** Fire a style control's own focusout listener toward `to`. */
function focusOut(control: FakeNode, to: unknown): void {
  const fire = control.own.filter((l) => l.type === "focusout");
  expect(fire.length).toBe(1);
  for (const l of fire) (l.fn as (e: unknown) => void)({ relatedTarget: to });
}

test("a parked edit commits when a style control hands focus outside, never to the cluster, the textarea, nothing or the body", () => {
  const n = tab();
  const textarea = new FakeNode();
  const calls = overlay({ parked: true, textarea });
  bind(n);
  focusOut(n.sizeField, n.eyedropper); // inside the cluster
  focusOut(n.sizeField, textarea); // back into the text box
  focusOut(n.sizeField, null); // focus going nowhere
  focusOut(n.sizeField, body);
  expect(calls).toEqual([]);
  focusOut(n.sizeField, n.outside); // a button, a tab, another input
  expect(calls).toEqual(["commit"]);
  const unparked = overlay({ parked: false });
  focusOut(n.sizeField, n.outside); // an unparked edit is the textarea's own blur's business
  expect(unparked).toEqual([]);
});

test("the cleanup removes the document guard and forgets the cluster", () => {
  const n = tab();
  overlay();
  const cleanup = bind(n);
  expect(withinStyleCluster(n.sizeField)).toBe(true);
  expect(withinStyleCluster(n.outside)).toBe(false);
  cleanup();
  expect(listeners.some((l) => l.type === "pointerdown")).toBe(false);
  expect(n.sizeField.own).toEqual([]);
  expect(withinStyleCluster(n.sizeField)).toBe(false);
});

test("a click on a Size or Outline label row drops the label's activation while an edit is open, except on the field", () => {
  const field = new FakeNode();
  const guard = keepEditOnLabelClick({ current: field as unknown as HTMLInputElement });
  const click = (target: unknown) => {
    let prevented = false;
    guard({ target, preventDefault: () => (prevented = true) } as never);
    return prevented;
  };
  overlay();
  expect(click(new FakeNode())).toBe(true);
  expect(click(field)).toBe(false);
  overlay({ open: false });
  expect(click(new FakeNode())).toBe(false);
});
