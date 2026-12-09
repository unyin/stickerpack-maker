// The Editor's React root (S08, SPM-48): the markup EditorApp renders from
// controller state, checked server-side so no DOM is needed. The el()-built
// panels are stubbed (ImperativeNode only renders their host), so what is
// asserted is React's own half: the DOM order the stylesheet depends on, and
// the message row, empty state and workspace rendering from controller state.
import { beforeEach, expect, mock, test } from "bun:test";
import "./editor-embed-stubs";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { IMPORT_MAX_SIDE } from "../src/editor/api";
import { editorController } from "../src/editor/app/editor-controller";
import { startCanvas, STICKER } from "../src/editor/model/constraints";
import { newDocument } from "../src/editor/model/document";
import { showStickerLink } from "../src/editor/save";
import { SessionEmoji } from "../src/editor/model/emoji";
import { EditorSession } from "../src/editor/model/session";
import { EffectControls } from "../src/editor/view/effect-controls";
import { originNow } from "../src/editor/view/save-dialog";
import { stripTooltipIds } from "./strip-tooltip-ids";
import { appMarkup } from "./shadcn-markup";

// The Tauri webview binding is not loadable outside the app (its effect never runs here).
// It counts live drag-drop registrations: a registration is live until its unlisten runs.
const dragDrop = { live: 0, calls: 0 };
mock.module("@tauri-apps/api/webview", () => ({
  getCurrentWebview: () => ({
    onDragDropEvent: () => {
      dragDrop.calls++;
      dragDrop.live++;
      return Promise.resolve(() => void dragDrop.live--);
    },
  }),
}));
// The lazy build's one part is the effect settings' store (SPM-56): its values
// with the Editor's handlers stubbed, as the panel only reads and writes them.
mock.module("../src/views/editor", () => ({
  renderEditor: () => ({
    effectControls: new EffectControls({ change: () => {}, pick: () => {}, apply: () => {}, cancel: () => {} }),
  }),
  isSaveShortcut: () => false,
}));
const { EditorApp } = await import("../src/views/editor/EditorApp");

// The right panel's markup with no session (S10): hidden, Layers shown, as
// built by tabSet in editor.ts at 11bacb6. (React's
// server markup spells the one attribute `spellCheck`; the DOM lowercases it.)
const RIGHT_PANEL =
  '<aside class="editor-layers" aria-label="Layers, actions and emoji" hidden="">' +
  '<div class="editor-tabrow" role="tablist" aria-label="Layers, actions and emoji">' +
  '<button type="button" tabindex="0" data-slot="button" role="tab" id="editor-layer-tab-layers" aria-selected="true" aria-controls="editor-layer-panel-layers" data-tooltip="Layers — The layer stack, base at the bottom; click a row to select a layer (Ctrl-click toggles)" class="editor-tool-tab"><span class="editor-tab-label" data-text="Layers">Layers</span></button>' +
  '<button type="button" tabindex="0" data-slot="button" role="tab" id="editor-layer-tab-actions" aria-selected="false" aria-controls="editor-layer-panel-actions" data-tooltip="Actions — Every undoable action this session, oldest first (read-only for now)" class="editor-tool-tab"><span class="editor-tab-label" data-text="Actions">Actions</span></button>' +
  '<button type="button" tabindex="0" data-slot="button" role="tab" id="editor-layer-tab-emoji" aria-selected="false" aria-controls="editor-layer-panel-emoji" data-tooltip="Emoji — The sticker&#x27;s Emoji String; 1–20 emoji, empty allowed" class="editor-tool-tab"><span class="editor-tab-label" data-text="Emoji">Emoji</span></button>' +
  "</div>" +
  '<div class="editor-tools-body">' +
  '<section class="editor-tabpanel" role="tabpanel" id="editor-layer-panel-layers" aria-labelledby="editor-layer-tab-layers">' +
  '<div class="editor-listbox editor-layers-box"><ol class="editor-layers-list"></ol></div>' +
  '<div class="editor-layer-actions" role="group" aria-label="Layer actions"></div>' +
  '<p class="editor-hint muted"></p></section>' +
  '<section class="editor-tabpanel" role="tabpanel" id="editor-layer-panel-actions" aria-labelledby="editor-layer-tab-actions" hidden="">' +
  '<div class="editor-listbox editor-actions-box"><ol class="editor-actions-list" aria-label="Action history"></ol></div>' +
  '<p class="editor-note muted">Read-only for now: jumping to an earlier step is planned.</p></section>' +
  '<section class="editor-tabpanel" role="tabpanel" id="editor-layer-panel-emoji" aria-labelledby="editor-layer-tab-emoji" hidden="">' +
  '<label class="editor-emoji-label" for="editor-emoji-input">Emoji String</label>' +
  '<textarea data-slot="textarea" class="editor-emoji-input" id="editor-emoji-input" rows="5" spellCheck="false" aria-label="Emoji String" disabled="" title="Emoji String — Enter or leaving the box commits it; 1–20 emoji (a warning shows past 20), empty allowed" data-tooltip="Emoji String — Enter or leaving the box commits it; 1–20 emoji (a warning shows past 20), empty allowed"></textarea>' +
  '<p class="editor-hint muted">1–20 emoji — a warning shows past 20; empty is allowed. The box holds five rows and never resizes.</p></section>' +
  "</div></aside>";

