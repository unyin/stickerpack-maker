// The EditorController's store (SPM-47, plan.md contract #4): one notify per
// command, the synchronous-only depth bracket, the pre-notify effect-basis
// discard, and the session forwarder's place behind the stage's own listener.
// Pure state checks: no DOM, no view — the controller is the store the el()
// view renders from, so its notify counts are what "one synchronous render
// per command" rests on.
import { expect, test } from "bun:test";
import {
  EditorController,
  editorController,
  surfacedTab,
  TOOL_PANEL,
  type EffectControlsPort,
} from "../src/editor/app/editor-controller";
import { startCanvas, STICKER, THUMBNAIL } from "../src/editor/model/constraints";
import { addRasterLayer, centeredPlacement, IDENTITY, newDocument, type RgbaImage } from "../src/editor/model/document";
import { SessionEmoji } from "../src/editor/model/emoji";
import { EditorSession } from "../src/editor/model/session";
import { moveWandGesture, startWandGesture } from "../src/editor/model/wand";
import { WARP_DEFAULTS } from "../src/editor/model/warp";
import type { EditorStage } from "../src/editor/view/stage";
import type { TextEditOverlay } from "../src/editor/view/text-edit";

function image(width = 4, height = 4): RgbaImage {
  return { width, height, pixels: new Uint8ClampedArray(width * height * 4) };
}

/** A controller with a live session, as a session start leaves it. */
function started(): { controller: EditorController; session: EditorSession } {
  const controller = new EditorController();
  const session = new EditorSession(newDocument(image(), "image", startCanvas(STICKER)));
  controller.session = session;
  return { controller, session };
}

/** Counts notifies through the store's own subscribe: the view's path. */
function counter(controller: EditorController): () => number {
  let count = 0;
  controller.subscribe(() => count++);
  return () => count;
}

/** The stage's stand-in: attachStage stores it and subscribes the forwarder. */
function someStage(): EditorStage {
  return { setTool: () => {} } as unknown as EditorStage;
}

/** A document edit the forwarder sees: one that really changes the document. */
function addLayer(session: EditorSession): void {
  session.apply("Add image as layer", (doc) => addRasterLayer(doc, image(2, 2), "Layer", centeredPlacement(doc, image(2, 2))));
}

test("setTool notifies once, with its tab write nested inside it", () => {
  const { controller } = started();
  const notifies = counter(controller);
  controller.setTool("rect");
  expect(notifies()).toBe(1);
  expect(controller.tool).toBe("rect");
  expect(controller.leftTab).toBe("select"); // the tool's category
  expect(controller.leftTabShows).toBe(1); // one write, for the render pass to show
});

// SPM-88 (owner decision 2026-11-30): Move is the one tool that never surfaces
// its tab. Its button, and every automatic return to Move (Cut, an effect
// Cancel or Apply, a discarded preview, a text edit ending), leave the left
// panel where it is; only Move's shortcut surfaces Select. The notify shape is
// today's — one command, no extra tab write.
test("setTool(\"move\") moves the tool and leaves the left tab where it is", () => {
  const { controller } = started();
  controller.setTool("outline"); // its category shows
  expect(controller.leftTab).toBe("effects");
  const notifies = counter(controller);
  controller.setTool("move"); // what effect Cancel and Apply run
  expect(notifies()).toBe(1);
  expect(controller.tool).toBe("move");
  expect(controller.leftTab).toBe("effects"); // still Effects, not Select
  expect(controller.leftTabShows).toBe(1); // no write, so no re-show
});

test("setTool(\"move\") leaves the Text tab alone too", () => {
  const { controller } = started();
  controller.surfaceLeftTab("text");
  const notifies = counter(controller);
  controller.setTool("move"); // a text edit ending: the tool is Move then
  expect(notifies()).toBe(1);
  expect(controller.tool).toBe("move");
  expect(controller.leftTab).toBe("text"); // the panel stays where it was
});

