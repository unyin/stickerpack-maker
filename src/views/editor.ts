// The Editor (SPEC §6, SPM-5 foundation): one session at a time. With no
// session, "Open image" starts one; while open, "Add image as layer" and
// pasting (Ctrl+V) bring in other images; "Close" ends it (warning on unsaved
// changes). The session survives switching tabs: the view is built once.
// SPM-9 adds the text tool, the cut selection tools and paste; SPM-8 the
// effect tools (outline, fuzzy glow, warp/bulge); SPM-7 the background
// removal and its Erase/Restore refine brushes; SPM-10 the save pipeline
// (Save…, Ctrl+S); SPM-12 the Thumbnail mode sessions the Pack Manager's
// thumbnail slot opens; SPM-22 the magic-wand selection; SPM-23 the selection
// composing across the three selection tools.
//
// SPM-47 splits this view in two: every piece of state and every command now
// lives in the EditorController singleton (src/editor/app/), and this file
// keeps the el() DOM build, the one render pass (refresh()) that reads the
// controller, and the handlers that own DOM (the text overlay, the drop
// target, the tab sets). The view subscribes refresh() to the controller; a
// command's single notify renders, so no command writes view DOM.
import "../editor/editor.css";
import { cancelBackgroundDownload, IMPORT_MAX_SIDE, type ImageInfo } from "../editor/api";
import { editorController, type EditorNav, type ToolsPanelTab } from "../editor/app/editor-controller";
import { backgroundTarget } from "../editor/model/background";
import { BRUSH_SIZE, brushSizeProblem } from "../editor/model/brush";
import { readoutStatus, TEXT_FONT_SIZE, TEXT_OUTLINE_WIDTH } from "../editor/model/constraints";
import {
  fillToBox,
  fitToBox,
  layerIndex,
  scaleLongestSide,
  textStyleOf,
  type Doc,
  type ResizeSide,
} from "../editor/model/document";
import { dropPlan } from "../editor/model/drop";
import { effectTarget, escDiscardsEffect, warpTarget } from "../editor/model/effects";
import type { EditorSession } from "../editor/model/session";
import { shortcutLabel, shortcutOf, type ShortcutAction } from "../editor/model/shortcuts";
import { isHexColor, fontSizeProblem, outlineWidthProblem, DEFAULT_OUTLINE_COLOR, type NextStyle } from "../editor/model/text";
import { TOLERANCE, toleranceProblem } from "../editor/model/wand";
import { EXHAUSTED_TITLE, saveBlocker, saveRefusal } from "../editor/save";
import { megabytes } from "../editor/view/download-text";
import { actionList, renderActionList, revealCurrentAction } from "../editor/view/actions-list";
import { EffectControls } from "../editor/view/effect-controls";
import { EYEDROPPER_STEM, EYEDROPPER_TITLE, eyedropperButton } from "../editor/view/eyedropper";
import { FontPicker } from "../editor/view/font-picker";
import {
  cutBlocker,
  editTextBlocker,
  escapeTarget,
  fontChoices,
  isCutShortcut,
  layerHint as layerHintText,
  mergeBlocker,
  selectedLayerSize,
  selectModeFor,
  sizeToolBlocker,
  textBlocker,
  textOverlayPlacement,
  type SizeTool,
  type ViewTransform,
} from "../editor/view/geometry";
import { revealRow } from "../editor/view/reveal";
import { EditorStage } from "../editor/view/stage";
import { TextEditOverlay } from "../editor/view/text-edit";
import { confirmChoice, dialogOpen } from "../dialog";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { el } from "../ui";
import type { StickerOrigin } from "../shared/sticker-origin";
import type { ThumbnailOrigin } from "../shared/thumbnail-origin";

let root: HTMLElement | null = null;

// The commands reach this module's dialogs through the controller's dialogs
// port, registered here at module init: a static import in the app layer
// would close views/editor.ts -> editor-controller.ts -> commands.ts ->
// views/editor.ts, and this module is statically imported by src/shell.tsx,
// so the port is in place at app boot. Both entry points into the Editor
// (openFileInEditor, openThumbnailFileInEditor) live below in this same
// module, so registration always precedes a command that asks a question.
editorController.attachDialogs({
  confirmScaleToFit,
  confirmDiscard,
  confirmCloseOriginGone,
  confirmWebp,
  confirmGiveUp,
  confirmModelDownload,
});

/**
 * The Editor view; built once and reused so the session survives tab
 * switches. A lazy builder with no mount side effect: the hook layer below
 * works before it ever runs.
 */
export function renderEditor(): HTMLElement {
  root ??= buildEditor();
  return root;
}

