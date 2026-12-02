// The text edit's view half (SPM-9, SPM-87): opening the typing overlay, keeping
// it placed as the view moves, and the guards that decide which presses and
// blurs end an open edit. These left src/views/editor.ts with the Text section
// (S11, SPM-51): the controls themselves are TextControls.tsx, which registers
// its nodes here while it is mounted. Every write is a controller command; the
// overlay is the mounted Editor's (CanvasPanel registers it on the controller).
import type { MouseEvent, RefObject } from "react";
import { editorController as controller } from "../../editor/app/editor-controller";
import { textBlocker, textOverlayPlacement, type ViewTransform } from "../../editor/view/geometry";

/** True when `target` belongs to the style cluster: a blur there parks the open edit instead of committing it. */
export function withinStyleCluster(target: EventTarget | null): boolean {
  return target instanceof Node && controller.styleCluster.some((control) => control.contains(target));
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
  const overlay = controller.textOverlay;
  const current = controller.session;
  if (!current || !overlay?.isOpen) return;
  const layer = current.doc.layers.find((l) => l.id === controller.overlayLayerId);
  overlay.place(textOverlayPlacement(v, layer?.kind === "text" ? layer : null, current.doc));
}

/** The Text tab's nodes the guards below test presses and blurs against. */
export interface TextEditNodes {
  /** The Text category's `<section>`, read when a press lands (it attaches after its children's effects). */
  readonly section: () => HTMLElement | null;
  /** Add text and Edit text: presses on them are not blank space, they end an open edit. */
  readonly actions: readonly HTMLElement[];
  /** The five style controls and the two eyedroppers. */
  readonly cluster: readonly HTMLElement[];
}

/**
 * True when a press lands anywhere in the Text category's own panel content
 * — its blank space, labels and padding included (SPM-87, owner decision
 * 2026-11-30). The two action buttons are excluded: Add text and Edit text
 * still end an open edit, as a press on any other control does.
 */
function withinTextSection(nodes: TextEditNodes, target: EventTarget | null): boolean {
  const section = nodes.section();
  return (
    target instanceof Node && section !== null && section.contains(target) && !nodes.actions.some((button) => button.contains(target))
  );
}

/**
 * The guards of the parked edit (SPM-87), live while the Text controls are
 * mounted; returns the cleanup.
 *
 * A blur into the Text tab's style controls leaves the overlay open and
 * unfocused: the edit is PARKED while the control restyles the text being
 * edited (see the overlay's `parks` handler). Parking itself rests on the
 * blur's relatedTarget naming that control, which WebView2 — the owner's
 * runtime — does by focusing a button on click; the press edge below works
 * whatever the blur reports. Two edges end the parked edit, as today's blur
 * did:
 *  - a LEFT press anywhere outside the overlay, the style cluster and the
 *    Text tab's own panel commits BEFORE the pressed element's own handlers
 *    run (the capture phase): the canvas, a tool button, a tab, another
 *    category, a layer row, the right panel — clicking elsewhere still
 *    finishes the edit, and a command that follows the press (a tool) runs
 *    on a closed edit. The cluster's own presses never commit, and a canvas
 *    colour pick is not a click elsewhere: the eyedroppers' sample restyles
 *    the pending style. A press while the overlay still holds focus commits
 *    here too, which is idempotent with the blur that follows it. Only the
 *    primary button commits through this path: a middle-button pan keeps the
 *    edit open (SPEC §6: the box follows the view while it is panned). A
 *    right-click on the canvas ends the edit through the blur; a right-click
 *    on the textarea keeps it open (owner ruling 2026-12-02).
 *  - a LEFT press INSIDE the Text tab's own panel — its blank space, the
 *    padding around a row, anything that is neither one of the five style
 *    controls and their eyedroppers nor the Add text / Edit text buttons —
 *    ends nothing (owner decision 2026-11-30, SPM-87): the press is
 *    suppressed in the capture phase with preventDefault, so it never moves
 *    focus, the textarea never blurs, and typing continues with the caret
 *    where it was. The Size and Outline label rows count as blank space
 *    too: the press is swallowed here and their labels' click activation
 *    is dropped (TextControls' label handlers), because a label press blurs
 *    the textarea to nothing BEFORE the label's click focuses its field,
 *    which committed the edit (owner check 2026-12-01). The two action
 *    buttons commit as before — Add text runs on a closed edit and starts a
 *    fresh one.
 *  - a style control handing focus to a control OUTSIDE its cluster (a
 *    button, a tab, another input) commits — the keyboard and Tab path.
 *    Focus going back into the overlay's own textarea is the exception, as
 *    it is for the press edge: Chromium reports that blur before the
 *    textarea's own focus handler runs, so the edit is still parked and the
 *    textarea outside the cluster — a click back into the text box must
 *    resume typing, not commit.
 * Focus going nowhere — an abandoned control use, like a cancelled colour
 * dialog or re-picking the font already set — leaves the edit parked and
 * open: Esc cancels it (EditorApp's keyboard ladder) and a click back into
 * the overlay resumes typing.
 */
export function bindTextEditGuards(nodes: TextEditNodes): () => void {
  controller.attachStyleCluster(nodes.cluster);
  const pointerdown = (e: PointerEvent): void => {
    if (e.button !== 0) return;
    const overlay = controller.textOverlay;
    if (!overlay?.isOpen || overlay.owns(e.target) || withinStyleCluster(e.target)) return;
    if (controller.stage?.isPicking()) return;
    if (withinTextSection(nodes, e.target)) {
      e.preventDefault(); // a blank press in the Text tab keeps the edit open
      return;
    }
    overlay.commitOpen();
  };
  const focusout = (e: FocusEvent): void => {
    const to = e.relatedTarget;
    const overlay = controller.textOverlay;
    if (!overlay?.isParked || withinStyleCluster(to) || overlay.owns(to) || to === null || to === document.body) return;
    overlay.commitOpen();
  };
  document.addEventListener("pointerdown", pointerdown, true);
  for (const control of nodes.cluster) control.addEventListener("focusout", focusout);
  return () => {
    document.removeEventListener("pointerdown", pointerdown, true);
    for (const control of nodes.cluster) control.removeEventListener("focusout", focusout);
    controller.detachStyleCluster(nodes.cluster);
  };
}

/**
 * The Size and Outline label rows' click rule: while a text edit is open their
 * caption, " px" and padding are blank space like the rest of the Text tab
 * (SPM-87, owner check 2026-12-01): bindTextEditGuards' press handler keeps the
 * text box focused, and this drops the label's own activation so the click
 * cannot pull focus into the field either. A click on the field itself goes
 * through as always. Lives here, not in TextControls.tsx, so that module
 * exports components only and Fast Refresh can hot-swap it.
 */
export const keepEditOnLabelClick = (field: RefObject<HTMLInputElement | null>) => (e: MouseEvent): void => {
  if (controller.textOverlay?.isOpen && e.target !== field.current) e.preventDefault();
};
