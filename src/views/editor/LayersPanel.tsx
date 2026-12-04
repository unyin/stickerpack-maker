// The Layers tab's content (S10, SPM-50): the layer list in its listbox, the
// Layer-actions cells below the box, and the hint line. Ported line by line
// from renderLayers and the layer-button lines of refresh() (editor.ts at
// 11bacb6); the three pure blocker functions are the model's own. SPM-56: the
// grid's five cells are shadcn Buttons; the list rows, the box and the grid
// itself are the app's own layout.
import { useLayoutEffect, useRef } from "react";
import { Button } from "../../components/ui/button";
import { editorController as controller, type RightTab } from "../../editor/app/editor-controller";
import { Tip } from "../../components/Tip";
import { layerIndex } from "../../editor/model/document";
import {
  cutBlocker,
  editTextBlocker,
  layerHint as layerHintText,
  mergeBlocker,
  selectedLayerSize,
  selectModeFor,
  textBlocker,
} from "../../editor/view/geometry";
import { revealRow } from "../../editor/view/reveal";
import { blockedTitle } from "./titles";

const ADD_TITLE = "Add image as layer… — Pick an image and place it on top of the canvas at its native pixel size";
const UP_STEM = "Move up";
const UP_TITLE = `${UP_STEM} — Move the selected layer up the stack`;
const DOWN_STEM = "Move down";
const DOWN_TITLE = `${DOWN_STEM} — Move the selected layer down the stack`;
const SELECT_ONE_TO_MOVE = "Select one layer to move it";
const MERGE_STEM = "Merge selected";
const MERGE_TITLE = `${MERGE_STEM} — Merge the selected layers into one`;
// Delete names its shortcut: with a selection drawn it erases pixels, with
// none it deletes the selected layers (owner decision 2026-11-24).
const DELETE_STEM = "Delete (Delete key)";