function buildEditor(): HTMLElement {
  // The Editor's one state bridge (SPM-47): every field and command below
  // lives there, so the view only renders what it says and calls its methods.
  const controller = editorController;

  const message = el("p", { class: "message editor-message", role: "alert" });
  const canvasHost = el("div", { class: "editor-canvas" }) as HTMLDivElement;
  const layersList = el("ol", { class: "editor-layers-list" });
  const zoomLabel = el("span", { class: "editor-zoom muted" });
  const dirtyLabel = el("span", { class: "editor-dirty" }, "● Unsaved changes");
  const layerHint = el("p", { class: "editor-hint muted" });
  // Live readout of the canvas against the constraint set (SPEC §6).
  const readout = el("span", { class: "editor-readout", "aria-live": "polite" });

  const openButton = button("Open image", () => controller.run(async () => { await controller.openImage(); }), "primary");
  // The ellipsis marks the image picker dialog it opens (SPEC §6 Layout, D3).
  const addButton = button("Add image as layer…", () => controller.run(async () => { await controller.addImageAsLayer(); }), "primary");
  addButton.title = "Add image as layer… — Pick an image and place it on top of the canvas at its native pixel size";
  const undoButton = button("Undo", () => {
    controller.clearNote();
    controller.session?.undoSelectionFirst();
  });
  const redoButton = button("Redo", () => {
    controller.clearNote();
    controller.session?.redoSelectionFirst();
  });
  // Sizing tools (SPEC §6), all on the whole image as one group. Their labels
  // and titles come from the active constraint set and are (re)set in
  // refresh(), which every session start runs.
  const fitButton = button("Fit", () =>
    controller.resizeWholeImage(`Fit in ${controller.constraints.side}`, (doc, c) => fitToBox(doc, c, controller.constraints.side)),
  );
  // Sizing tool 4 (SPEC §6): Cover is to Fit what CSS cover is to contain.
  const fillButton = button("Cover", () =>
    controller.resizeWholeImage(`Cover ${controller.constraints.side}`, (doc, c) => fillToBox(doc, c, controller.constraints.side)),
  );
  const longestButton = button("Long side", () =>
    controller.resizeWholeImage(`Long side ${controller.constraints.side}`, (doc, c) => scaleLongestSide(doc, c, controller.constraints.side)),
  );
  // The free-resize side-kind choice (CMT-152). It reads as one sentence with
  // the static "side"/"px" text and the field (SPEC §6, owner 2026-11-25):
  // "[Long/Short] side [N] px Resize".
  // The select's Name stem (the §2 title contract): its aria-label and the
  // tooltip's name come from this one string.
  const sideKindStem = "Long side";
  const sideKind = el("select", { class: "editor-side-kind", "aria-label": sideKindStem }) as HTMLSelectElement;
  sideKind.append(
    el("option", { value: "longest" }, "Long"),
    el("option", { value: "shortest" }, "Short"),
  );
  sideKind.addEventListener("change", () => {
    controller.setFreeSide(sideKind.value as ResizeSide);
  });
  const sideInput = el("input", {
    class: "editor-side-input",
    type: "number",
    min: "1",
    max: String(IMPORT_MAX_SIDE),
    step: "1",
    placeholder: "px",
    // The label is set in refresh(), from the side-kind choice.
  }) as HTMLInputElement;
  const resizeButton = button("Resize", () => controller.freeResize(enteredSide()));
  const boxButton = button("Guide", () => controller.toggleBox());
  // Labelled with the actual box size in refresh(): it is capped at the canvas.
  const cropButton = button("Crop", () => controller.run(() => controller.cropToBox()));
  const resetViewButton = button("Reset view", () => controller.stage?.fit());
  // Close ends the session, so it carries the app's danger treatment (SPEC §6).
  const closeButton = button("Close", () => controller.run(async () => void (await controller.closeSession())), "danger");
  const saveButton = button("Save…", () => controller.run(() => controller.saveSession()), "primary");
  const saveStem = "Save… (Ctrl+S)";
  /**
   * A control's title under the §2 contract: the name stem always stays and a
   * blocker reason replaces the description; `idle` (the enabled title) shows
   * when there is none.
   */
  const blockedTitle = (name: string, reason: string | null, idle: string): string =>
    reason !== null ? `${name} — ${reason}` : idle;
  /** The Save button's idle title: what saving does in the session's mode. */
  const saveTitle = () =>
    controller.constraints.mode === "thumbnail"
      ? `${saveStem} — Save the canvas as this pack's thumbnail`
      : `${saveStem} — Save the canvas as a sticker in a pack`;
  const upButton = button("Move up", () => controller.moveSelected(+1));
  const downButton = button("Move down", () => controller.moveSelected(-1));
  const mergeButton = button("Merge selected", () => controller.run(() => controller.mergeSelected()));
  const mergeStem = "Merge selected";
  const mergeTitle = `${mergeStem} — Merge the selected layers into one`;
  const deleteButton = button("Delete", () => controller.deletePressed());
  // Delete names its shortcut: with a selection drawn it erases pixels, with
  // none it deletes the selected layers (owner decision 2026-11-24).
  const deleteStem = "Delete (Delete key)";
  // Cut selection tools and paste (SPM-9).
  const moveToolButton = button("Move", () => controller.setTool("move"));
  const rectToolButton = button("Rectangle", () => controller.setTool("rect"));
  const lassoToolButton = button("Lasso", () => controller.setTool("lasso"));
  const wandToolButton = button("Wand", () => controller.setTool("wand"));
  const cutButton = button("Cut", () => controller.run(() => controller.cutSelection()));
  const pasteButton = button("Paste", () => controller.run(() => controller.pasteFromButton()));
  // Tooltips follow the §2 contract: Name (Shortcut) — one-line description
  // (SPEC §6 Layout). The single-key tool shortcuts are the table's own.
  const toolTitle = (name: string, action: ShortcutAction, description: string): string => {
    const key = shortcutLabel(action);
    return key ? `${name} (${key}) — ${description}` : `${name} — ${description}`;
  };
  moveToolButton.title = toolTitle("Move", "move", "Drag layers to move them, or empty space to pan");
  rectToolButton.title = toolTitle("Rectangle", "rect", "Drag on the canvas to select a rectangle to cut");
  lassoToolButton.title = toolTitle(
    "Lasso",
    "lasso",
    "Click to place points, drag to draw freehand; click the start point, double-click or press Enter to close (Backspace removes the last point or stroke, Esc cancels)",
  );
  wandToolButton.title = toolTitle(
    "Wand",
    "wand",
    "Click to select the colour-similar pixels of the selected image layer (or the base image); drag to set the tolerance; Shift adds a region, Alt removes one",
  );
  const cutStem = "Cut (Ctrl+X)";
  const cutTitle = `${cutStem} — Move the selected pixels into a new floating layer at the same spot`;
  // Effect tools (SPM-8): each targets the selected layer, else the base image.
  const outlineToolButton = button("Outline", () => controller.setTool("outline"));
  const glowToolButton = button("Glow", () => controller.setTool("glow"));
  const warpToolButton = button("Warp", () => controller.setTool("warp"));
  outlineToolButton.title = toolTitle("Outline", "outline", "Outline the selected layer (or the base image): preview, then Apply");
  glowToolButton.title = toolTitle("Glow", "glow", "Give the selected layer (or the base image) a fuzzy glow: preview, then Apply");
  warpToolButton.title = toolTitle("Warp", "warp", "Enlarge parts of the selected layer (or the base image) with a bulge brush");

  const effectControls = new EffectControls({
    change: () => controller.effectSettingsChanged(),
    pick: (apply) => controller.stage?.beginColorPick(apply),
    apply: () => void controller.run(() => controller.applyEffectTool()),
    cancel: () => controller.setTool("move"),
  });
  // The island stays the view's; the commands reach it through the port
  // (SPM-47 step 6), so the settings live in one place and no closure holds
  // the DOM. The live outline/glow preview itself belongs to the controller.
  controller.attachEffectControls({
    effect: (kind) => effectControls.effect(kind),
    warp: () => effectControls.warp,
    setWarp: (settings) => effectControls.setWarp(settings),
  });
  const pasteTitle = "Paste (Ctrl+V) — Paste an image from the clipboard as a new layer";
  // Text tool (SPM-9): the controls style the selected text layers, or the next new text.
  const textButton = button("Add text", () => editText(null));
  const editTextButton = button("Edit text", () => {
    const id = controller.session?.selection[0];
    if (id) editText(id);
  });
  // The text controls' Name stems (the §2 title contract): each control's
  // aria-label and its tooltip's name come from one string, so neither can
  // desync from the other. The unit context lives in the description.
  const fontStem = "Font";
  const fontSizeStem = "Font size";
  const textColourStem = "Text colour";
  const textOutlineColourStem = "Text outline colour";
  const textOutlineWidthStem = "Text outline width";
  // Font names shown in their own typeface, with type-to-search (owner, 2026-11-22).
  const fontPicker = new FontPicker(fontStem);
  const fontSizeInput = el("input", {
    class: "editor-side-input",
    type: "number",
    min: String(TEXT_FONT_SIZE.min),
    max: String(TEXT_FONT_SIZE.max),
    step: "1",
    "aria-label": fontSizeStem,
  }) as HTMLInputElement;
  const colorInput = el("input", { class: "editor-color-input", type: "color", "aria-label": textColourStem }) as HTMLInputElement;
  // The outline controls (SPM-18): a colour picker with its eyedropper and
  // a width field like the font size's. Width 0 means no outline — the
  // style's outline is null then, so 0 is also how an outline is removed.
  // The labels say "text outline" because the effect bar's own Outline
  // colour picker shares the page (hidden while the tool is off).
  const outlineColorInput = el("input", { class: "editor-color-input", type: "color", "aria-label": textOutlineColourStem }) as HTMLInputElement;
  const outlineWidthInput = el("input", {
    class: "editor-side-input",
    type: "number",
    min: String(TEXT_OUTLINE_WIDTH.min),
    max: String(TEXT_OUTLINE_WIDTH.max),
    step: "1",
    "aria-label": textOutlineWidthStem,
  }) as HTMLInputElement;
  // The text controls' busy/text-reason disable loop; the eyedroppers beside
  // the colour pickers enroll themselves (owner decision 2026-11-23) and
  // start canvas picks whose samples follow the pickers' own paths.
  const textControls: { disabled: boolean }[] = [fontPicker, fontSizeInput, colorInput, outlineColorInput, outlineWidthInput];
  const textEyedropper = eyedropperButton(
    () =>
      controller.stage?.beginColorPick((hex) => {
        colorInput.value = hex;
        controller.restyle({ color: hex });
        afterStyleChange(textEyedropper);
      }),
    textControls,
  );
  const outlineEyedropper = eyedropperButton(
    () =>
      controller.stage?.beginColorPick((hex) => {
        outlineColorInput.value = hex;
        const width = shownOutline()?.width ?? 0;
        if (width > 0) controller.restyle({ outline: { color: hex, width } });
        afterStyleChange(outlineEyedropper);
      }),
    textControls,
  );
  // The five style controls and the two eyedroppers: using one while a text
  // edit is open keeps that edit open (SPM-87, owner decision 2026-11-30).
  // A blur inside this cluster parks the edit; anything else still commits.
  const styleCluster: readonly HTMLElement[] = [
    fontPicker.element,
    fontSizeInput,
    colorInput,
    outlineColorInput,
    outlineWidthInput,
    textEyedropper,
    outlineEyedropper,
  ];
  /** True when `target` belongs to the style cluster: a blur there parks the open edit instead of committing it. */
  const withinStyleCluster = (target: EventTarget | null): boolean =>
    target instanceof Node && styleCluster.some((control) => control.contains(target));
  /**
   * True when `target` sits in the label row that owns one of the five
   * controls (the Size and Outline rows): the label's own default behaviour
   * focuses its input, which is the cluster's park path, so those presses stay
   * with the blur/park machinery instead of being swallowed as blank space
   * (SPM-87, owner decision 2026-11-30).
   */
  const withinLabelOfStyleControl = (target: EventTarget | null): boolean =>
    target instanceof Node && styleCluster.some((control) => control.closest("label")?.contains(target) ?? false);
  /**
   * The control's focus after a committed style change: back to the open text
   * overlay, so typing continues (SPM-87); with no edit open the control gives
   * up focus, so the editor's shortcuts (Ctrl+Z, Delete, Esc, Ctrl+V) work at
   * once. Typing in the size input is not hijacked: it commits only on Enter
   * or when focus leaves.
   */
  function afterStyleChange(control: HTMLElement): void {
    if (textOverlay.isOpen) textOverlay.refocus();
    else control.blur();
  }
  fontPicker.onChange((fontFamily) => {
    controller.restyle({ fontFamily });
    afterStyleChange(fontPicker.element); // the picker gives up focus itself
  });
  fontSizeInput.addEventListener("change", () => {
    const size = Number(fontSizeInput.value);
    const problem = fontSizeProblem(size);
    if (problem) {
      controller.say(problem); // the say() command's own render pass shows the current size again
      return;
    }
    controller.restyle({ fontSize: size });
    afterStyleChange(fontSizeInput);
  });
  colorInput.addEventListener("change", () => {
    if (isHexColor(colorInput.value)) controller.restyle({ color: colorInput.value.toLowerCase() });
    afterStyleChange(colorInput);
  });
  /**
   * The style the text controls show and act on: the open edit's PENDING
   * style (SPM-87 — mid-edit changes live there, never in the document, so
   * the controls must not snap back to the committed layer), else the first
   * selected text layer's, else the next new text's.
   */
  function shownTextStyle(): NextStyle {
    const edit = controller.editStyle;
    if (edit) return edit;
    const texts = controller.session?.selectedTexts ?? [];
    return texts.length > 0 ? textStyleOf(texts[0]) : controller.nextStyle;
  }
  /** The outline the controls act on, from the same shown style (the open edit's pending one included). */
  function shownOutline() {
    return shownTextStyle().outline;
  }
  // An outline colour change commits only when an outline exists (a width
  // above 0): with none it commits nothing and the picker KEEPS the choice
  // — the next width commit takes it along, so colour first, width second
  // works too.
  outlineColorInput.addEventListener("change", () => {
    if (isHexColor(outlineColorInput.value)) {
      const width = shownOutline()?.width ?? 0;
      if (width > 0) controller.restyle({ outline: { color: outlineColorInput.value.toLowerCase(), width } });
    }
    afterStyleChange(outlineColorInput);
  });
  outlineWidthInput.addEventListener("change", () => {
    // Empty reverts like every slider field's rule (SPEC §6, owner decision
    // 2026-11-23): it never means 0, which would silently remove the outline.
    const raw = outlineWidthInput.value.trim();
    const width = raw === "" ? NaN : Number(raw);
    const problem = outlineWidthProblem(width);
    if (problem) {
      controller.say(problem); // the say() command's own render pass shows the current width again
      return;
    }
    // The colour the picker shows rides along, so width first, colour
    // second is the natural order; 0 removes the outline (the null style).
    const color = outlineColorInput.value.toLowerCase();
    controller.restyle({ outline: width === 0 ? null : { color, width } });
    afterStyleChange(outlineWidthInput);
  });
  // Background removal and the refine brush (SPM-7): on the selected image layer, or the base image.
  const removeBackgroundButton = button("Remove background", () => controller.run(() => controller.removeBackground()));
  const removeBackgroundStem = "Remove background";
  const removeBackgroundTitle =
    `${removeBackgroundStem} — Make the background of the selected image layer (or the base image) transparent; works offline after a one-time model download`;
  const eraseToolButton = button("Erase", () => controller.setTool("erase"));
  const restoreToolButton = button("Restore", () => controller.setTool("restore"));
  eraseToolButton.title = toolTitle("Erase", "erase", "Paint on the selected image layer (or the base image) to make it transparent");
  restoreToolButton.title = toolTitle(
    "Restore",
    "restore",
    "Paint on the selected image layer (or the base image) to bring back what was removed or erased",
  );
  // The brush size's Name stem, shared by its aria-label and its tooltip.
  const brushStem = "Brush";
  const brushSizeInput = el("input", {
    class: "editor-side-input",
    type: "number",
    min: String(BRUSH_SIZE.min),
    max: String(BRUSH_SIZE.max),
    step: "1",
    value: String(BRUSH_SIZE.initial),
    "aria-label": brushStem,
  }) as HTMLInputElement;
  brushSizeInput.title = `${brushStem} — The brush size in canvas px (${BRUSH_SIZE.min}–${BRUSH_SIZE.max})`;
  brushSizeInput.addEventListener("change", () => {
    const size = Number(brushSizeInput.value);
    const problem = brushSizeProblem(size);
    if (problem) {
      controller.say(problem);
      brushSizeInput.value = String(controller.brushSize);
      return;
    }
    controller.setBrushSize(size); // a valid size replaces an earlier complaint, as any command does
    brushSizeInput.blur();
  });
  // The tolerance's Name stem, shared by its aria-label and its tooltip.
  const toleranceStem = "Tolerance";
  const toleranceInput = el("input", {
    class: "editor-side-input",
    type: "number",
    min: String(TOLERANCE.min),
    max: String(TOLERANCE.max),
    step: "1",
    value: String(TOLERANCE.initial),
    "aria-label": toleranceStem,
  }) as HTMLInputElement;
  toleranceInput.title = `${toleranceStem} — How far each colour channel may drift from the clicked sample, in percent (${TOLERANCE.min}–${TOLERANCE.max})`;
  toleranceInput.addEventListener("change", () => {
    const value = Number(toleranceInput.value);
    const problem = toleranceProblem(value);
    if (problem) {
      controller.say(problem);
      toleranceInput.value = String(controller.tolerance);
      return;
    }
    controller.setTolerance(value); // a valid tolerance replaces an earlier complaint, as any command does
    toleranceInput.blur();
  });
  // The feather's Name stem, shared by its aria-label and its tooltip.
  const featherStem = "Feather";
  const featherInput = el("input", { type: "checkbox", "aria-label": featherStem }) as HTMLInputElement;
  featherInput.checked = true;
  featherInput.title = `${featherStem} — Soften the selection's edge by half a pixel; uncheck it for hard edges`;
  featherInput.addEventListener("change", () => {
    controller.setFeathered(featherInput.checked);
    featherInput.blur();
  });
  // Shown only while the model downloads; stays usable while everything else waits.
  const cancelDownloadButton = button("Cancel download", () => void cancelBackgroundDownload());
  cancelDownloadButton.hidden = true;
  const addTextStem = "Add text";
  const addTextTitle =
    `${addTextStem} — Type a new text layer in the chosen font, size and colour (Enter to finish, Shift+Enter for a new line)`;
  const editTextStem = "Edit text";
  const editTextTitle = `${editTextStem} — Edit the selected text layer's text (or double-click it)`;

  // Tooltips follow the §2 contract: Name (Shortcut) — one-line description.
  // Sizing and crop have no single-key shortcut, so their names stand alone.
  const undoStem = "Undo (Ctrl+Z)";
  const undoTitle = `${undoStem} — Step back: the selection's own steps first, then the document's changes`;
  const redoStem = "Redo (Ctrl+Y)";
  const redoTitle = `${redoStem} — Step forward again: the selection's own steps first, then the document's changes`;
  undoButton.title = undoTitle;
  redoButton.title = redoTitle;
  const sideWord = () => (controller.freeSide === "longest" ? "long" : "short");
  const resizeTitle = () =>
    `Resize — Scale everything on the canvas together so its ${sideWord()} side is the entered size ` +
    `(1–${IMPORT_MAX_SIDE} px); the canvas size stays`;
  resizeButton.title = resizeTitle();
  sideKind.title = `${sideKindStem} — The entered size applies to the image's longest side (Short side: its shortest)`;
  resetViewButton.title = "Reset view — Zoom and centre the canvas in view (changes the view only)";
  const upStem = "Move up";
  const upTitle = `${upStem} — Move the selected layer up the stack`;
  const downStem = "Move down";
  const downTitle = `${downStem} — Move the selected layer down the stack`;
  upButton.title = upTitle;
  downButton.title = downTitle;
  boxButton.title = "Guide — Show or hide the crop guide";
  const cropTitle = (size: string) =>
    `Crop to ${size} — Discard everything outside the ${size} box; drag the image to choose what stays. The canvas size stays`;
  closeButton.title = "Close — End the editing session; asks first while there are unsaved changes";
  sideInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") controller.freeResize(enteredSide());
  });
  sideInput.addEventListener("input", () => refresh());

  /** The free-resize field as a number; NaN when empty (so the shared rule rejects it). */
  function enteredSide(): number {
    return sideInput.value.trim() === "" ? NaN : Number(sideInput.value);
  }

  const empty = el(
    "div",
    { class: "editor-empty" },
    el("p", {}, "Open an image to start editing."),
    el("p", { class: "muted" }, `JPG, JPEG, JFIF, PNG or WEBP. Images larger than ${IMPORT_MAX_SIDE}×${IMPORT_MAX_SIDE} can be scaled to fit.`),
    openButton,
  );

  // A thin vertical rule between two of the top row's groups. Its 8px
  // margins on BOTH sides own the row's spacing (owner, 2026-11-25: the old
  // group borders gave 8px left and 3px right); the row's own gap is 0.
  const rule = () => el("span", { class: "editor-sep", "aria-hidden": "true" });

  // The top row (SPEC §6 Layout): Undo, Redo | the sizing tools | the
  // free-resize sentence | Guide, Crop to {size} | spacer | Save…, Close.
  const toolbar = el(
    "div",
    { class: "editor-toolbar" },
    el(
      "span",
      { class: "editor-tool-group", role: "group", "aria-label": "Session" },
      undoButton,
      redoButton,
    ),
    rule(),
    el(
      "span",
      { class: "editor-tool-group", role: "group", "aria-label": "Size" },
      fitButton,
      fillButton,
      longestButton,
    ),
    rule(),
    el(
      "span",
      { class: "editor-tool-group", role: "group", "aria-label": "Free resize" },
      el("span", { class: "editor-side" }, sideKind, " side", sideInput, " px"),
      resizeButton,
    ),
    rule(),
    el(
      "span",
      { class: "editor-tool-group", role: "group", "aria-label": "Crop" },
      boxButton,
      cropButton,
    ),
    el("span", { class: "editor-spacer" }),
    rule(),
    el("span", { class: "editor-session-actions", role: "group", "aria-label": "Session actions" }, saveButton, closeButton),
  );

  // ---- The left tabbed tools panel (SPEC §6 Layout, SPM-15 D2) ----
  //
  // Browser-style tab leaves on the panel's own top edge: the active leaf
  // merges into the body (its bottom border interrupts the body's top
  // border, body background), the inactive leaves are shorter and dimmer on
  // --bg. One category is visible at a time; Select is the default. The four
  // text leaves total wider than the 192px panel and OVERHANG its right edge
  // over the canvas — the owner-accepted state until the labels become icons
  // (owner decision 2026-11-25); the leaves are deliberately not shrunk
  // (editor.css carries the same note).
  //
  // The active tab is controller state (SPM-47): a tab click, setTool or
  // opening text editing WRITES it through the controller, and refresh()
  // runs the set's show() once per write. So a tab click shows its category
  // and STAYS until another rule fires, exactly as before.
  type TabGroup<K extends string> = {
    readonly buttons: Record<K, HTMLButtonElement>;
    /** The tablist row, ready to mount. */
    readonly row: HTMLElement;
    /** A section for one tab, wired to its leaf; call show() once all exist. */
    readonly section: (name: K, ...children: HTMLElement[]) => HTMLElement;
    readonly show: (name: K) => void;
    /** Work that needs the shown panel laid out, run after any successful show. */
    readonly afterShow: Partial<Record<K, () => void>>;
  };

  /**
   * One tab system's leaves and panels, shared by both side panels (SPM-15):
   * same leaves, same aria wiring, same one-visible-category rule. Only the
   * group names its ids ("editor-tool-…" / "editor-layer-…") and chooses its
   * section class; the left panel's browser-style leaves are the common CSS.
   * `onClick` writes the active tab in the controller (it is a command).
   */
  function tabSet<K extends string>(
    group: "tool" | "layer",
    names: readonly K[],
    labels: Record<K, string>,
    tablistLabel: string,
    onClick: (name: K) => void,
  ): TabGroup<K> {
    const buttons = {} as Record<K, HTMLButtonElement>;
    const sections = {} as Record<K, HTMLElement>;
    const afterShow: Partial<Record<K, () => void>> = {};
    const show = (name: K): void => {
      for (const tab of names) {
        buttons[tab].setAttribute("aria-selected", String(tab === name));
        sections[tab].hidden = tab !== name;
      }
      afterShow[name]?.();
    };
    for (const name of names) {
      buttons[name] = el(
        "button",
        {
          class: "editor-tool-tab",
          type: "button",
          role: "tab",
          id: `editor-${group}-tab-${name}`,
          "aria-selected": "false",
          "aria-controls": `editor-${group}-panel-${name}`,
          onclick: () => onClick(name),
        },
        labels[name],
      ) as HTMLButtonElement;
    }
    const row = el(
      "div",
      { class: "editor-tabrow", role: "tablist", "aria-label": tablistLabel },
      ...names.map((name) => buttons[name]),
    );
    const section = (name: K, ...children: HTMLElement[]): HTMLElement => {
      const panel = el(
        "section",
        {
          class: group === "tool" ? "editor-tool-section" : "editor-tabpanel",
          role: "tabpanel",
          id: `editor-${group}-panel-${name}`,
          "aria-labelledby": `editor-${group}-tab-${name}`,
          hidden: true,
        },
        ...children,
      );
      sections[name] = panel;
      return panel;
    };
    return { buttons, row, section, show, afterShow };
  }

  const leftTabs = tabSet(
    "tool",
    ["select", "paint", "effects", "text"] as const,
    { select: "Select", paint: "Paint", effects: "Effects", text: "Text" },
    "Tool categories",
    (name) => controller.surfaceLeftTab(name),
  );
  leftTabs.buttons.select.title = "Select — Move and select layers, cut and paste";
  leftTabs.buttons.paint.title = "Paint — Erase, restore and warp pixels, and remove the background";
  leftTabs.buttons.effects.title = "Effects — Outline or glow the selected layer";
  leftTabs.buttons.text.title = toolTitle("Text", "text-tab", "Add and style text layers");
  const toolList = (...buttons: HTMLElement[]): HTMLElement => el("div", { class: "editor-tool-list" }, ...buttons);
  const toolSection = (name: ToolsPanelTab, title: string, ...children: HTMLElement[]): HTMLElement =>
    leftTabs.section(name, el("h3", { class: "editor-tool-section-title" }, title), ...children);

  // Select: the four selection tools, their two fields, then Cut and Paste.
  const selectSection = toolSection(
    "select",
    "Select",
    toolList(moveToolButton, rectToolButton, lassoToolButton, wandToolButton),
    el("label", { class: "editor-field editor-field-indent" }, "Tolerance ", toleranceInput, " %"),
    // The checkbox's own 4px UA inset is the row convention's source: every
    // field row takes the same 4px, so they share one left inset.
    el("label", { class: "editor-field" }, featherInput, " Feather"),
    el("hr", { class: "editor-panel-sep" }),
    toolList(cutButton, pasteButton),
  );

  // Paint: the refine brushes with their size, background removal (it stays
  // with its brushes, owner decision 2026-11-25), and Warp's settings.
  const paintSection = toolSection(
    "paint",
    "Paint",
    toolList(eraseToolButton, restoreToolButton, warpToolButton),
    el("label", { class: "editor-field editor-field-indent" }, "Brush ", brushSizeInput, " px"),
    toolList(removeBackgroundButton, cancelDownloadButton),
    effectControls.warpBlock,
  );

  // Effects: the two effect tools, each one's settings beneath, then the
  // Apply/Cancel pair centred in the panel (owner revision r3).
  const effectsSection = toolSection(
    "effects",
    "Effects",
    toolList(outlineToolButton, glowToolButton),
    effectControls.outlineBlock,
    effectControls.glowBlock,
    effectControls.actions,
  );

  // Text: the two text actions and the six style controls. The two colour
  // rows gain small visible captions because an unlabelled swatch is
  // ambiguous once it leaves a labelled toolbar row; inputs, aria-labels and
  // titles are the app's own.
  const textSection = toolSection(
    "text",
    "Text",
    toolList(textButton, editTextButton),
    fontPicker.element,
    el("label", { class: "editor-field editor-field-indent" }, "Size ", fontSizeInput, " px"),
    el(
      "div",
      { class: "editor-field editor-field-indent" },
      el("span", { class: "editor-cap" }, "Text colour"),
      colorInput,
      textEyedropper,
    ),
    el(
      "div",
      { class: "editor-field editor-field-indent" },
      el("span", { class: "editor-cap" }, "Outline colour"),
      outlineColorInput,
      outlineEyedropper,
    ),
    el("label", { class: "editor-field editor-field-indent" }, "Outline ", outlineWidthInput, " px"),
  );

  const toolsPanel = el(
    "aside",
    { class: "editor-tools", "aria-label": "Tools" },
    leftTabs.row,
    el("div", { class: "editor-tools-body" }, selectSection, paintSection, effectsSection, textSection),
  );
  leftTabs.show("select");
  /**
   * True when a press lands anywhere in the Text category's own panel content
   * — its blank space, labels and padding included (SPM-87, owner decision
   * 2026-11-30). The two action buttons are excluded: Add text and Edit text
   * still end an open edit, as a press on any other control does.
   */
  const withinTextSection = (target: EventTarget | null): boolean =>
    target instanceof Node && textSection.contains(target) && !textButton.contains(target) && !editTextButton.contains(target);

  // ---- The right tabbed panel (SPEC §6 Layout, SPM-15 D3) ----
  //
  // The same browser-style tab leaves stuck on the panel's top edge as the
  // tools panel (owner decision 2026-11-25): Layers is the default, Actions
  // is a read-only history, Emoji is the session's Emoji String box. The
  // Emoji leaf is the ONE place the modes' geometry differs — it hides in
  // Thumbnail mode, because that mode has no sticker to hold the string
  // (owner decision 2026-11-25). The Editor view is built once and cached,
  // so that visibility is recomputed from `constraints.mode` on EVERY
  // refresh(), never set once; a Thumbnail session handing off to a Sticker
  // session must bring the leaf back (owner's live-test note). The panel
  // goes back to Layers whenever the visible tab set changes.
  const rightTabs = tabSet(
    "layer",
    ["layers", "actions", "emoji"] as const,
    { layers: "Layers", actions: "Actions", emoji: "Emoji" },
    "Layers, actions and emoji",
    (name) => controller.surfaceRightTab(name),
  );
  rightTabs.buttons.layers.title =
    "Layers — The layer stack, base at the bottom; click a row to select a layer (Ctrl-click toggles)";
  rightTabs.buttons.actions.title = "Actions — Every undoable action this session, oldest first (read-only for now)";
  rightTabs.buttons.emoji.title = "Emoji — The sticker's Emoji String; 1–20 emoji, empty allowed";
  const rightSection = rightTabs.section;

  // Layers: the list in its bounding box, the actions BELOW the box's bottom
  // edge and outside it (owner decision 2026-11-25), then the hint. The grid
  // cells are the owner's r6 split: Add (a tall, picker-opening cell across
  // rows 1–2) over Delete on the left, Move up / Move down / Merge selected
  // in the right column (editor.css owns the placement).
  addButton.classList.add("editor-cell-add");
  deleteButton.classList.add("editor-cell-delete");
  upButton.classList.add("editor-cell-up");
  downButton.classList.add("editor-cell-down");
  mergeButton.classList.add("editor-cell-merge");
  const layersSection = rightSection(
    "layers",
    el("div", { class: "editor-listbox editor-layers-box" }, layersList),
    el(
      "div",
      { class: "editor-layer-actions", role: "group", "aria-label": "Layer actions" },
      addButton,
      deleteButton,
      upButton,
      downButton,
      mergeButton,
    ),
    layerHint,
  );
  // The list reveals the focused layer on every render (see renderLayers);
  // while the tab is hidden there is no layout to scroll, so the SHOW path
  // does it too — the same pattern as the Actions tab below (owner, second
  // test, 2026-11-25).
  rightTabs.afterShow.layers = () => revealSelectedLayer(layersList, controller.session?.selection.at(-1) ?? null);

  // Actions: a READ-ONLY list of the document trail with the selection's
  // steps nested under Select (see src/editor/view/actions-list.ts).
  const actionsList = el("ol", { class: "editor-actions-list", "aria-label": "Action history" });
  const actionsSection = rightSection(
    "actions",
    el("div", { class: "editor-listbox editor-actions-box" }, actionsList),
    el("p", { class: "editor-note muted" }, "Read-only for now: jumping to an earlier step is planned."),
  );
  // The list is re-rendered on every session change even while its tab is
  // hidden, where there is no layout to scroll; the reveal runs on the tab
  // SHOW path, so any route that lands on Actions — a click today, a
  // programmatic show later — finds the present row (owner, from the test,
  // 2026-11-25).
  rightTabs.afterShow.actions = () => revealCurrentAction(actionsList);

  // Emoji: the session's Emoji String in a fixed five-row box (SPEC §6
  // Layout). It never resizes; its internal scrollbar is the overflow
  // safety valve only. Validation is warn-only and lands in the message row.
  const emojiStem = "Emoji String";
  const emojiLabel = el("label", { class: "editor-emoji-label", for: "editor-emoji-input" }, emojiStem);
  const emojiInput = el("textarea", {
    class: "editor-emoji-input",
    id: "editor-emoji-input",
    rows: "5",
    spellcheck: "false",
    "aria-label": emojiStem,
  }) as HTMLTextAreaElement;
  emojiInput.addEventListener("keydown", (e) => {
    // Enter commits and gives up focus, so the editor's shortcuts work at
    // once (the house rule); a textarea must never take a newline here.
    if (e.key !== "Enter" || e.shiftKey) return;
    e.preventDefault();
    emojiInput.blur(); // the blur handler commits
  });
  emojiInput.addEventListener("blur", () => void controller.commitEmoji(emojiInput.value));
  const emojiSection = rightSection(
    "emoji",
    emojiLabel,
    emojiInput,
    el(
      "p",
      { class: "editor-hint muted" },
      "1–20 emoji — a warning shows past 20; empty is allowed. The box holds five rows and never resizes.",
    ),
  );

  const layersPanel = el(
    "aside",
    { class: "editor-layers", "aria-label": "Layers, actions and emoji" },
    rightTabs.row,
    el("div", { class: "editor-tools-body" }, layersSection, actionsSection, emojiSection),
  );
  rightTabs.show("layers");

  // The bottom status strip (SPEC §6 Layout, owner 2026-11-25): the live
  // readout on the left; zoom, Reset view and the unsaved-changes dot on the
  // right, in that order. Placement only: every behaviour is unchanged.
  const statusRight = el(
    "span",
    { class: "editor-status-right", role: "group", "aria-label": "View status" },
    zoomLabel,
    resetViewButton,
    dirtyLabel,
  );
  const statusStrip = el("div", { class: "editor-status" }, readout, statusRight);

  const workspace = el("div", { class: "editor-workspace" }, toolsPanel, canvasHost, layersPanel);
  // The wheel over the typing overlay zooms the canvas like anywhere else (owner re-test 2026-11-22).
  const textOverlay = new TextEditOverlay(canvasHost, (e) => controller.stage?.zoomAtClient(e.clientX, e.clientY, e.deltaY));
  const view = el(
    "section",
    { class: "view editor" },
    toolbar,
    // The reserved message row sits directly under the top row (SPEC §6).
    message,
    empty,
    workspace,
    statusStrip,
  );

  // ---- The stage's build and the text overlay stay the view's (SPM-47) ----
  //
  // The controller emits a synchronous session-start event once it has the
  // session; this handler runs today's build sequence inside that command's
  // bracket. showEditor() has already switched to the Editor, so the canvas
  // can measure itself.
  controller.subscribeSessionStart(() => {
    refresh(); // show the workspace so the stage measures its real size
    const stage = new EditorStage(canvasHost, controller.session!);
    stage.setCropGuidesVisible(controller.showBox);
    stage.setTool(controller.tool);
    stage.onEditText((id) => editText(id));
    stage.onBrush({ press: (at, shift) => controller.beginWarp(at, shift), move: (at, shift) => controller.continueWarp(at, shift), release: () => controller.endWarp() });
    stage.onWand({ press: (at, mods) => controller.beginWand(at, mods), move: (at) => controller.continueWand(at), release: () => controller.endWand() });
    stage.onCompose({ compose: (op, points) => controller.composeShape(op, points) });
    stage.setBrushSize(controller.brushSize);
    stage.onBrushBlocked((reason) => controller.say(reason));
    stage.onPickBlocked((reason) => controller.say(reason));
    // Registers the stage and the session forwarder — AFTER the stage's own
    // session listener, so on every change the canvas redraws first and
    // refresh() measures current content (Fit's enabled state). Inside this
    // bracket, so it adds no notify: the command's exit is the pass that
    // places the crop box overlay.
    controller.attachStage(stage);
    stage.onViewChange((v) => {
      zoomLabel.textContent = `${Math.round(v.scale * 100)}%`;
      placeTextOverlay(v); // typing overlay follows pan and zoom
    });
  });
  // The overlay is the view's, so it closes from the view's own handler.
  controller.subscribeSessionEnd(() => textOverlay.close());

  // ---- The parked edit (SPM-87) ----
  //
  // A blur into the Text tab's style controls leaves the overlay open and
  // unfocused: the edit is PARKED while the control restyles the text being
  // edited (see the overlay's `parks` handler). Parking itself rests on the
  // blur's relatedTarget naming that control, which WebView2 — the owner's
  // runtime — does by focusing a button on click; the press edge below works
  // whatever the blur reports. Two edges end the parked edit, as today's blur
  // did:
  //  - a LEFT press anywhere outside the overlay, the style cluster and the
  //    Text tab's own panel commits BEFORE the pressed element's own handlers
  //    run (the capture phase): the canvas, a tool button, a tab, another
  //    category, a layer row, the right panel — clicking elsewhere still
  //    finishes the edit, and a command that follows the press (a tool) runs
  //    on a closed edit. The cluster's own presses never commit, and a canvas
  //    colour pick is not a click elsewhere: the eyedroppers' sample restyles
  //    the pending style. A press while the overlay still holds focus commits
  //    here too, which is idempotent with the blur that follows it. Only the
  //    primary button commits: a middle-button pan or a right-click while
  //    typing keeps the edit open, as before SPM-87 (SPEC §6: the box follows
  //    the view while it is panned).
  //  - a LEFT press INSIDE the Text tab's own panel — its blank space, the
  //    padding around a row, anything that is neither one of the five style
  //    controls and their eyedroppers nor the Add text / Edit text buttons —
  //    ends nothing (owner decision 2026-11-30, SPM-87): the press is
  //    suppressed in the capture phase with preventDefault, so it never moves
  //    focus, the textarea never blurs, and typing continues with the caret
  //    where it was. A label row that owns one of the five controls is the
  //    exception left to the machinery below: the label focuses its input,
  //    which is the cluster's park path. The two action buttons commit as
  //    before — Add text runs on a closed edit and starts a fresh one.
  //  - a style control handing focus to a control OUTSIDE its cluster (a
  //    button, a tab, another input) commits — the keyboard and Tab path.
  //    Focus going back into the overlay's own textarea is the exception, as
  //    it is for the press edge: Chromium reports that blur before the
  //    textarea's own focus handler runs, so the edit is still parked and the
  //    textarea outside the cluster — a click back into the text box must
  //    resume typing, not commit.
  // Focus going nowhere — an abandoned control use, like a cancelled colour
  // dialog or re-picking the font already set — leaves the edit parked and
  // open: Esc cancels it (the keydown handler below) and a click back into
  // the overlay resumes typing.
  document.addEventListener(
    "pointerdown",
    (e) => {
      if (e.button !== 0) return;
      if (!textOverlay.isOpen || textOverlay.owns(e.target) || withinStyleCluster(e.target)) return;
      if (controller.stage?.isPicking()) return;
      if (withinTextSection(e.target)) {
        // The label rows that own one of the five controls are the cluster's
        // own park path: the press goes through and the label focuses its
        // input. Every other press here is blank space.
        if (withinLabelOfStyleControl(e.target)) return;
        e.preventDefault(); // a blank press in the Text tab keeps the edit open
        return;
      }
      textOverlay.commitOpen();
    },
    true,
  );
  for (const control of styleCluster) {
    control.addEventListener("focusout", (e) => {
      const to = e.relatedTarget;
      if (!textOverlay.isParked || withinStyleCluster(to) || textOverlay.owns(to) || to === null || to === document.body) return;
      textOverlay.commitOpen();
    });
  }

  /**
   * Open the text overlay: for a new text layer (`id` null) centred on the
   * canvas in the chosen style, or over an existing text layer to edit it.
   * Committing renders the text in Rust and applies ONE undo step, the style
   * changes made during the edit included; blank text creates or changes
   * nothing (decision: delete a text layer with Delete instead). The overlay
   * is view-owned, so it opens here; every write it makes is a controller
   * command, the open's own state included (beginTextEdit, SPM-87).
   */
  function editText(id: string | null): void {
    const current = controller.session;
    const stage = controller.stage;
    if (!current || !stage || controller.busy || textBlocker(controller.fonts, controller.fontsProblem)) return;
    const layer = id === null ? null : current.doc.layers.find((l) => l.id === id);
    if (layer && layer.kind !== "text") return;
    // Move, the Text tab, the layer selected and the pending edit style:
    // one command, one render (SPM-87).
    if (!controller.beginTextEdit(id)) return;
    const style = controller.editStyle;
    if (!style) return;
    if (layer) stage.setEditing(layer.id);
    const placement = textOverlayPlacement(stage.view(), layer ?? null, current.doc);
    textOverlay.open(
      {
        // The overlay styles what DOM text can render: family, size, line
        // metrics, colour. The outline (SPM-18) is a Rust stroke on the
        // glyph outlines, so it shows on the committed canvas render, not
        // while typing — the same approximation class as the overlay's
        // fallback fonts (ADR-0005's SPM-20 amendment).
        text: style.text,
        fontFamily: style.fontFamily,
        fontSize: style.fontSize,
        color: style.color,
        lineHeight: layer ? layer.render.metrics.lineHeight : null,
        placement,
      },
      {
        commit: (text) => controller.commitTextEdit(text),
        cancel: () => controller.cancelTextEdit(),
        // A blur to the Text tab's own style controls parks the edit
        // (SPM-87): those controls restyle the text being edited instead of
        // ending it.
        parks: withinStyleCluster,
      },
    );
  }

  /** Keep the open text overlay over its layer (or the canvas centre, for new text) in view `v`. */
  function placeTextOverlay(v: ViewTransform): void {
    const current = controller.session;
    if (!current || !textOverlay.isOpen) return;
    const layer = current.doc.layers.find((l) => l.id === controller.overlayLayerId);
    textOverlay.place(textOverlayPlacement(v, layer?.kind === "text" ? layer : null, current.doc));
  }

  /**
   * Scroll the layers list so the selected row is in view (owner, second
   * test, 2026-11-25): the stack jumps to whichever layer is focused, so a
   * layer added past seven rows scrolls into view, and selecting an
   * out-of-view row scrolls to it. The LAST selection is the focused one
   * (Ctrl-click appends); no selection is a no-op, and a hidden tab's
   * zero-size rects make it one too — the panel's afterShow hook runs it when
   * Layers comes back.
   */
  function revealSelectedLayer(list: HTMLElement, id: string | null): void {
    if (id === null) return;
    for (const row of list.children) {
      if (row instanceof HTMLElement && row.dataset.layerId === id) {
        revealRow(list, row);
        return;
      }
    }
  }

  function renderLayers(current: EditorSession): void {
    const doc = current.doc;
    // The single selected layer's current size, live (CMT-152); null with
    // no or several layers selected, so nothing is appended.
    const size = selectedLayerSize(doc, current.selection);
    layersList.replaceChildren(
      // Bottom-first, in the model's own bottom-to-top order: the base image
      // is the BOTTOM row of the box (nearest the action grid), each newer
      // layer stacks above it, the newest at the content's top edge. The
      // list's CSS packs the rows to the box's bottom, so a new layer fills
      // fresh space ABOVE (owner, from the test, 2026-11-25); the reveal
      // below then scrolls that focused row into view.
      ...doc.layers.map((layer) => {
        const item = el(
          "li",
          {
            class: current.selection.includes(layer.id) ? "selected" : "",
            "data-layer-id": layer.id,
          },
          el("span", { class: "editor-layer-kind" }, layer.kind === "raster" ? "Image" : "Text"),
          el("span", { class: "editor-layer-name" }, layer.name),
        );
        // No muted colour here: the span lives only on the selected row, whose
        // accent background drops --muted below any readable contrast (owner,
        // from the test, 2026-11-23); it inherits the row's full-contrast text
        // like the kind label at full opacity.
        if (size && layer.id === current.selection[0]) {
          item.append(el("span", { class: "editor-layer-size" }, size));
        }
        item.addEventListener("click", (e) => current.select(layer.id, selectModeFor(e)));
        return item;
      }),
    );
    revealSelectedLayer(layersList, current.selection.at(-1) ?? null);
  }

  /** A target layer's name, saying when it is the base image by default. */
  function layerLabel(doc: Doc, id: string, selection: readonly string[]): string {
    const name = doc.layers[layerIndex(doc, id)].name;
    return selection.length === 0 ? `${name} (base image)` : name;
  }

  // What this DOM last showed each tab set from, so a tab write shows its tab
  // once and a pass without a write shows nothing (SPM-47 step 5).
  let leftShows = 0;
  let rightShows = 0;

  function refresh(): void {
    // The message row renders FIRST, ahead of the no-session early return, so
    // every pass draws it from the controller's state (SPM-47 step 4).
    const said = controller.message;
    message.replaceChildren(said.text, ...said.links);
    message.classList.toggle("is-note", said.tone === "note");
    // Whether Cancel download shows is session-independent: a download tick
    // turns it on and off (step 5), so the pass renders it either way.
    cancelDownloadButton.hidden = !controller.cancelDownloadShown;
    // The controller's state this pass renders, read once (it cannot change
    // under a synchronous pass).
    const current = controller.session;
    const busy = controller.busy;
    const tool = controller.tool;
    const constraints = controller.constraints;
    const freeSide = controller.freeSide;
    const showBox = controller.showBox;
    const fonts = controller.fonts;
    const fontsProblem = controller.fontsProblem;
    const emoji = controller.emoji;
    const stage = controller.stage;
    const downloadNote = controller.downloadNote;
    empty.hidden = current !== null;
    workspace.hidden = current === null;
    toolbar.hidden = current === null;
    // The tools panel is part of the workspace: gone with no session, like it.
    toolsPanel.hidden = current === null;
    // The right panel too: Layers, Actions and Emoji all describe a session.
    layersPanel.hidden = current === null;
    // The status strip describes a session's canvas and view, so it goes with them.
    statusStrip.hidden = current === null;
    openButton.disabled = busy;
    // The canvas tool buttons follow `tool` with or without a session, so
    // after Close no button stays pressed on the hidden top row or in the
    // tools panel (SPM-8); the panel's effect blocks hide too (no session
    // leaves their DOM in place).
    for (const [b, t] of [
      [moveToolButton, "move"],
      [rectToolButton, "rect"],
      [lassoToolButton, "lasso"],
      [wandToolButton, "wand"],
      [outlineToolButton, "outline"],
      [glowToolButton, "glow"],
      [warpToolButton, "warp"],
      [eraseToolButton, "erase"],
      [restoreToolButton, "restore"],
    ] as const) {
      b.setAttribute("aria-pressed", String(tool === t));
      b.disabled = busy;
    }
    if (!current) {
      layersList.replaceChildren();
      actionsList.replaceChildren();
      effectControls.hide();
      return;
    }
    // The effect-basis discard is the controller's pre-notify step now
    // (SPM-47 step 2), so this pass always sees `tool` already settled.
    renderLayers(current);
    // The tab sets: a write (a click, the T shortcut, a tool activation,
    // opening text editing) shows its tab once, so show() and its afterShow
    // reveal run as today's direct calls did — and a pass without a write
    // shows nothing. The Emoji-leaf rule below still overrides a write in the
    // same pass, as today's direct show did.
    if (controller.leftTabShows !== leftShows) {
      leftShows = controller.leftTabShows;
      leftTabs.show(controller.leftTab);
    }
    if (controller.rightTabShows !== rightShows) {
      rightShows = controller.rightTabShows;
      rightTabs.show(controller.rightTab);
    }
    // The right panel's tab set (SPEC §6 Layout): the Emoji leaf hides in
    // Thumbnail mode, recomputed on EVERY refresh from the session's mode —
    // the view is built once and cached, so a Thumbnail session handing off
    // to a Sticker session must bring the leaf back (owner's live-test
    // note). The panel goes back to Layers whenever the set changes.
    const emojiHidden = constraints.mode === "thumbnail";
    if (emojiHidden !== controller.emojiLeafHidden) {
      controller.emojiLeafHidden = emojiHidden;
      rightTabs.buttons.emoji.hidden = emojiHidden;
      controller.rightTab = "layers";
      rightTabs.show("layers");
    }
    // The Actions tab: the document trail and the live selection trail,
    // rendered read-only on every change (SPM-15 D3).
    renderActionList(actionsList, actionList(current.actionTrail(), current.selectionTrail()));
    // The Emoji tab: what the session's box holds now. A blocked box (a gone
    // or other-Library origin) stays visible, disabled with its reason as
    // the tooltip (§2). The typed text wins while the box has focus.
    const emojiBox = emoji;
    const emojiBlock = emojiBox?.blocked ?? null;
    emojiInput.disabled = busy || emojiBox === null || emojiBlock !== null;
    emojiInput.title = blockedTitle(
      emojiStem,
      emojiBlock?.message || null,
      `${emojiStem} — Enter or leaving the box commits it; 1–20 emoji (a warning shows past 20), empty allowed`,
    );
    if (emojiBox && document.activeElement !== emojiInput) emojiInput.value = emojiBox.value;
    // A just-committed string wins over the box's own value and is dropped
    // here: today's commit wrote it straight into the input, unguarded.
    if (controller.emojiDraft !== null) {
      emojiInput.value = controller.emojiDraft;
      controller.emojiDraft = null;
    }
    const doc = current.doc;
    // The toolbar's mode-dependent labels (SPEC §6): the sizing tools take
    // their side from the active constraint set, and Save's idle title says
    // what saving does in this mode. The mode never changes mid-session, so
    // this is stable across refreshes.
    const side = constraints.side;
    const fitName = `Fit in ${side}`;
    const fillName = `Cover ${side}`;
    const longestName = `Long side ${side}`;
    fitButton.textContent = fitName;
    fillButton.textContent = fillName;
    longestButton.textContent = longestName;
    const sideLabel = freeSide === "longest" ? "Long" : "Short";
    // One Name stem for the field's aria-label and its tooltip (the §2 rule).
    const sideName = `${sideLabel} side`;
    sideInput.setAttribute("aria-label", sideName);
    sideInput.title = `${sideName} — The entered size in pixels (1–${IMPORT_MAX_SIDE})`;
    const fitTitle =
      `${fitName} — Scale everything on the canvas together, as one image, so its longest side is ${side} px; ` +
      `the canvas becomes ${side}×${side} with transparent padding`;
    const fillTitle =
      `${fillName} — Scale everything on the canvas together, as one image, so its shortest side is ${side} px; ` +
      `the canvas becomes ${side}×${side} and anything beyond it is kept (drag the image to choose what shows)`;
    const longestTitle =
      `${longestName} — Scale everything on the canvas together so its longest side is ${side} px; ` +
      "the canvas becomes the image (no padding)";
    const single = current.selection.length === 1 ? current.selection[0] : null;
    const index = single ? layerIndex(doc, single) : -1;
    const blocker = mergeBlocker(current.selection);
    // With a selection drawn Delete erases its pixels; with none it deletes
    // the selected layers (owner decision 2026-11-24).
    const deleteReason = controller.deleteReasonOf(current);
    addButton.disabled = busy;
    // Each sizing tool is disabled when it would change nothing or, for Longest
    // side, when the set needs a square canvas (SPEC §6).
    const content = stage ? stage.contentBounds() : null;
    const entered = enteredSide();
    const sizing: { button: HTMLButtonElement; tool: SizeTool; name: string; action: string }[] = [
      { button: fitButton, tool: "fit", name: fitName, action: fitTitle },
      { button: fillButton, tool: "fill", name: fillName, action: fillTitle },
      { button: longestButton, tool: "longest", name: longestName, action: longestTitle },
      { button: resizeButton, tool: "free", name: "Resize", action: resizeTitle() },
    ];
    for (const { button, tool, name, action } of sizing) {
      const reason = sizeToolBlocker(tool, doc, content, entered, constraints, freeSide);
      button.disabled = busy || reason !== null;
      // A disabled control's blocker replaces the description, never the name (SPEC §2).
      button.title = blockedTitle(name, reason, action);
    }
    sideInput.disabled = busy;
    sideKind.disabled = busy;
    // One cropState result drives the overlay, the label and the blocker;
    // cropToBox() reads the same function.
    const { box, blocker: cropReason } = controller.cropState(doc);
    stage?.setCropBox(box);
    const boxSize = `${box.width}×${box.height}`;
    const cropName = `Crop to ${boxSize}`;
    cropButton.textContent = cropName;
    cropButton.disabled = busy || cropReason !== null;
    cropButton.title = blockedTitle(cropName, cropReason, cropTitle(boxSize));
    boxButton.setAttribute("aria-pressed", String(showBox));
    const status = readoutStatus(doc, constraints);
    readout.textContent = status.text;
    readout.classList.toggle("off", !status.ok);
    // The zoom is the stage's view, rendered in every pass (the view-side
    // onViewChange handler writes the same text between passes).
    if (stage) zoomLabel.textContent = `${Math.round(stage.view().scale * 100)}%`;
    resetViewButton.disabled = busy;
    closeButton.disabled = busy;
    const saveReason = saveBlocker(doc, constraints);
    saveButton.disabled = busy || saveReason !== null;
    // While the model downloads (the one long busy wait), the disabled Save
    // says the download's progress instead of its idle title (SPEC §2); the
    // note comes first, as the tick's own title write had it.
    saveButton.title = blockedTitle(saveStem, downloadNote ?? saveReason, saveTitle());
    undoButton.disabled = busy || !current.canUndoAny;
    undoButton.title = blockedTitle(
      undoStem,
      current.canUndoAny ? null : "Nothing to step back to yet",
      undoTitle,
    );
    redoButton.disabled = busy || !current.canRedoAny;
    redoButton.title = blockedTitle(
      redoStem,
      current.canRedoAny ? null : "Nothing to step forward to yet",
      redoTitle,
    );
    // The stack's ends and the one-layer rule are the two blockers here
    // (SPEC §2): each disabled arrow says which one is in the way.
    const atTop = index === doc.layers.length - 1;
    upButton.disabled = busy || !single || atTop;
    upButton.title = blockedTitle(
      upStem,
      !single ? "Select one layer to move it" : atTop ? "The layer is already at the top" : null,
      upTitle,
    );
    downButton.disabled = busy || !single || index === 0;
    downButton.title = blockedTitle(
      downStem,
      !single ? "Select one layer to move it" : index === 0 ? "The layer is already at the bottom" : null,
      downTitle,
    );
    mergeButton.disabled = busy || blocker !== null;
    mergeButton.title = blockedTitle(mergeStem, blocker, mergeTitle);
    deleteButton.disabled = busy || deleteReason !== null;
    const deleteTitle = current.region
      ? `${deleteStem} — Erase the selection's pixels`
      : `${deleteStem} — Remove the selected layers`;
    deleteButton.title = blockedTitle(deleteStem, deleteReason, deleteTitle);
    const cutReason = cutBlocker(doc, current.selection, current.region);
    cutButton.disabled = busy || cutReason !== null;
    cutButton.title = blockedTitle(cutStem, cutReason, cutTitle);
    pasteButton.disabled = busy;
    pasteButton.title = pasteTitle;
    // Background removal (SPM-7); the brushes say why on a press instead.
    const bgTarget = backgroundTarget(doc, current.selection);
    const removeReason = "reason" in bgTarget ? bgTarget.reason : null;
    removeBackgroundButton.disabled = busy || removeReason !== null;
    removeBackgroundButton.title = blockedTitle(removeBackgroundStem, removeReason, removeBackgroundTitle);
    brushSizeInput.disabled = busy;
    toleranceInput.disabled = busy;
    // A wand drag's tolerance: applied under the same focus guard as before
    // (typed text wins while the field has focus), then dropped.
    if (controller.toleranceValue !== null) {
      if (document.activeElement !== toleranceInput) toleranceInput.value = String(controller.toleranceValue);
      controller.toleranceValue = null;
    }
    featherInput.disabled = busy;
    // Text tool (SPM-9): the controls show the open edit's pending style
    // (SPM-87 — mid-edit changes live there, so they must not snap back to
    // the committed layer), else the first selected text layer's style, else
    // the next new text's.
    const texts = current.selectedTexts;
    const shown = shownTextStyle();
    const textReason = textBlocker(fonts, fontsProblem);
    textButton.disabled = busy || textReason !== null;
    textButton.title = blockedTitle(addTextStem, textReason, addTextTitle);
    const editReason = editTextBlocker(textReason, doc, current.selection);
    editTextButton.disabled = busy || editReason !== null;
    editTextButton.title = blockedTitle(editTextStem, editReason, editTextTitle);
    // The picker lists the installed fonts, plus a layer's font that is no longer installed.
    const choices = fontChoices(fonts ?? [], shown.fontFamily);
    fontPicker.setFonts(choices);
    fontPicker.value = shown.fontFamily;
    if (document.activeElement !== fontSizeInput) fontSizeInput.value = String(shown.fontSize);
    colorInput.value = shown.color;
    // The outline controls (SPM-18): width 0 stands for the style's null.
    if (document.activeElement !== outlineWidthInput) outlineWidthInput.value = String(shown.outline?.width ?? 0);
    outlineColorInput.value = shown.outline?.color ?? DEFAULT_OUTLINE_COLOR;
    // The open overlay follows the pending style in this same pass (SPM-87):
    // a control used mid-edit restyles the text being edited live. The
    // outline stays off the overlay — the committed render is the only place
    // it shows (SPEC §6).
    if (controller.editStyle) textOverlay.restyle(controller.editStyle);
    for (const control of textControls) control.disabled = busy || textReason !== null;
    const target = controller.editStyle
      ? "the text being edited"
      : texts.length > 0
        ? "the selected text"
        : "the next text";
    fontPicker.title = blockedTitle(fontStem, textReason, `${fontStem} — The font of ${target}`);
    fontSizeInput.title = blockedTitle(
      fontSizeStem,
      textReason,
      `${fontSizeStem} — The size of ${target} in px (${TEXT_FONT_SIZE.min}–${TEXT_FONT_SIZE.max})`,
    );
    colorInput.title = blockedTitle(textColourStem, textReason, `${textColourStem} — The colour of ${target}`);
    outlineColorInput.title = blockedTitle(
      textOutlineColourStem,
      textReason,
      `${textOutlineColourStem} — The outline colour of ${target}`,
    );
    outlineWidthInput.title = blockedTitle(
      textOutlineWidthStem,
      textReason,
      `${textOutlineWidthStem} — The outline width of ${target} in px (0 for no outline)`,
    );
    // The two eyedroppers join the text controls' disable loop, so a disabled
    // one says the same fonts blocker (SPEC §2).
    textEyedropper.title = blockedTitle(EYEDROPPER_STEM, textReason, EYEDROPPER_TITLE);
    outlineEyedropper.title = blockedTitle(EYEDROPPER_STEM, textReason, EYEDROPPER_TITLE);
    // Explain disabled actions only once something is selected.
    layerHint.textContent = layerHintText(doc, current.selection, current.region, {
      merge: blocker,
      delete: deleteReason,
      cut: cutReason,
      editText: editReason,
    });
    dirtyLabel.hidden = !current.isDirty;
    // Effect tools (SPM-8): the bar, the brush ring and the live preview follow the current state.
    const effectOn = tool === "warp" ? warpTarget(doc, current.selection) : effectTarget(doc, current.selection);
    const effectLayer = "id" in effectOn ? doc.layers[layerIndex(doc, effectOn.id)] : null;
    effectControls.update({
      tool,
      busy,
      targetName: "id" in effectOn ? layerLabel(doc, effectOn.id, current.selection) : null,
      blocker: "blocker" in effectOn ? effectOn.blocker : null,
      // The bar's Apply says what it does on a text layer (SPM-18): Outline
      // restyles it, Glow converts it.
      textTarget: effectLayer?.kind === "text",
    });
    stage?.setBrushRadius(effectControls.warp.radius);
    controller.preview.request(controller.previewRequest());
  }

  /**
   * True when keys and paste belong to a form control or the text overlay,
   * never to the layers: text fields, the font picker's field, editable content.
   */
  function isTextTarget(target: EventTarget | null): boolean {
    const t = target as HTMLElement | null;
    return !!t && (["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName) || t.isContentEditable);
  }

  // Shortcuts while the Editor is on screen and no text field has focus.
  // While text is typed in the overlay (a TEXTAREA), Delete, undo/redo and
  // Esc act on the text (SPM-9).
  document.addEventListener("keydown", (e) => {
    const current = controller.session;
    // Ctrl+S never reaches the webview's own "save page", even while busy.
    if (view.isConnected && isSaveShortcut(e)) e.preventDefault();
    if (!current || !view.isConnected) return;
    // A bare Alt is marked handled while a session is open (owner re-test
    // ruling 2026-11-24, SPM-23): on Windows it is the system menu's toggle,
    // and while the menu holds the input the wheel never reaches the canvas,
    // so each Alt press flipped zoom on and off. Only the default is
    // suppressed; no behaviour is attached. AltGr is safe: its events carry
    // the character as their key, not "Alt", and a text field keeps the
    // default (AltGr types there).
    if (e.key === "Alt" && !isTextTarget(e.target)) e.preventDefault();
    // While the typing overlay is open its own keydown handler owns the
    // keyboard, with two exceptions (SPM-87): a canvas colour pick begun from
    // the text eyedroppers takes Esc, as it does with the overlay closed (the
    // pick would otherwise trap the crosshair), and a PARKED edit — the
    // overlay open but unfocused after a style control — takes Esc, which
    // cancels it exactly as it does while typing.
    if (textOverlay.isOpen) {
      if (controller.stage?.handlePickKey(e.key)) e.preventDefault();
      else if (e.key === "Escape" && textOverlay.isParked) {
        e.preventDefault();
        textOverlay.cancelOpen(); // the overlay's own cancel, so the box goes too
      }
      return;
    }
    // While the toolbar is busy, Ctrl+S still says why (SPEC §6): the model
    // download is the one wait long enough to need it; other keys wait too.
    if (controller.busy) {
      if (isSaveShortcut(e) && controller.downloadNote) controller.say(controller.downloadNote, "note");
      return;
    }
    if (isTextTarget(e.target)) return;
    // A colour pick in progress takes Esc first (SPM-8, CMT-296), then a
    // lasso in progress takes Enter, Esc and Backspace (SPM-9) - the most
    // recent mode cancels first - and only then the Editor's own Esc runs.
    if (controller.stage?.handlePickKey(e.key) || controller.stage?.handleLassoKey(e.key, { shift: e.shiftKey, alt: e.altKey })) {
      e.preventDefault();
      return;
    }
    // The single-key tool shortcuts (SPEC §6 Layout): the table and matcher
    // are src/editor/model/shortcuts.ts; this caller owns the guards above
    // (no session, overlay open, busy, a text field has focus). Every tool
    // shortcut surfaces its category, and the hotkey is the ONE Move path that
    // surfaces Select (owner decision 2026-11-30, SPM-88); T is the Text
    // category's switch, not a tool.
    const shortcut = shortcutOf(e);
    if (shortcut) {
      if (shortcut === "text-tab") controller.surfaceLeftTab("text");
      else controller.setToolByShortcut(shortcut);
      e.preventDefault();
      return;
    }
    const key = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && key === "z" && !e.shiftKey) {
      controller.clearNote();
      current.undoSelectionFirst();
    }
    else if ((e.ctrlKey || e.metaKey) && (key === "y" || (key === "z" && e.shiftKey))) {
      controller.clearNote();
      current.redoSelectionFirst();
    }
    // Ctrl+S saves; a blocked save says why (SPEC §6: hard-blocked), and a
    // mid-press brush stroke is refused before the dialog can open.
    else if (isSaveShortcut(e)) {
      const reason = saveRefusal(controller.stage?.strokeInProgress() ?? false, current.doc, controller.constraints);
      if (reason) controller.say(reason);
      else void controller.run(() => controller.saveSession());
    }
    // Ctrl+X is the Cut tool, not the clipboard; a blocked cut says why.
    else if (isCutShortcut(e)) {
      const reason = cutBlocker(current.doc, current.selection, current.region);
      if (reason) controller.say(reason);
      else void controller.run(() => controller.cutSelection());
    }
    // Esc drops the cut selection first, then the layer selection. In
    // Outline and Glow an Esc that deselects is a discard (CMT-243, restored
    // by the owner 2026-11-23): back to Move whatever layer was selected,
    // the base image included — nextEffectBasis's re-pick shortcut must not
    // swallow it. Esc with nothing selected does nothing (the tool and its
    // preview stay), and Warp/Erase/Restore keep today's Esc.
    else if (e.key === "Escape") {
      if (escapeTarget(current.region) === "region") current.clearRegion();
      else if (escDiscardsEffect(controller.tool, current.selection)) {
        controller.setTool("move"); // first, so the clearSelection's pass finds no basis to re-decide
        current.clearSelection();
      } else current.clearSelection();
    }
    else if (e.key === "Delete") controller.deletePressed();
    else return;
    e.preventDefault();
  });

  // The Windows system menu triggers on Alt's RELEASE, so the keyup is
  // marked handled too (owner re-test ruling 2026-11-24, SPM-23). With no
  // session open the Editor leaves Alt alone, as it leaves every shortcut.
  document.addEventListener("keyup", (e) => {
    if (!controller.session || !view.isConnected) return;
    if (e.key === "Alt" && !isTextTarget(e.target)) e.preventDefault();
  });

  // Ctrl+V with an image on the clipboard adds it as a layer (SPM-9).
  document.addEventListener("paste", (e) => {
    if (!controller.session || !view.isConnected || controller.busy || textOverlay.isOpen || isTextTarget(e.target)) return;
    const item = [...(e.clipboardData?.items ?? [])].find((i) => i.kind === "file" && i.type.startsWith("image/"));
    const file = item?.getAsFile();
    e.preventDefault();
    if (!file) {
      controller.say("The clipboard holds no image to paste.");
      return;
    }
    void controller.run(async () => controller.pasteImage(new Uint8Array(await file.arrayBuffer())));
  });

  // Dropping an image file on the Editor (SPM-27). The Editor is built once
  // and never torn down, so the listener lives as long as the window. It acts
  // only while the Editor is on screen, so the Pack view's bulk import (its
  // own listener, the mirror check) never sees an Editor drop. The drop
  // outline is the view's; the plan's handling is the controller's.
  /** The drop outline goes on whichever part of the work area is showing. */
  function setDropTarget(on: boolean): void {
    empty.classList.remove("drop-target");
    canvasHost.classList.remove("drop-target");
    if (on) (controller.session ? canvasHost : empty).classList.add("drop-target");
  }
  getCurrentWebview()
    .onDragDropEvent((event) => {
      if (!view.isConnected) return;
      const payload = event.payload;
      if (payload.type === "over" || payload.type === "enter") setDropTarget(!dialogOpen());
      else if (payload.type === "leave") setDropTarget(false);
      else if (payload.type === "drop") {
        setDropTarget(false);
        const kind = !controller.session ? "none" : controller.thumbnailOrigin ? "thumbnail" : "sticker";
        const plan = dropPlan(payload.paths, kind, controller.busy, dialogOpen());
        void controller.handleDrop(plan);
      }
    })
    .catch(() => {});

  // The view's one subscription (SPM-47): every command's notify renders
  // through this, once per command, synchronously before control returns to
  // the caller — what today's refresh() calls inside command code did.
  controller.subscribe(refresh);

  void controller.loadFonts();

  refresh();
  return view;
}

