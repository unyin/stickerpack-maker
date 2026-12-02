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
// keeps the el() DOM build and the handlers that own DOM (the tab sets, the
// text controls).
//
// S08 (SPM-48) mounts the Editor as a React root (src/views/editor/): the
// canvas half, the message row, the empty state, the keyboard ladder and the
// drag-drop registration are React's now. This file is the lazy builder of the
// not-yet-ported el() pieces (the Text section, the layers panel),
// which EditorApp embeds through ImperativeNode and keeps current from its
// interim driver (`refresh()` below, run on every controller version).
//
// S09 (SPM-49) ports the toolbar, the tools panel and the status strip to JSX
// (src/views/editor/Toolbar.tsx, ToolsPanel.tsx, StatusStrip.tsx); the Text
// section and EffectControls stay here and are embedded by ToolsPanel.
import "../editor/editor.css";
import { IMPORT_MAX_SIDE, type ImageInfo } from "../editor/api";
import { editorController, type EditorNav } from "../editor/app/editor-controller";
import { TEXT_FONT_SIZE, TEXT_OUTLINE_WIDTH } from "../editor/model/constraints";
import { layerIndex, textStyleOf } from "../editor/model/document";
import type { EditorSession } from "../editor/model/session";
import { isHexColor, fontSizeProblem, outlineWidthProblem, DEFAULT_OUTLINE_COLOR, type NextStyle } from "../editor/model/text";
import { EXHAUSTED_TITLE } from "../editor/save";
import { megabytes } from "../editor/view/download-text";
import { actionList, renderActionList, revealCurrentAction } from "../editor/view/actions-list";
import { EffectControls } from "../editor/view/effect-controls";
import { EYEDROPPER_STEM, EYEDROPPER_TITLE, eyedropperButton } from "../editor/view/eyedropper";
import { FontPicker } from "../editor/view/font-picker";
import {
  cutBlocker,
  editTextBlocker,
  fontChoices,
  layerHint as layerHintText,
  mergeBlocker,
  selectedLayerSize,
  selectModeFor,
  textBlocker,
  textOverlayPlacement,
  type ViewTransform,
} from "../editor/view/geometry";
import { revealRow } from "../editor/view/reveal";
import { confirmChoice } from "../dialog";
import { el } from "../ui";
import { blockedTitle } from "./editor/titles";
import type { StickerOrigin } from "../shared/sticker-origin";
import type { ThumbnailOrigin } from "../shared/thumbnail-origin";

let parts: EditorParts | null = null;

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
 * The still-el() pieces of the Editor, built once and cached: the Text
 * section (S11 ports it), the right panel (S10), EffectControls (an island
 * the React ToolsPanel embeds the blocks of), and the interim driver that
 * keeps the el() pieces current between controller notifies.
 */
export interface EditorParts {
  /** The Text tab's section, embedded whole in the tools panel until S11. */
  readonly textSection: HTMLElement;
  /** The effect tools' settings island: one instance per app run, so a remount keeps the typed values. */
  readonly effectControls: EffectControls;
  readonly layersPanel: HTMLElement;
  /** The surviving sections of the old refresh(): EditorApp runs it on every controller version. */
  refresh(): void;
}

/**
 * The lazy builder of the Editor's el() pieces; built once and reused so the
 * panels (and the settings they hold) survive tab switches. No mount side
 * effect, and the hook layer below works before it ever runs: the Editor
 * itself mounts as `EditorApp`, which calls this. Opening a file calls it too,
 * while the Pack Manager is showing, so the commands have the effect settings
 * they read.
 */
export function renderEditor(): EditorParts {
  parts ??= buildEditor();
  return parts;
}