// SPM-88 (owner decision 2026-11-30): the non-Move branch is the whole table —
// every tool but Move surfaces its category through setTool, and surfacedTab
// itself is that table for all of them. The keys are the CanvasTool union, so
// the loop covers every tool the app can select.
test("setTool surfaces the category of every non-Move tool", () => {
  const tools = (Object.keys(TOOL_PANEL) as (keyof typeof TOOL_PANEL)[]).filter((tool) => tool !== "move");
  for (const tool of tools) {
    expect(surfacedTab(tool)).toBe(TOOL_PANEL[tool]); // the decision, for every tool
    const { controller } = started();
    controller.setTool(tool);
    expect(controller.leftTab).toBe(TOOL_PANEL[tool]); // and what setTool writes
  }
});

test("a non-Move hotkey surfaces its category, in its one command", () => {
  const { controller } = started();
  controller.surfaceLeftTab("paint"); // the panel starts away from Select
  const notifies = counter(controller);
  controller.setToolByShortcut("rect"); // what the keydown handler's tool branch calls
  expect(notifies()).toBe(1); // setTool and its tab write are nested in it
  expect(controller.tool).toBe("rect");
  expect(controller.leftTab).toBe("select");
});

test("the Move hotkey surfaces Select: the one Move path that writes the tab", () => {
  const { controller } = started();
  controller.setTool("outline"); // the panel starts away from Select
  expect(controller.leftTab).toBe("effects");
  const notifies = counter(controller);
  controller.setToolByShortcut("move"); // what the keydown handler's tool branch calls
  expect(notifies()).toBe(1); // setTool and the tab write are nested in it
  expect(controller.tool).toBe("move");
  expect(controller.leftTab).toBe("select");
});

test("openTextEditing notifies once for the pair: Move, then the Text tab", () => {
  const { controller } = started();
  const notifies = counter(controller);
  controller.openTextEditing(); // what beginTextEdit (the view's editText) nests
  expect(notifies()).toBe(1); // setTool and surfaceLeftTab are nested in it
  expect(controller.tool).toBe("move");
  expect(controller.leftTab).toBe("text"); // the editing surface's tab wins the pass
  expect(controller.leftTabShows).toBe(1); // Move writes no tab, so only Text is shown
});

test("a left tab click notifies once and writes the tab", () => {
  const { controller } = started();
  const notifies = counter(controller);
  controller.surfaceLeftTab("paint");
  expect(notifies()).toBe(1);
  expect(controller.leftTab).toBe("paint");
});

test("the T shortcut notifies once and surfaces Text", () => {
  const { controller } = started();
  const notifies = counter(controller);
  controller.surfaceLeftTab("text"); // what the keydown handler's text-tab branch calls
  expect(notifies()).toBe(1);
  expect(controller.leftTab).toBe("text");
});

test("a silent commitEmoji notifies once: the stored string still renders", async () => {
  const { controller } = started();
  controller.emoji = new SessionEmoji({ kind: "staged" }, { read: async () => "", write: async () => "" });
  const notifies = counter(controller);
  await controller.commitEmoji("🐱");
  expect(notifies()).toBe(1);
  expect(controller.emojiDraft).toBe("🐱");
  expect(controller.message.tone).toBe("error"); // no warning: nothing was said
});

test("endWand notifies once even when the fill did not change", () => {
  const { controller } = started();
  const gesture = moveWandGesture(startWandGesture({ x: 10, y: 10 }, 40), { x: 10, y: 60 }, 1);
  controller.wand = {
    layerId: "layer",
    image: image(),
    transform: IDENTITY,
    mode: "replace",
    base: [],
    gesture,
    filled: gesture.tolerance, // the fill already ran at this tolerance: no re-fill follows
    stepped: undefined,
    fills: 1,
  };
  const notifies = counter(controller);
  controller.endWand();
  expect(notifies()).toBe(1);
  expect(controller.tolerance).toBe(gesture.tolerance);
  expect(controller.toleranceValue).toBe(gesture.tolerance); // pending for the render pass
});

/** The EffectControls island's port, holding a warp radius a test can move. */
function effectsPort(radius: number): { port: EffectControlsPort; settings: { radius: number; strength: number } } {
  const settings = { radius, strength: 40 };
  const port: EffectControlsPort = {
    effect: () => ({ kind: "glow", color: "#ffffff", size: 4, strength: 50 }) as never,
    warp: () => settings,
    setWarp: (next) => Object.assign(settings, next),
  };
  return { port, settings };
}