/**
 * The shell tells the Editor how to reach the other views (the saved note's
 * links). Registration only: no notify.
 */
export function setEditorNav(nav: EditorNav): void {
  editorController.setNav(nav);
}

/**
 * The Library changed: a session opened with Edit no longer replaces its
 * sticker, whose id belongs to the old Library; its save dialog says so and
 * it can still save as a new sticker. This works with the Editor never
 * shown — the controller is module state, so the notify has no subscriber
 * and no DOM is touched.
 */
export function forgetEditorOrigin(): void {
  editorController.forgetOrigin();
}

/**
 * Open the image at `path` in the Editor, as Open image would (import cap
 * dialog included): the Pack Manager's Edit and "open in editor" (SPM-3).
 * One session at a time. In order (owner decision 2026-11-21): an open
 * session asks first, while the caller's view is still showing — unsaved
 * changes, or the gone-origin question for a clean one (owner decision
 * 2026-11-23); then `showEditor` switches to the Editor either way (the
 * canvas must be on screen to measure itself); then, unless the user kept
 * editing, the file opens. `origin` is the sticker it is (Edit): saving then
 * offers to replace it (owner decision 2026-11-22). The view is built lazily
 * here — for the session-start handler, not for the hook, which is module
 * state and works before the Editor has ever been shown.
 */