function buildEditor(): EditorParts {
  // The Editor's one state bridge (SPM-47): every field and command below
  // lives there, so the view only renders what it says and calls its methods.
  const controller = editorController;

  const layersList = el("ol", { class: "editor-layers-list" });
  const layerHint = el("p", { class: "editor-hint muted" });

  // The ellipsis marks the image picker dialog it opens (SPEC §6 Layout, D3).
  const addButton = button("Add image as layer…", () => controller.run(async () => { await controller.addImageAsLayer(); }), "primary");
  addButton.title = "Add image as layer… — Pick an image and place it on top of the canvas at its native pixel size";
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
  styleClusterNodes = styleCluster; // editText's `parks` test, which lives at module level
  /**
   * The control's focus after a committed style change: back to the open text
   * overlay, so typing continues (SPM-87); with no edit open the control gives
   * up focus, so the editor's shortcuts (Ctrl+Z, Delete, Esc, Ctrl+V) work at
   * once. Typing in the size input is not hijacked: it commits only on Enter
   * or when focus leaves.
   */
  function afterStyleChange(control: HTMLElement): void {
    const overlay = controller.textOverlay;
    if (overlay?.isOpen) overlay.refocus();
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
  const addTextStem = "Add text";
  const addTextTitle =
    `${addTextStem} — Type a new text layer in the chosen font, size and colour (Enter to finish, Shift+Enter for a new line)`;
  const editTextStem = "Edit text";
  const editTextTitle = `${editTextStem} — Edit the selected text layer's text (or double-click it)`;

  const upStem = "Move up";
  const upTitle = `${upStem} — Move the selected layer up the stack`;
  const downStem = "Move down";
  const downTitle = `${downStem} — Move the selected layer down the stack`;
  upButton.title = upTitle;
  downButton.title = downTitle;
  // ---- The tab set (SPEC §6 Layout, SPM-15) ----
  //
  // Shared by both side panels until S10 ports the right one; the left tools
  // panel is ToolsPanel's now (S09), which renders its tabs straight from the
  // controller's `leftTab`. The right panel's tab click, setTool-style writes
  // and refresh()'s show() once per write work as before.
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

  // Text: the two text actions and the six style controls. The two colour
  // rows gain small visible captions because an unlabelled swatch is
  // ambiguous once it leaves a labelled toolbar row; inputs, aria-labels and
  // titles are the app's own.
  // A one-off section carrying the five attributes the tab set's builder gave
  // it; ToolsPanel embeds it whole and toggles its `hidden` from the active tab.
  const textSection = el(
    "section",
    {
      class: "editor-tool-section",
      role: "tabpanel",
      id: "editor-tool-panel-text",
      "aria-labelledby": "editor-tool-tab-text",
      hidden: true,
    },
    el("h3", { class: "editor-tool-section-title" }, "Text"),
    el("div", { class: "editor-tool-list" }, textButton, editTextButton),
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
  // The Size and Outline rows are <label>s, and a label's click focuses its
  // field. While a text edit is open their caption, " px" and padding are
  // blank space like the rest of the Text tab (SPM-87, owner check
  // 2026-12-01): the press handler below keeps the text box focused, and this
  // drops the label's own activation so the click cannot pull focus into the
  // field either. A click on the field itself goes through as always.
  for (const field of [fontSizeInput, outlineWidthInput]) {
    field.closest("label")?.addEventListener("click", (e) => {
      if (controller.textOverlay?.isOpen && e.target !== field) e.preventDefault();
    });
  }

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
  //    where it was. The Size and Outline label rows count as blank space
  //    too: the press is swallowed here and their labels' click activation
  //    is dropped (see the rows), because a label press blurs the textarea to
  //    nothing BEFORE the label's click focuses its field, which committed
  //    the edit (owner check 2026-12-01). The two action buttons commit as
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
      const overlay = controller.textOverlay;
      if (!overlay?.isOpen || overlay.owns(e.target) || withinStyleCluster(e.target)) return;
      if (controller.stage?.isPicking()) return;
      if (withinTextSection(e.target)) {
        e.preventDefault(); // a blank press in the Text tab keeps the edit open
        return;
      }
      overlay.commitOpen();
    },
    true,
  );
  for (const control of styleCluster) {
    control.addEventListener("focusout", (e) => {
      const to = e.relatedTarget;
      const overlay = controller.textOverlay;
      if (!overlay?.isParked || withinStyleCluster(to) || overlay.owns(to) || to === null || to === document.body) return;
      overlay.commitOpen();
    });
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

  // What this DOM last showed each tab set from, so a tab write shows its tab
  // once and a pass without a write shows nothing (SPM-47 step 5).
  let rightShows = 0;

  /**
   * The interim driver (S08): the surviving sections of the old render pass,
   * run by EditorApp's layout effect on every controller version. The message
   * row, the empty state, the workspace's visibility, the zoom label, the
   * stage setters (S08) and the toolbar, tools panel and status strip (S09)
   * are React's now; what is left drives the still-el() right panel and Text
   * section, which React never re-diffs.
   */
  function refresh(): void {
    // The controller's state this pass renders, read once (it cannot change
    // under a synchronous pass).
    const current = controller.session;
    const busy = controller.busy;
    const constraints = controller.constraints;
    const fonts = controller.fonts;
    const fontsProblem = controller.fontsProblem;
    const emoji = controller.emoji;
    // The right panel: Layers, Actions and Emoji all describe a session.
    layersPanel.hidden = current === null;
    if (!current) {
      layersList.replaceChildren();
      actionsList.replaceChildren();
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
    const single = current.selection.length === 1 ? current.selection[0] : null;
    const index = single ? layerIndex(doc, single) : -1;
    const blocker = mergeBlocker(current.selection);
    // With a selection drawn Delete erases its pixels; with none it deletes
    // the selected layers (owner decision 2026-11-24).
    const deleteReason = controller.deleteReasonOf(current);
    addButton.disabled = busy;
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
    if (controller.editStyle) controller.textOverlay?.restyle(controller.editStyle);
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
  }

  void controller.loadFonts();

  return { textSection, effectControls, layersPanel, refresh };
}

/**
 * The Text tab's style controls and their eyedroppers, set by `renderEditor()`'s
 * lazy build (SPM-87). `withinStyleCluster` and `editText` read it; it moves out
 * with the Text tab in S11.
 */
let styleClusterNodes: readonly HTMLElement[] = [];

/** True when `target` belongs to the style cluster: a blur there parks the open edit instead of committing it. */
function withinStyleCluster(target: EventTarget | null): boolean {
  return target instanceof Node && styleClusterNodes.some((control) => control.contains(target));
}

/**
 * Open the text overlay: for a new text layer (`id` null) centred on the
 * canvas in the chosen style, or over an existing text layer to edit it.
 * Committing renders the text in Rust and applies ONE undo step, the style
 * changes made during the edit included; blank text creates or changes
 * nothing (decision: delete a text layer with Delete instead). The overlay
 * is the mounted Editor's (CanvasPanel registers it on the controller), so it
 * opens here; every write it makes is a controller command, the open's own
 * state included (beginTextEdit, SPM-87).
 */
export function editText(id: string | null): void {
  const controller = editorController;
  const overlay = controller.textOverlay;
  const current = controller.session;
  const stage = controller.stage;
  if (!overlay || !current || !stage || controller.busy || textBlocker(controller.fonts, controller.fontsProblem)) return;
  const layer = id === null ? null : current.doc.layers.find((l) => l.id === id);
  if (layer && layer.kind !== "text") return;
  // Move, the Text tab, the layer selected and the pending edit style:
  // one command, one render (SPM-87).
  if (!controller.beginTextEdit(id)) return;
  const style = controller.editStyle;
  if (!style) return;
  if (layer) stage.setEditing(layer.id);
  const placement = textOverlayPlacement(stage.view(), layer ?? null, current.doc);
  overlay.open(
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
export function placeTextOverlay(v: ViewTransform): void {
  const controller = editorController;
  const overlay = controller.textOverlay;
  const current = controller.session;
  if (!current || !overlay?.isOpen) return;
  const layer = current.doc.layers.find((l) => l.id === controller.overlayLayerId);
  overlay.place(textOverlayPlacement(v, layer?.kind === "text" ? layer : null, current.doc));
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
 * here — for the effect-settings port the commands read, not for the hook,
 * which is module state and works before the Editor has ever been shown.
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

/** Ctrl+S (Cmd+S): Save. EditorApp's keyboard ladder is its caller. */
export function isSaveShortcut(e: KeyboardEvent): boolean {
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
