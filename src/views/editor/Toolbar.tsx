// The Editor's top row (S09, SPM-49): Undo, Redo | the sizing tools | the
// free-resize sentence | Guide, Crop to {size} | spacer | Save…, Close. A
// port of the el() build it replaces, line by line: every class, title
// (blocked-title reasons included) and disabled rule is today's. It renders
// from the controller's mutable snapshot and calls its commands; it holds no
// state of its own besides the free-resize field's typed text.
import { memo, useRef, useSyncExternalStore, useState } from "react";
import { IMPORT_MAX_SIDE } from "../../editor/api";
import { editorController as controller } from "../../editor/app/editor-controller";
import { fillToBox, fitToBox, scaleLongestSide, type ResizeSide } from "../../editor/model/document";
import { saveBlocker } from "../../editor/save";
import { sizeToolBlocker, type SizeTool } from "../../editor/view/geometry";
import { blockedTitle } from "./titles";

const subscribe = (listener: () => void): (() => void) => controller.subscribe(listener);
const snapshot = (): number => controller.version;

/**
 * The free-resize field's text, kept across a remount (the old view's input
 * kept its text across a tab switch). The input itself stays uncontrolled:
 * code never writes its value, so a half-typed number is never rewritten.
 */
let typedSide = "";

/** The free-resize field as a number; NaN when empty (so the shared rule rejects it). */
function enteredOf(text: string): number {
  return text.trim() === "" ? NaN : Number(text);
}

const saveStem = "Save… (Ctrl+S)";
const undoStem = "Undo (Ctrl+Z)";
const undoTitle = `${undoStem} — Step back: the selection's own steps first, then the document's changes`;
const redoStem = "Redo (Ctrl+Y)";
const redoTitle = `${redoStem} — Step forward again: the selection's own steps first, then the document's changes`;
// The select's Name stem (the §2 title contract): its aria-label and the
// tooltip's name come from this one string.
const sideKindStem = "Long side";

/** The Save button's idle title: what saving does in the session's mode. */
const saveTitle = (): string =>
  controller.constraints.mode === "thumbnail"
    ? `${saveStem} — Save the canvas as this pack's thumbnail`
    : `${saveStem} — Save the canvas as a sticker in a pack`;

const resizeTitle = (): string => {
  const sideWord = controller.freeSide === "longest" ? "long" : "short";
  return (
    `Resize — Scale everything on the canvas together so its ${sideWord} side is the entered size ` +
    `(1–${IMPORT_MAX_SIDE} px); the canvas size stays`
  );
};

const cropTitle = (size: string): string =>
  `Crop to ${size} — Discard everything outside the ${size} box; drag the image to choose what stays. The canvas size stays`;

/** A thin vertical rule between two of the top row's groups. */
const Rule = () => <span className="editor-sep" aria-hidden="true" />;