export function openFileInEditor(path: string, showEditor: () => void, origin?: StickerOrigin): Promise<void> {
  renderEditor();
  return editorController.openFile(path, showEditor, origin);
}

/**
 * Open the image at `path` in the Editor's Thumbnail mode (SPM-12): the
 * pack view's thumbnail slot sends a new image or a copy of a pack sticker.
 * Saving the session replaces the pack's thumbnail. One session at a time:
 * an open session is asked its questions first, as Open image asks them
 * (unsaved changes, or the gone-origin question for a clean sticker session
 * whose origin is gone). The thumbnail session itself never gets the
 * gone-origin question: a thumbnail is not an origin sticker (deliberate;
 * SPEC §6's warning is about stickers).
 */
export function openThumbnailFileInEditor(path: string, showEditor: () => void, origin: ThumbnailOrigin): Promise<void> {
  renderEditor();
  return editorController.openThumbnailFile(path, showEditor, origin);
}

/** The unsaved-changes question, worded for both Close and opening another image. */
export function confirmDiscard(): Promise<boolean> {
  return confirmChoice(
    "Unsaved changes",
    [el("p", {}, "The editor has unsaved changes. Do you want to discard these or continue editing?")],
    { actionLabel: "Discard", keepLabel: "Keep editing", danger: true },
  );
}