/**
 * Scroll the layers list so the selected row is in view (owner, second test,
 * 2026-11-25): the stack jumps to whichever layer is focused, so a layer added
 * past seven rows scrolls into view, and selecting an out-of-view row scrolls
 * to it. The LAST selection is the focused one (Ctrl-click appends); no
 * selection is a no-op, and a hidden tab's zero-size rects make it one too —
 * the tab-show effect runs it when Layers comes back.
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

export function LayersPanel({ rightTab }: { rightTab: RightTab }) {
  const list = useRef<HTMLOListElement>(null);
  const current = controller.session;
  const selected = current?.selection.at(-1) ?? null;
  // The list reveals the focused layer on EVERY render (no dependency filter:
  // a layer added while the tab shows must scroll into view), and again when
  // the tab is shown — while it is hidden there is no layout to scroll.
  useLayoutEffect(() => {
    if (list.current) revealSelectedLayer(list.current, selected);
  });
  // Mirrors the old afterShow hook on purpose; a no-op when the every-render effect above already revealed.
  useLayoutEffect(() => {
    if (list.current) revealSelectedLayer(list.current, selected);
  }, [rightTab]);

  const busy = controller.busy;
  let rows = null;
  let buttons = null;
  let hint = "";
  if (current) {
    const doc = current.doc;
    // The single selected layer's current size, live (CMT-152); null with no or
    // several layers selected, so nothing is appended.
    const size = selectedLayerSize(doc, current.selection);
    // Bottom-first, in the model's own bottom-to-top order: the base image is
    // the BOTTOM row of the box (nearest the action grid), each newer layer
    // stacks above it, the newest at the content's top edge. The list's CSS
    // packs the rows to the box's bottom, so a new layer fills fresh space
    // ABOVE (owner, from the test, 2026-11-25).
    rows = doc.layers.map((layer) => (
      <li
        key={layer.id}
        className={current.selection.includes(layer.id) ? "selected" : ""}
        data-layer-id={layer.id}
        onClick={(e) => current.select(layer.id, selectModeFor(e))}
      >
        <span className="editor-layer-kind">{layer.kind === "raster" ? "Image" : "Text"}</span>
        <span className="editor-layer-name">{layer.name}</span>
        {/* No muted colour here: the span lives only on the selected row, whose accent
            background drops --muted below any readable contrast (owner, from the test,
            2026-11-23); it inherits the row's full-contrast text. */}
        {size && layer.id === current.selection[0] && <span className="editor-layer-size">{size}</span>}
      </li>
    ));
    // The stack's ends and the one-layer rule are the two blockers here (SPEC §2).
    const single = current.selection.length === 1 ? current.selection[0] : null;
    const index = single ? layerIndex(doc, single) : -1;
    const atTop = index === doc.layers.length - 1;
    const mergeReason = mergeBlocker(current.selection);
    // With a selection drawn Delete erases its pixels; with none it deletes
    // the selected layers (owner decision 2026-11-24).
    const deleteReason = controller.deleteReasonOf(current);
    const deleteTitle = current.region
      ? `${DELETE_STEM} — Erase the selection's pixels`
      : `${DELETE_STEM} — Remove the selected layers`;
    buttons = (
      <>
        {/* The ellipsis marks the image picker dialog it opens (SPEC §6 Layout, D3). */}
        <Tip text={ADD_TITLE}>
          <Button
            variant="default"
            size="xs"
            className="editor-cell-add"
            disabled={busy}
            onClick={() => void controller.run(async () => { await controller.addImageAsLayer(); })}
          >
            Add image as layer…
          </Button>
        </Tip>
        <Tip text={blockedTitle(DELETE_STEM, deleteReason, deleteTitle)}>
          <Button
            variant="outline"
            size="xs"
            className="editor-cell-delete"
            disabled={busy || deleteReason !== null}
            onClick={() => controller.deletePressed()}
          >
            Delete
          </Button>
        </Tip>
        <Tip
          text={blockedTitle(
            UP_STEM,
            !single ? SELECT_ONE_TO_MOVE : atTop ? "The layer is already at the top" : null,
            UP_TITLE,
          )}
        >
          <Button
            variant="outline"
            size="xs"
            className="editor-cell-up"
            disabled={busy || !single || atTop}
            onClick={() => controller.moveSelected(+1)}
          >
            Move up
          </Button>
        </Tip>
        <Tip
          text={blockedTitle(
            DOWN_STEM,
            !single ? SELECT_ONE_TO_MOVE : index === 0 ? "The layer is already at the bottom" : null,
            DOWN_TITLE,
          )}
        >
          <Button
            variant="outline"
            size="xs"
            className="editor-cell-down"
            disabled={busy || !single || index === 0}
            onClick={() => controller.moveSelected(-1)}
          >
            Move down
          </Button>
        </Tip>
        <Tip text={blockedTitle(MERGE_STEM, mergeReason, MERGE_TITLE)}>
          <Button
            variant="outline"
            size="xs"
            className="editor-cell-merge"
            disabled={busy || mergeReason !== null}
            onClick={() => void controller.run(() => controller.mergeSelected())}
          >
            Merge selected
          </Button>
        </Tip>
      </>
    );
    // Explain disabled actions only once something is selected.
    const cutReason = cutBlocker(doc, current.selection, current.region);
    const editReason = editTextBlocker(textBlocker(controller.fonts, controller.fontsProblem), doc, current.selection);
    hint = layerHintText(doc, current.selection, current.region, {
      merge: mergeReason,
      delete: deleteReason,
      cut: cutReason,
      editText: editReason,
    });
  }
  return (
    <>
      <div className="editor-listbox editor-layers-box">
        <ol className="editor-layers-list" ref={list}>
          {rows}
        </ol>
      </div>
      <div className="editor-layer-actions" role="group" aria-label="Layer actions">
        {buttons}
      </div>
      <p className="editor-hint muted">{hint}</p>
    </>
  );
}