test("effectSettingsChanged notifies once: the slider bumps the version", () => {
  const { controller } = started();
  controller.attachEffectControls(effectsPort(30).port);
  const notifies = counter(controller);
  controller.effectSettingsChanged();
  expect(notifies()).toBe(1);
});

// S08: the stage's brush radius reads the controller, never the island.
test("warpRadius starts at the default and follows the island's radius on a slider change", () => {
  const { controller } = started();
  expect(controller.warpRadius).toBe(WARP_DEFAULTS.radius);
  const { port, settings } = effectsPort(30);
  controller.attachEffectControls(port);
  settings.radius = 77; // the slider moved
  controller.effectSettingsChanged();
  expect(controller.warpRadius).toBe(77);
});

test("run() notifies exactly twice: its start and its finally", async () => {
  const { controller } = started();
  const notifies = counter(controller);
  await controller.run(async () => {});
  expect(notifies()).toBe(2);
});

test("run()'s start bracket holds the action's synchronous prefix: a command in it adds none", async () => {
  const { controller } = started();
  const notifies = counter(controller);
  await controller.run(async () => {
    controller.say("Preparing…", "note"); // nested in the start bracket
    controller.surfaceLeftTab("paint"); // nested too
  });
  expect(notifies()).toBe(2); // still the start and the finally only
  expect(controller.message.text).toBe("Preparing…");
  expect(controller.leftTab).toBe("paint");
});

test("the bracket is never held across an await: a tab click mid-run notifies at once", async () => {
  const { controller } = started();
  const notifies = counter(controller);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const running = controller.run(async () => {
    await gate;
  });
  // The action's synchronous prefix nests inside run()'s start: one notify.
  expect(notifies()).toBe(1);
  // A continuation during the await is its own outermost command.
  controller.surfaceLeftTab("paint");
  expect(notifies()).toBe(2);
  release();
  await running;
  expect(notifies()).toBe(3); // run()'s finally
});

test("an editAsync's continuation notifies at once while the edit still runs", async () => {
  const { controller, session } = started();
  const notifies = counter(controller);
  let finish!: (result: null) => void;
  const work = new Promise<null>((resolve) => {
    finish = resolve;
  });
  const editing = controller.editAsync(session, { doing: "cropping", done: "cropped" }, () => work, () => {});
  expect(notifies()).toBe(0); // nothing to render while the snapshot is out
  controller.say("Downloading the model 40%", "note"); // a progress tick, mid-await
  expect(notifies()).toBe(1);
  finish(null);
  await editing;
  expect(notifies()).toBe(1);
});

test("a stage-driven session change whose basis discards notifies once, its setTool nested", () => {
  const { controller, session } = started();
  controller.attachStage(someStage());
  controller.setTool("outline"); // bases the tool on the document it sees now
  expect(controller.basis).not.toBeNull();
  const notifies = counter(controller);
  addLayer(session); // the stage's own edit: the session notifies, the forwarder relays it
  expect(notifies()).toBe(1);
  expect(controller.tool).toBe("move"); // the discard ran inside that one notify
  expect(controller.leftTab).toBe("effects"); // the discard keeps the outline's tab (SPM-88)
  expect(controller.basis).toBeNull();
});

test("attachStage notifies once outside a command and adds none inside startSession", () => {
  const { controller } = started();
  const outside = counter(controller);
  controller.attachStage(someStage());
  expect(outside()).toBe(1);

  // Inside a command the registration adds none: only the command's own exit notifies.
  const fresh = new EditorController();
  fresh.session = new EditorSession(newDocument(image(), "image", startCanvas(STICKER)));
  const inside = counter(fresh);
  fresh.setTool("rect"); // any command
  expect(inside()).toBe(1);
  expect(fresh.stage).toBeNull(); // the stage is the view's: built after the notify, in an effect
});

// S08: no session-start event any more: the view builds the stage in an effect
// keyed on the session, so startSession is one command with one notify.
test("startSession notifies once, builds no stage, and drops any cached view", () => {
  const controller = new EditorController();
  controller.viewTransform = { scale: 2, x: 5, y: 6 };
  const notifies = counter(controller);
  controller.startSession({ image: image(), name: "image" }, STICKER, null, null);
  expect(notifies()).toBe(1);
  expect(controller.session).not.toBeNull();
  expect(controller.stage).toBeNull();
  expect(controller.viewTransform).toBeNull(); // a new session fits as ever
});