/**
 * The clean-session close question when the origin sticker is gone (owner
 * decision 2026-11-23, CMT-291; the copy is owner-vetoable at the re-test
 * and lives here, in one place): closing discards this copy of the image.
 */
export function confirmCloseOriginGone(): Promise<boolean> {
  return confirmChoice(
    "Sticker no longer exists",
    [el("p", {}, "The sticker this session was editing is no longer in the Library. Closing the editor discards this copy of the image.")],
    { actionLabel: "Close anyway", keepLabel: "Keep editing", danger: true },
  );
}

/** The model's first Remove background asks before its one-time download (ADR-0006); Cancel is the safe choice. */
export function confirmModelDownload(sizeBytes: number): Promise<boolean> {
  return confirmChoice(
    "Download the background removal model?",
    [
      el("p", {}, `Background removal needs a one-time download of its model (${megabytes(sizeBytes)}).`),
      el("p", {}, "After that it works offline. You can cancel the download while it runs."),
    ],
    { actionLabel: "Download", keepLabel: "Cancel" },
  );
}

/**
 * Even WEBP is too large (owner decision 2026-11-22, the owner's copy):
 * "Maybe I can fix it", the default, returns to the Editor; "Nah fuck it"
 * closes the Editor at once, unsaved changes and all. Resolves true for that.
 */