export const Toolbar = memo(function Toolbar() {
  useSyncExternalStore(subscribe, snapshot, snapshot);
  const [, setTyping] = useState(0);
  const sideInput = useRef<HTMLInputElement>(null);

  const session = controller.session;
  const busy = controller.busy;
  const constraints = controller.constraints;
  const freeSide = controller.freeSide;
  const doc = session?.doc ?? null;
  const entered = enteredOf(typedSide);
  /** The field's text at the click, read from the input itself. */
  const enteredNow = (): number => enteredOf(sideInput.current?.value ?? typedSide);

  // The toolbar's mode-dependent labels (SPEC §6): the sizing tools take
  // their side from the active constraint set, and Save's idle title says
  // what saving does in this mode.
  const side = constraints.side;
  const fitName = `Fit in ${side}`;
  const fillName = `Cover ${side}`;
  const longestName = `Long side ${side}`;
  const sideName = `${freeSide === "longest" ? "Long" : "Short"} side`;
  const fitTitle =
    `${fitName} — Scale everything on the canvas together, as one image, so its longest side is ${side} px; ` +
    `the canvas becomes ${side}×${side} with transparent padding`;
  const fillTitle =
    `${fillName} — Scale everything on the canvas together, as one image, so its shortest side is ${side} px; ` +
    `the canvas becomes ${side}×${side} and anything beyond it is kept (drag the image to choose what shows)`;
  const longestTitle =
    `${longestName} — Scale everything on the canvas together so its longest side is ${side} px; ` +
    "the canvas becomes the image (no padding)";

  // Each sizing tool is disabled when it would change nothing or, for Longest
  // side, when the set needs a square canvas (SPEC §6). The stage is read at
  // render: attachStage's notify re-renders once it exists.
  const content = controller.stage ? controller.stage.contentBounds() : null;
  const sizing = (tool: SizeTool, name: string, action: string): { disabled: boolean; title: string } => {
    const reason = doc ? sizeToolBlocker(tool, doc, content, entered, constraints, freeSide) : null;
    // A disabled control's blocker replaces the description, never the name (SPEC §2).
    return { disabled: busy || reason !== null, title: blockedTitle(name, reason, action) };
  };
  const fit = sizing("fit", fitName, fitTitle);
  const fill = sizing("fill", fillName, fillTitle);
  const longest = sizing("longest", longestName, longestTitle);
  const resize = sizing("free", "Resize", resizeTitle());

  // One cropState result drives the label and the blocker; cropToBox() reads the same function.
  const crop = doc ? controller.cropState(doc) : null;
  const cropName = crop ? `Crop to ${crop.box.width}×${crop.box.height}` : "Crop";
  const cropReason = crop ? crop.blocker : null;
  const cropBoxTitle = crop ? cropTitle(`${crop.box.width}×${crop.box.height}`) : "";

  const saveReason = doc ? saveBlocker(doc, constraints) : null;

  return (
    <div className="editor-toolbar" hidden={session === null}>
      <span className="editor-tool-group" role="group" aria-label="Session">
        <button
          className="secondary"
          disabled={busy || !(session?.canUndoAny ?? false)}
          title={blockedTitle(undoStem, session?.canUndoAny ? null : "Nothing to step back to yet", undoTitle)}
          onClick={() => {
            controller.clearNote();
            controller.session?.undoSelectionFirst();
          }}
        >
          Undo
        </button>
        <button
          className="secondary"
          disabled={busy || !(session?.canRedoAny ?? false)}
          title={blockedTitle(redoStem, session?.canRedoAny ? null : "Nothing to step forward to yet", redoTitle)}
          onClick={() => {
            controller.clearNote();
            controller.session?.redoSelectionFirst();
          }}
        >
          Redo
        </button>
      </span>
      <Rule />
      <span className="editor-tool-group" role="group" aria-label="Size">
        {/* The sizing handlers read controller.constraints at click time, as the old el() handlers did; deliberate, not a stale-render duplicate. */}
        <button
          className="secondary"
          disabled={fit.disabled}
          title={fit.title}
          onClick={() =>
            controller.resizeWholeImage(`Fit in ${controller.constraints.side}`, (d, c) => fitToBox(d, c, controller.constraints.side))
          }
        >
          {fitName}
        </button>
        {/* Sizing tool 4 (SPEC §6): Cover is to Fit what CSS cover is to contain. */}
        <button
          className="secondary"
          disabled={fill.disabled}
          title={fill.title}
          onClick={() =>
            controller.resizeWholeImage(`Cover ${controller.constraints.side}`, (d, c) => fillToBox(d, c, controller.constraints.side))
          }
        >
          {fillName}
        </button>
        <button
          className="secondary"
          disabled={longest.disabled}
          title={longest.title}
          onClick={() =>
            controller.resizeWholeImage(`Long side ${controller.constraints.side}`, (d, c) =>
              scaleLongestSide(d, c, controller.constraints.side),
            )
          }
        >
          {longestName}
        </button>
      </span>
      <Rule />
      <span className="editor-tool-group" role="group" aria-label="Free resize">
        {/* The free-resize side-kind choice (CMT-152): "[Long/Short] side [N] px Resize" (SPEC §6). */}
        <span className="editor-side">
          <select
            className="editor-side-kind"
            aria-label={sideKindStem}
            title={`${sideKindStem} — The entered size applies to the image's longest side (Short side: its shortest)`}
            disabled={busy}
            value={freeSide}
            onChange={(e) => controller.setFreeSide(e.currentTarget.value as ResizeSide)}
          >
            <option value="longest">Long</option>
            <option value="shortest">Short</option>
          </select>
          {" side"}
          <input
            ref={sideInput}
            className="editor-side-input"
            type="number"
            min="1"
            max={String(IMPORT_MAX_SIDE)}
            step="1"
            placeholder="px"
            aria-label={sideName}
            title={`${sideName} — The entered size in pixels (1–${IMPORT_MAX_SIDE})`}
            disabled={busy}
            defaultValue={typedSide}
            onKeyDown={(e) => {
              if (e.key === "Enter") controller.freeResize(enteredNow());
            }}
            onInput={(e) => {
              // Re-render so the Resize blocker follows the typed value.
              typedSide = e.currentTarget.value;
              setTyping((n) => n + 1);
            }}
          />
          {" px"}
        </span>
        <button className="secondary" disabled={resize.disabled} title={resize.title} onClick={() => controller.freeResize(enteredNow())}>
          Resize
        </button>
      </span>
      <Rule />
      <span className="editor-tool-group" role="group" aria-label="Crop">
        <button
          className="secondary"
          aria-pressed={controller.showBox}
          title="Guide — Show or hide the crop guide"
          onClick={() => controller.toggleBox()}
        >
          Guide
        </button>
        {/* Labelled with the actual box size: it is capped at the canvas. */}
        <button
          className="secondary"
          disabled={busy || cropReason !== null}
          title={blockedTitle(cropName, cropReason, cropBoxTitle)}
          onClick={() => void controller.run(() => controller.cropToBox())}
        >
          {cropName}
        </button>
      </span>
      <span className="editor-spacer" />
      <Rule />
      <span className="editor-session-actions" role="group" aria-label="Session actions">
        <button
          className="primary"
          disabled={busy || saveReason !== null}
          // While the model downloads (the one long busy wait), the disabled Save says the
          // download's progress instead of its idle title (SPEC §2); the note comes first.
          title={blockedTitle(saveStem, controller.downloadNote ?? saveReason, saveTitle())}
          onClick={() => void controller.run(() => controller.saveSession())}
        >
          Save…
        </button>
        {/* Close ends the session, so it carries the app's danger treatment (SPEC §6). */}
        <button
          className="danger"
          disabled={busy}
          title="Close — End the editing session; asks first while there are unsaved changes"
          onClick={() => void controller.run(async () => void (await controller.closeSession()))}
        >
          Close
        </button>
      </span>
    </div>
  );
});
