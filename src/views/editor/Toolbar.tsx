// The Editor's top row (S09, SPM-49): Undo, Redo | the sizing tools | the
// free-resize sentence | Guide, Crop to {size} | spacer | Save…, Close. A
// port of the el() build it replaces, line by line: every title
// (blocked-title reasons included) and disabled rule is today's. It renders
// from the controller's mutable snapshot and calls its commands; it holds no
// state of its own besides the free-resize field's typed text. SPM-56 put its
// controls on shadcn components in the T1 style (SPEC §2): the buttons carry
// the outline/primary/destructive variants in the row's `compact` size, and the
// row's own layout — the groups, the 8px rules and the flexible spacer — stays
// in editor.css.
import { memo, useRef, useState } from "react";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { NativeSelect } from "../../components/ui/native-select";
import { IMPORT_MAX_SIDE } from "../../editor/api";
import { editorController as controller } from "../../editor/app/editor-controller";
import { Tip } from "../../components/Tip";
import { fillToBox, fitToBox, scaleLongestSide, type ResizeSide } from "../../editor/model/document";
import { saveBlocker } from "../../editor/save";
import { primaryShortcutLabel } from "../../platform";
import { sizeToolBlocker, type SizeTool } from "../../editor/view/geometry";
import { enteredOf, useControllerVersion } from "./store";
import { blockedTitle } from "./titles";

/**
 * The free-resize field's text, kept across a remount (the old view's input
 * kept its text across a tab switch). The input itself stays uncontrolled:
 * code never writes its value, so a half-typed number is never rewritten.
 */
let typedSide = "";

const saveStem = `Save… (${primaryShortcutLabel("save")})`;
const undoStem = `Undo (${primaryShortcutLabel("undo")})`;
const undoTitle = `${undoStem} — Step back: the selection's own steps first, then the document's changes`;
const redoStem = `Redo (${primaryShortcutLabel("redo")})`;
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
  useControllerVersion();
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
        <Tip text={blockedTitle(undoStem, session?.canUndoAny ? null : "Nothing to step back to yet", undoTitle)}>
          <Button
            variant="outline"
            size="compact"
            disabled={busy || !(session?.canUndoAny ?? false)}
            onClick={() => {
              controller.clearNote();
              controller.session?.undoSelectionFirst();
            }}
          >
            Undo
          </Button>
        </Tip>
        <Tip text={blockedTitle(redoStem, session?.canRedoAny ? null : "Nothing to step forward to yet", redoTitle)}>
          <Button
            variant="outline"
            size="compact"
            disabled={busy || !(session?.canRedoAny ?? false)}
            onClick={() => {
              controller.clearNote();
              controller.session?.redoSelectionFirst();
            }}
          >
            Redo
          </Button>
        </Tip>
      </span>
      <Rule />
      <span className="editor-tool-group" role="group" aria-label="Size">
        {/* The sizing handlers read controller.constraints at click time, as the old el() handlers did; deliberate, not a stale-render duplicate. */}
        <Tip text={fit.title}>
          <Button
            variant="outline"
            size="compact"
            disabled={fit.disabled}
            onClick={() =>
              controller.resizeWholeImage(`Fit in ${controller.constraints.side}`, (d, c) => fitToBox(d, c, controller.constraints.side))
            }
          >
            {fitName}
          </Button>
        </Tip>
        {/* Sizing tool 4 (SPEC §6): Cover is to Fit what CSS cover is to contain. */}
        <Tip text={fill.title}>
          <Button
            variant="outline"
            size="compact"
            disabled={fill.disabled}
            onClick={() =>
              controller.resizeWholeImage(`Cover ${controller.constraints.side}`, (d, c) => fillToBox(d, c, controller.constraints.side))
            }
          >
            {fillName}
          </Button>
        </Tip>
        <Tip text={longest.title}>
          <Button
            variant="outline"
            size="compact"
            disabled={longest.disabled}
            onClick={() =>
              controller.resizeWholeImage(`Long side ${controller.constraints.side}`, (d, c) =>
                scaleLongestSide(d, c, controller.constraints.side),
              )
            }
          >
            {longestName}
          </Button>
        </Tip>
      </span>
      <Rule />
      <span className="editor-tool-group" role="group" aria-label="Free resize">
        {/* The free-resize side-kind choice (CMT-152): "[Long/Short] side [N] px Resize" (SPEC §6). */}
        <span className="editor-side">
          <Tip text={`${sideKindStem} — The entered size applies to the image's longest side (Short side: its shortest)`}>
            <NativeSelect
              aria-label={sideKindStem}
              disabled={busy}
              value={freeSide}
              onChange={(e) => controller.setFreeSide(e.currentTarget.value as ResizeSide)}
            >
              <option value="longest">Long</option>
              <option value="shortest">Short</option>
            </NativeSelect>
          </Tip>
          {" side"}
          <Tip text={`${sideName} — The entered size in pixels (1–${IMPORT_MAX_SIDE})`}>
            <Input
              ref={sideInput}
              className="editor-side-input"
              type="number"
              min="1"
              max={String(IMPORT_MAX_SIDE)}
              step="1"
              placeholder="px"
              aria-label={sideName}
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
          </Tip>
          {" px"}
        </span>
        <Tip text={resize.title}>
          <Button
            variant="outline"
            size="compact"
            disabled={resize.disabled}
            onClick={() => controller.freeResize(enteredNow())}
          >
            Resize
          </Button>
        </Tip>
      </span>
      <Rule />
      <span className="editor-tool-group" role="group" aria-label="Crop">
        <Tip text="Guide — Show or hide the crop guide">
          <Button variant="outline" size="compact" aria-pressed={controller.showBox} onClick={() => controller.toggleBox()}>
            Guide
          </Button>
        </Tip>
        {/* Labelled with the actual box size: it is capped at the canvas. */}
        <Tip text={blockedTitle(cropName, cropReason, cropBoxTitle)}>
          <Button
            variant="outline"
            size="compact"
            disabled={busy || cropReason !== null}
            onClick={() => void controller.run(() => controller.cropToBox())}
          >
            {cropName}
          </Button>
        </Tip>
      </span>
      <span className="editor-spacer" />
      <Rule />
      <span className="editor-session-actions" role="group" aria-label="Session actions">
        {/* While the model downloads (the one long busy wait), the disabled Save says the
            download's progress instead of its idle title (SPEC §2); the note comes first. */}
        <Tip text={blockedTitle(saveStem, controller.downloadNote ?? saveReason, saveTitle())}>
          <Button
            variant="default"
            size="compact"
            disabled={busy || saveReason !== null}
            onClick={() => void controller.run(() => controller.saveSession())}
          >
            Save…
          </Button>
        </Tip>
        {/* Close ends the session, so it carries the app's danger treatment (SPEC §6). */}
        <Tip text="Close — End the editing session; asks first while there are unsaved changes">
          <Button
            variant="destructive"
            size="compact"
            disabled={busy}
            onClick={() => void controller.run(async () => void (await controller.closeSession()))}
          >
            Close
          </Button>
        </Tip>
      </span>
    </div>
  );
});