export function confirmGiveUp(text: string): Promise<boolean> {
  return confirmChoice(EXHAUSTED_TITLE, [el("p", {}, text)], {
    actionLabel: "Nah fuck it",
    keepLabel: "Maybe I can fix it",
    danger: true,
    keepFirst: true, // the owner's order (2026-11-22), unlike the other dialogs
  });
}

/** Ctrl+S (Cmd+S): Save. */
function isSaveShortcut(e: KeyboardEvent): boolean {
  return (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "s";
}

/** A PNG over the size cap (owner decision 2026-11-21): offer WEBP; Cancel, the safe choice, keeps the dialog. */
export function confirmWebp(body: readonly string[]): Promise<boolean> {
  return confirmChoice("Too large as PNG", body.map((line) => el("p", {}, line)), {
    actionLabel: "Save as WEBP",
    keepLabel: "Cancel",
  });
}

/** The import cap question (SPEC §6); Cancel, the safe choice, aborts the import. */
export function confirmScaleToFit(info: ImageInfo): Promise<boolean> {
  const side = `${IMPORT_MAX_SIDE}×${IMPORT_MAX_SIDE}`;
  return confirmChoice(
    "Image too large",
    [
      el("p", {}, `This image is ${info.width}×${info.height}, larger than ${side}.`),
      el(
        "p",
        {},
        `Scale it to fit within ${side}? The longest side becomes ${IMPORT_MAX_SIDE} and the aspect ratio is kept.`,
      ),
    ],
    { actionLabel: "Scale to fit", keepLabel: "Cancel" },
  );
}

function button(label: string, onClick: () => void, variant?: "primary" | "danger"): HTMLButtonElement {
  return el("button", { class: variant ?? "secondary", onclick: onClick }, label) as HTMLButtonElement;
}
