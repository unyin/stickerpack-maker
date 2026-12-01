// The Editor's canvas half (S08): the one host element the Konva stage and the
// typing overlay live in. Konva stays a vanilla imperative leaf behind a ref
// (no react-konva): the stage is built in an effect keyed on session identity
// alone, and everything else it needs is read from the controller at build
// time. The effects here only build and tear down VIEW objects; they never
// cancel a command (an editAsync, a wand fill, a run() all outlive a remount).
import { useEffect, useLayoutEffect, useRef } from "react";
import { editorController as controller } from "../../editor/app/editor-controller";
import type { EditorSession } from "../../editor/model/session";
import { EditorStage } from "../../editor/view/stage";
import { TextEditOverlay } from "../../editor/view/text-edit";
import { editText, placeTextOverlay } from "./text-overlay";

export function CanvasPanel({
  session,
  version,
  dropTarget,
}: {
  session: EditorSession | null;
  /** The controller's version this render saw: keys the stage setters below. */
  version: number;
  dropTarget: boolean;
}) {
  const host = useRef<HTMLDivElement>(null);

  // The typing overlay, created per mount and registered on the controller for
  // editText/placeTextOverlay (a silent registration). Text-edit.ts is untouched.
  useLayoutEffect(() => {
    const canvasHost = host.current!;
    const overlay = new TextEditOverlay(canvasHost, (e) => controller.stage?.zoomAtClient(e.clientX, e.clientY, e.deltaY));
    controller.attachTextOverlay(overlay);
    // A session ending closes the overlay WITHOUT a commit, as today: this
    // runs synchronously inside endSession, before its notify renders.
    const unsubscribeEnd = controller.subscribeSessionEnd(() => overlay.close());
    return () => {
      unsubscribeEnd();
      // Unmount keeps today's commit-on-blur: the click that left the Editor
      // already blurred a typing overlay (its blur handler committed). Only a
      // leftover focused overlay is blurred here so its own handler commits.
      // Never close(): that settles the overlay first and would eat the text.
      const active = document.activeElement;
      if (overlay.isOpen && active instanceof HTMLTextAreaElement && canvasHost.contains(active)) active.blur();
      controller.detachTextOverlay(overlay);
    };
  }, []);

  // The stage: built when a session is there, rebuilt on a remount, keyed on
  // session identity ALONE. It re-asserts everything startSession used to set
  // on a fresh stage, plus what a remount mid-session needs. Callbacks reach
  // the stage through `controller.stage`, never through this instance.
  useEffect(() => {
    if (!session) return;
    const stage = new EditorStage(host.current!, session);
    stage.setCropGuidesVisible(controller.showBox);
    stage.setTool(controller.tool);
    stage.onEditText((id) => editText(id));
    stage.onBrush({
      press: (at, shift) => controller.beginWarp(at, shift),
      move: (at, shift) => controller.continueWarp(at, shift),
      release: () => controller.endWarp(),
    });
    stage.onWand({
      press: (at, mods) => controller.beginWand(at, mods),
      move: (at) => controller.continueWand(at),
      release: () => controller.endWand(),
    });
    stage.onCompose({ compose: (op, points) => controller.composeShape(op, points) });
    stage.setBrushSize(controller.brushSize);
    stage.onBrushBlocked((reason) => controller.say(reason));
    stage.onPickBlocked((reason) => controller.say(reason));
    stage.setInteractive(!controller.busy); // a remount mid-run keeps the stage frozen
    // Registers the stage and the session forwarder AFTER the stage's own
    // session listener, so on every change the canvas redraws first. The
    // notify re-runs the version-keyed effect below with the stage present
    // (the crop box, the size blockers) before the browser paints.
    controller.attachStage(stage);
    if (controller.viewTransform) stage.restoreView(controller.viewTransform); // pan/zoom survives a remount
    stage.onViewChange((v) => {
      controller.setZoom(v.scale); // the zoom label's own channel: never bumps the version
      placeTextOverlay(v); // typing overlay follows pan and zoom
    });
    stage.setBrushRadius(controller.warpRadius);
    // An in-flight Outline/Glow preview shows again on the new stage: asking
    // for none, then for what is wanted, makes the preview re-show its last
    // finished render (or wait for the running one) through `controller.stage`.
    controller.preview.request(null);
    controller.preview.request(controller.previewRequest());
    return () => {
      // Only a pure unmount saves the view: on a session change the command's
      // reset already ran and its null wins, so the new session fits. A stage
      // that never fitted (0×0 host) has no view worth restoring.
      if (controller.session === session && stage.viewSettled) controller.saveViewTransform(stage.view());
      // endSession already detached it; a later stage is not this one to detach.
      if (controller.stage === stage) controller.detachStage();
      stage.destroy();
    };
  }, [session]);

  // The two stage setters that left the old refresh(): run on every notify,
  // child-first before EditorApp's driver measures, and again after
  // attachStage's own notify (the stage is null in the commit that built it).
  useLayoutEffect(() => {
    const current = controller.session;
    const stage = controller.stage;
    if (!current || !stage) return;
    stage.setCropBox(controller.cropState(current.doc).box);
    stage.setBrushRadius(controller.warpRadius);
  }, [version]);

  return <div ref={host} className={dropTarget ? "editor-canvas drop-target" : "editor-canvas"} />;
}