beforeEach(() => {
  editorController.session = null;
  editorController.busy = false;
  editorController.message = { text: "", tone: "error", links: [] };
});

test("renders today's DOM order: toolbar, message, empty state, workspace(tools, canvas, right panel), status strip", () => {
  // Disabled controls carry the inert tooltip trigger's id/marker (stable tree);
  // shadcn's utility classes are cut to the app's own (both markers are noise).
  const html = appMarkup(stripTooltipIds(renderToStaticMarkup(<EditorApp />)));
  // The toolbar, tools panel and status strip are React's own markup now (S09); the right panel's markup is RightPanel's (S10).
  const landmarks = [
    '<section class="view editor"><div class="editor-toolbar" hidden="">',
    '<p class="editor-message tone-danger tone-text" role="alert"></p>',
    '<div class="editor-empty">',
    '<div class="editor-workspace" hidden=""><aside class="editor-tools" aria-label="Tools" hidden="">',
    `</aside>${""}<div class="editor-canvas"></div>${appMarkup(stripTooltipIds(RIGHT_PANEL))}</div>`,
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
  const html = appMarkup(renderToStaticMarkup(<EditorApp />));
  expect(html).toContain('<div class="editor-empty" hidden="">');
  expect(html).toContain('<div class="editor-workspace">');
});

test("Open image disables while the controller is busy", () => {
  editorController.busy = true;
  const tag = /<button[^>]*>Open image<\/button>/.exec(renderToStaticMarkup(<EditorApp />))![0];
  expect(tag).toContain('data-slot="button"');
  expect(tag).toContain('disabled=""');
});

test("the message row renders the controller's text, tone and links (a SavedLink as the link button, strings as text)", () => {
  const sticker = { id: 7, packId: 3, position: 2, fileName: "a.png", format: "png", emojiString: "" } as const;
  const link = { kind: "sticker", sticker, packTitle: "Cats", generation: 0 } as const;
  editorController.message = { text: "Saved. ", tone: "note", links: [link, " tail"] };
  const html = appMarkup(renderToStaticMarkup(<EditorApp />));
  const { text, label } = showStickerLink(sticker, "Cats");
  // The link is a Tip: its text rides data-tooltip (the styled tooltip), not a title.
  const button = new RegExp(
    `<button type="button"[^>]*aria-label="${label}"[^>]*data-tooltip="${label}" class="editor-link">${text}</button>`,
  );
  expect(html).toMatch(new RegExp(`<p class="editor-message is-note" role="alert">Saved\. ${button.source} tail</p>`));
});

test("a view mounted after a Library re-point shows the disabled Emoji box and the other-Library Replace refusal at once", async () => {
  // The Editor is off screen (nothing rendered): the Settings re-point runs headless.
  const c = editorController;
  try {
    c.session = new EditorSession(newDocument({ width: 2, height: 2, pixels: new Uint8ClampedArray(16) }, "image", startCanvas(STICKER)));
    c.origin = { stickerId: 1, packId: 2, position: 0, packTitle: "Pack" };
    c.emoji = new SessionEmoji({ kind: "origin", stickerId: 1, packId: 2, otherLibrary: false }, c.emojiStore);
    c.forgetOrigin();
    // Then the Editor is switched to: its first render already shows the stale state.
    const html = renderToStaticMarkup(<EditorApp />);
    const box = html.match(/<textarea[^>]*id="editor-emoji-input"[^>]*>/)?.[0] ?? "";
    expect(box).toContain('disabled=""');
    expect(box).toContain(`title="Emoji String — ${c.emoji.blocked?.message}`);
    expect(c.emoji.blocked?.message).toContain("Library");
    // Replace's lookup (the save dialog's and the close warning's ONE lookup) refuses with the other-Library wording.
    const lookup = await originNow(c.origin);
    expect("gone" in lookup && lookup.gone).toContain("belongs to the Library used before, so it cannot be replaced");
  } finally {
    c.session = null;
    c.origin = null;
    c.emoji = null;
    // forgetOrigin() bumped the shared singleton's counter; tests in other files
    // (editor-controller's forgetOrigin test) count from 0 when they run after this.
    c.libraryGeneration = 0;
  }
});

// Exit criterion: after three tab-switch round trips, one drag-drop handler and
// one set of document listeners are live. The repo has no DOM test environment,
// so the component function runs under a stand-in hook dispatcher that records
// its effects: mounting runs them, unmounting runs their cleanups.
// The stub replaces React's private hook dispatcher (internals `.H`) and was
// written against react 19.3.1. A new hook used by EditorApp must be added to
// the stub below; an unknown hook throws, naming it.
const EFFECT_COUNT = 2; // EditorApp's OWN effects: the document listeners, the drag-drop registration. The dispatcher stand-in runs only EditorApp's function, so the React children (Toolbar, ToolsPanel, CanvasPanel, RightPanel, StatusStrip) are never rendered and their effects are not counted
type Effect = () => void | (() => void);
function mountEditor(): { unmount: () => void; effectCount: number } {
  const internals = (React as unknown as { __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE: { H: unknown } })
    .__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
  const effects: Effect[] = [];
  const previous = internals.H;
  const known: Record<string, unknown> = {
    useLayoutEffect: (fn: Effect) => void effects.push(fn),
    useEffect: (fn: Effect) => void effects.push(fn),
    useState: (init: unknown) => [init, () => {}],
    useSyncExternalStore: (_subscribe: unknown, snapshot: () => unknown) => snapshot(),
  };
  internals.H = new Proxy(known, {
    get: (target, name) => {
      if (typeof name === "string" && name.startsWith("use") && !(name in target)) {
        throw new Error(`editor-react-root test: hook stub missing ${name}; add it to the dispatcher stand-in`);
      }
      return target[name as string];
    },
  });
  try {
    EditorApp();
  } finally {
    internals.H = previous;
  }
  const cleanups = effects.map((fn) => fn()).filter((c): c is () => void => typeof c === "function");
  return { unmount: () => cleanups.forEach((c) => c()), effectCount: effects.length };
}

test("three mount/unmount round trips leave one drag-drop handler and one set of document listeners", async () => {
  const added: Array<[string, unknown]> = [];
  const removed: Array<[string, unknown]> = [];
  const g = globalThis as { document?: unknown };
  const hadDocument = "document" in g;
  const previousDocument = g.document;
  g.document = {
    addEventListener: (type: string, fn: unknown) => void added.push([type, fn]),
    removeEventListener: (type: string, fn: unknown) => void removed.push([type, fn]),
  };
  try {
    dragDrop.live = 0;
    for (let i = 0; i < 3; i++) {
      mountEditor().unmount();
      await Promise.resolve(); // the unlisten runs after the registration's promise resolves
      await Promise.resolve();
    }
    const mounted = mountEditor();
    const unmount = mounted.unmount;
    await Promise.resolve();
    expect(mounted.effectCount).toBe(EFFECT_COUNT);
    expect(dragDrop.calls).toBe(4);
    expect(dragDrop.live).toBe(1);
    const liveListeners = added.filter(([t, fn]) => !removed.some(([rt, rfn]) => rt === t && rfn === fn));
    expect(liveListeners.map(([t]) => t).sort()).toEqual(["keydown", "keyup", "paste"]);
    unmount();
    await Promise.resolve();
    await Promise.resolve();
    expect(dragDrop.live).toBe(0);
  } finally {
    if (hadDocument) g.document = previousDocument;
    else delete g.document;
  }
});