test("endSession detaches the stage and drops the cached view, in one notify", () => {
  const { controller } = started();
  controller.attachStage(someStage());
  controller.viewTransform = { scale: 2, x: 5, y: 6 };
  const notifies = counter(controller);
  controller.endSession();
  expect(notifies()).toBe(1); // detachStage nests in the command
  expect(controller.stage).toBeNull();
  expect(controller.viewTransform).toBeNull();
  expect(controller.session).toBeNull();
});

test("detachStage unhooks the forwarder; a re-attach puts it back behind the stage's own listener (remount)", () => {
  const controller = new EditorController();
  const session = new EditorSession(newDocument(image(), "image", startCanvas(STICKER)));
  controller.session = session;
  const order: string[] = [];
  // Mount 1: the stage's own listener, then the forwarder.
  const unsubscribeFirst = session.subscribe(() => order.push("stage1"));
  controller.attachStage(someStage());
  controller.subscribe(() => order.push("forwarder")); // the store listener the forwarder's notify reaches
  // The tab switch: cleanup saves nothing here, detaches, destroys the stage.
  unsubscribeFirst();
  controller.detachStage();
  expect(controller.stage).toBeNull();
  order.length = 0; // detachStage's own notify
  addLayer(session);
  expect(order).toEqual([]); // no forwarder, no stage listener: nothing runs while unmounted
  // Mount 2: a new stage subscribes first, the attach re-takes the forwarder after it.
  session.subscribe(() => order.push("stage2"));
  controller.attachStage(someStage());
  order.length = 0;
  addLayer(session);
  expect(order).toEqual(["stage2", "forwarder"]); // stage first, controller forwarder second
});

test("detachStage notifies like attachStage, none extra inside a command", () => {
  const { controller } = started();
  controller.attachStage(someStage());
  const outside = counter(controller);
  controller.detachStage();
  expect(outside()).toBe(1);
});

// S08: the zoom label's channel. The stage reports every pan and zoom frame
// here; none of them may re-render the Editor.
test("setZoom reaches its own subscribers and never bumps the version or the store", () => {
  const { controller } = started();
  const versionBefore = controller.version;
  const storeNotifies = counter(controller);
  const seen: number[] = [];
  const unsubscribe = controller.subscribeView(() => seen.push(controller.zoom));
  controller.setZoom(0.5);
  controller.setZoom(2);
  expect(seen).toEqual([0.5, 2]);
  expect(controller.version).toBe(versionBefore);
  expect(storeNotifies()).toBe(0);
  unsubscribe();
  controller.setZoom(1);
  expect(seen).toEqual([0.5, 2]);
});

// S08: the overlay CanvasPanel creates per mount registers like the stage does.
test("the text overlay registers silently and detaches only itself", () => {
  const { controller } = started();
  const notifies = counter(controller);
  const first = { isOpen: false } as unknown as TextEditOverlay;
  const second = { isOpen: false } as unknown as TextEditOverlay;
  controller.attachTextOverlay(first);
  expect(controller.textOverlay).toBe(first);
  controller.attachTextOverlay(second); // the next mount registers before the old one's cleanup
  controller.detachTextOverlay(first); // a stale cleanup must not drop the live overlay
  expect(controller.textOverlay).toBe(second);
  controller.detachTextOverlay(second);
  expect(controller.textOverlay).toBeNull();
  expect(notifies()).toBe(0);
});

test("the session-end event stays: CanvasPanel closes the overlay from it, before the notify renders", () => {
  const { controller } = started();
  const order: string[] = [];
  controller.subscribeSessionEnd(() => order.push("overlay closed"));
  controller.subscribe(() => order.push("render"));
  controller.endSession();
  expect(order).toEqual(["overlay closed", "render"]);
});

test("attachStage puts the forwarder after the stage's own session listener", () => {
  const controller = new EditorController();
  const session = new EditorSession(newDocument(image(), "image", startCanvas(STICKER)));
  controller.session = session;
  let forwarderRan = false;
  let stageSawForwarder: boolean | null = null;
  // The stage's own listener, as its constructor subscribes it.
  session.subscribe(() => {
    stageSawForwarder = forwarderRan;
  });
  controller.subscribe(() => {
    forwarderRan = true;
  });
  controller.attachStage(someStage()); // its own notify runs the view listener once
  forwarderRan = false;
  stageSawForwarder = null;
  addLayer(session);
  expect(stageSawForwarder).toBe(false); // the canvas redrew first
  expect(forwarderRan).toBe(true);
  // Re-attaching (a stage rebuild) keeps the forwarder last: unsubscribe +
  // subscribe moves it to the end of the session's listener set.
  controller.attachStage(someStage());
  forwarderRan = false;
  stageSawForwarder = null;
  addLayer(session);
  expect(stageSawForwarder).toBe(false);
});

// The view's forgetEditorOrigin() is a one-line delegation to this method, so
// this is the headless path the Settings Library re-point takes: the module
// singleton is state, and with no view built the notify has no subscriber.
test("forgetOrigin works with no view built: state changes, one notify", () => {
  const origin = { stickerId: 1, packId: 2, position: 0, packTitle: "Pack" };
  editorController.origin = origin;
  const notifies = counter(editorController);
  editorController.forgetOrigin();
  expect(notifies()).toBe(1);
  expect(editorController.origin).toEqual({ ...origin, otherLibrary: true });
  expect(editorController.libraryGeneration).toBe(1);
  editorController.origin = null;
  editorController.libraryGeneration = 0;
});

// The dialogs port (SPM-47 review): the commands call it instead of a dynamic
// import of the view. A controller with no view registered must fail loudly by
// name — never skip the question, never call undefined — and registration is
// the plain write the other ports get.
test("dialogs throws by name until the view registers the port, then is that port", () => {
  const controller = new EditorController();
  expect(() => controller.dialogs).toThrow(
    "Editor dialogs port not registered — src/views/editor.ts must register it at module init",
  );
  const port = {
    confirmScaleToFit: async () => true,
    confirmDiscard: async () => false,
    confirmCloseOriginGone: async () => false,
    confirmWebp: async () => true,
    confirmGiveUp: async () => false,
    confirmModelDownload: async () => true,
  };
  const notifies = counter(controller);
  controller.attachDialogs(port);
  expect(notifies()).toBe(0); // registration only
  expect(controller.dialogs).toBe(port);
});

// The right panel's Emoji-leaf rule (S10): recomputed from the session's mode in
// the pre-notify step, guarded on a session.
test("the Emoji leaf rule hides the leaf in Thumbnail mode and sends the panel back to Layers", () => {
  const { controller } = started();
  controller.surfaceRightTab("actions");
  expect(controller.emojiLeafHidden).toBe(false); // the first notify with a session settles it
  expect(controller.rightTab).toBe("layers"); // null -> false counts as a change, as refresh() had it
  controller.surfaceRightTab("actions");
  expect(controller.rightTab).toBe("actions"); // no change of the set: the tab stays
  controller.constraints = THUMBNAIL;
  controller.surfaceRightTab("actions");
  expect(controller.emojiLeafHidden).toBe(true);
  expect(controller.rightTab).toBe("layers"); // the visible set changed: back to Layers
});

test("a click on the shown tab is one notify and changes nothing else", () => {
  const { controller } = started();
  controller.surfaceRightTab("actions");
  const notifies = counter(controller);
  controller.surfaceRightTab("actions");
  expect(notifies()).toBe(1);
  expect(controller.rightTab).toBe("actions");
});

test("closing a Thumbnail session never moves the right tab (the rule is guarded on a session)", () => {
  const { controller } = started();
  controller.constraints = THUMBNAIL;
  controller.surfaceRightTab("layers"); // settles the leaf as hidden
  controller.surfaceRightTab("actions");
  expect(controller.rightTab).toBe("actions");
  expect(controller.emojiLeafHidden).toBe(true);
  controller.endSession(); // constraints reset to STICKER inside the command
  expect(controller.session).toBeNull();
  expect(controller.emojiLeafHidden).toBe(true); // unchanged across the Close
  expect(controller.rightTab).toBe("actions");
});
