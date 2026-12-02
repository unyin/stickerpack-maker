// The Editor's left tools panel (S09, SPM-49): the four category tabs and the
// Select, Paint and Effects sections, ported line by line from the el() build
// they replace. The Text section is NOT ported (S11): its el()-built node is
// embedded whole, and its `hidden` follows the active tab from the layout
// effect below. EffectControls' blocks embed at their slots (that island is
// never ported); the effect-sync lines of the old refresh() run here, after
// every render, as the panel's one post-render effect.
//
// The panel is a tab set (SPEC §6 Layout, SPM-15 D2): browser-style leaves on
// its own top edge, the active one merging into the body. One category is
// visible at a time; Select is the default. The four text leaves total wider
// than the 192px panel and OVERHANG its right edge over the canvas, the
// owner-accepted state until the labels become icons (owner decision
// 2026-11-25; editor.css carries the same note). The active tab is controller
// state (SPM-47): a tab click, setTool or opening text editing writes it, and
// this panel only renders it, so a remount lands on the same tab.
import { memo, useLayoutEffect, useRef, useSyncExternalStore, type RefObject } from "react";
import { cancelBackgroundDownload } from "../../editor/api";
import { editorController as controller, type ToolsPanelTab } from "../../editor/app/editor-controller";
import { backgroundTarget } from "../../editor/model/background";
import { BRUSH_SIZE, brushSizeProblem } from "../../editor/model/brush";
import { layerIndex, type Doc } from "../../editor/model/document";
import { effectTarget, warpTarget } from "../../editor/model/effects";
import type { ShortcutAction } from "../../editor/model/shortcuts";
import { TOLERANCE, toleranceProblem } from "../../editor/model/wand";
import type { CanvasTool } from "../../editor/model/tools";
import type { EffectControls } from "../../editor/view/effect-controls";
import { cutBlocker } from "../../editor/view/geometry";
import { ImperativeNode } from "../../react/ImperativeNode";
import { blockedTitle, toolTitle } from "./titles";

const subscribe = (listener: () => void): (() => void) => controller.subscribe(listener);
const snapshot = (): number => controller.version;

const TABS: readonly ToolsPanelTab[] = ["select", "paint", "effects", "text"];
const TAB_LABELS: Record<ToolsPanelTab, string> = { select: "Select", paint: "Paint", effects: "Effects", text: "Text" };
const TAB_TITLES: Record<ToolsPanelTab, string> = {
  select: "Select — Move and select layers, cut and paste",
  paint: "Paint — Erase, restore and warp pixels, and remove the background",
  effects: "Effects — Outline or glow the selected layer",
  text: toolTitle("Text", "text-tab", "Add and style text layers"),
};

const cutStem = "Cut (Ctrl+X)";
const cutTitle = `${cutStem} — Move the selected pixels into a new floating layer at the same spot`;
const pasteTitle = "Paste (Ctrl+V) — Paste an image from the clipboard as a new layer";
const removeBackgroundStem = "Remove background";
const removeBackgroundTitle =
  `${removeBackgroundStem} — Make the background of the selected image layer (or the base image) transparent; works offline after a one-time model download`;
// The brush size's, tolerance's and feather's Name stems, shared by each aria-label and tooltip.
const brushStem = "Brush";
const toleranceStem = "Tolerance";
const featherStem = "Feather";

/**
 * A number field's commit is the native `change` event (Enter or leaving the
 * field), which React's `onChange` is not (that fires on every keystroke): the
 * listener is attached to the element itself, once.
 */
function useNativeChange(ref: RefObject<HTMLInputElement | null>, handler: (input: HTMLInputElement) => void): void {
  useLayoutEffect(() => {
    const input = ref.current!;
    const listener = (): void => handler(input);
    input.addEventListener("change", listener);
    return () => input.removeEventListener("change", listener);
    // handlers only read the controller, so the first closure is the only one needed
  }, []);
}

/** One canvas tool button: pressed from `tool`, disabled while busy (SPM-8: with or without a session). */
function ToolButton({ tool, name, action, description }: { tool: CanvasTool; name: string; action: ShortcutAction; description: string }) {
  return (
    <button
      className="secondary"
      aria-pressed={controller.tool === tool}
      disabled={controller.busy}
      title={toolTitle(name, action, description)}
      onClick={() => controller.setTool(tool)}
    >
      {name}
    </button>
  );
}

/** One category's section: a tabpanel wired to its leaf, hidden unless it is the active tab. */
function Section({ name, title, children }: { name: ToolsPanelTab; title: string; children: React.ReactNode }) {
  return (
    <section
      className="editor-tool-section"
      role="tabpanel"
      id={`editor-tool-panel-${name}`}
      aria-labelledby={`editor-tool-tab-${name}`}
      hidden={controller.leftTab !== name}
    >
      <h3 className="editor-tool-section-title">{title}</h3>
      {children}
    </section>
  );
}

/** A target layer's name, saying when it is the base image by default. */
function layerLabel(doc: Doc, id: string, selection: readonly string[]): string {
  const name = doc.layers[layerIndex(doc, id)].name;
  return selection.length === 0 ? `${name} (base image)` : name;
}

export const ToolsPanel = memo(function ToolsPanel({
  effectControls,
  textSection,
}: {
  effectControls: EffectControls;
  /** The el()-built Text section, embedded whole until S11 ports it. */
  textSection: HTMLElement;
}) {
  useSyncExternalStore(subscribe, snapshot, snapshot);
  const toleranceInput = useRef<HTMLInputElement>(null);
  const brushInput = useRef<HTMLInputElement>(null);
  useNativeChange(toleranceInput, (input) => {
    const value = Number(input.value);
    const problem = toleranceProblem(value);
    if (problem) {
      controller.say(problem);
      input.value = String(controller.tolerance);
      return;
    }
    controller.setTolerance(value); // a valid tolerance replaces an earlier complaint, as any command does
    input.blur();
  });
  useNativeChange(brushInput, (input) => {
    const size = Number(input.value);
    const problem = brushSizeProblem(size);
    if (problem) {
      controller.say(problem);
      input.value = String(controller.brushSize);
      return;
    }
    controller.setBrushSize(size); // a valid size replaces an earlier complaint, as any command does
    input.blur();
  });

  const session = controller.session;
  const busy = controller.busy;
  const leftTab = controller.leftTab;
  const doc = session?.doc ?? null;
  const cutReason = session && doc ? cutBlocker(doc, session.selection, session.region) : null;
  // Background removal (SPM-7); the brushes say why on a press instead.
  const bgTarget = session && doc ? backgroundTarget(doc, session.selection) : null;
  const removeReason = bgTarget && "reason" in bgTarget ? bgTarget.reason : null;

  // The old refresh()'s effect section, as this panel's post-render sync: the
  // same inputs in the same order, after every render. The text section's
  // `hidden` is set on the <section> itself (never on its display:contents
  // host, which would override the UA [hidden] rule).
  // The Text section's driver lines now run after this effect (EditorApp's parent layout effect runs after ToolsPanel's); they touch disjoint state, so the order is independent.
  useLayoutEffect(() => {
    textSection.hidden = controller.leftTab !== "text";
    const current = controller.session;
    // No session leaves the effect blocks' DOM in place: hide them.
    if (!current) {
      effectControls.hide();
      return;
    }
    // A wand drag's tolerance: applied under the same focus guard as before
    // (typed text wins while the field has focus), then dropped. The clear is a
    // silent consume of a pending value, not a command.
    if (controller.toleranceValue !== null) {
      const input = toleranceInput.current;
      if (input && document.activeElement !== input) input.value = String(controller.toleranceValue);
      controller.toleranceValue = null;
    }
    // Effect tools (SPM-8): the bar, the brush ring and the live preview follow the current state.
    const currentDoc = current.doc;
    const tool = controller.tool;
    const effectOn = tool === "warp" ? warpTarget(currentDoc, current.selection) : effectTarget(currentDoc, current.selection);
    const effectLayer = "id" in effectOn ? currentDoc.layers[layerIndex(currentDoc, effectOn.id)] : null;
    effectControls.update({
      tool,
      busy: controller.busy,
      targetName: "id" in effectOn ? layerLabel(currentDoc, effectOn.id, current.selection) : null,
      blocker: "blocker" in effectOn ? effectOn.blocker : null,
      // The bar's Apply says what it does on a text layer (SPM-18): Outline
      // restyles it, Glow converts it.
      textTarget: effectLayer?.kind === "text",
    });
    controller.preview.request(controller.previewRequest());
  });

  return (
    <aside className="editor-tools" aria-label="Tools" hidden={session === null}>
      <div className="editor-tabrow" role="tablist" aria-label="Tool categories">
        {TABS.map((name) => (
          <button
            key={name}
            className="editor-tool-tab"
            type="button"
            role="tab"
            id={`editor-tool-tab-${name}`}
            aria-selected={leftTab === name}
            aria-controls={`editor-tool-panel-${name}`}
            title={TAB_TITLES[name]}
            onClick={() => controller.surfaceLeftTab(name)}
          >
            {TAB_LABELS[name]}
          </button>
        ))}
      </div>
      <div className="editor-tools-body">
        {/* Select: the four selection tools, their two fields, then Cut and Paste. */}
        <Section name="select" title="Select">
          <div className="editor-tool-list">
            <ToolButton tool="move" name="Move" action="move" description="Drag layers to move them, or empty space to pan" />
            <ToolButton tool="rect" name="Rectangle" action="rect" description="Drag on the canvas to select a rectangle to cut" />
            <ToolButton
              tool="lasso"
              name="Lasso"
              action="lasso"
              description="Click to place points, drag to draw freehand; click the start point, double-click or press Enter to close (Backspace removes the last point or stroke, Esc cancels)"
            />
            <ToolButton
              tool="wand"
              name="Wand"
              action="wand"
              description="Click to select the colour-similar pixels of the selected image layer (or the base image); drag to set the tolerance; Shift adds a region, Alt removes one"
            />
          </div>
          <label className="editor-field editor-field-indent">
            {"Tolerance "}
            {/* Uncontrolled: only the layout effect writes a wand drag's value, under the focus guard. */}
            <input
              ref={toleranceInput}
              className="editor-side-input"
              type="number"
              min={String(TOLERANCE.min)}
              max={String(TOLERANCE.max)}
              step="1"
              defaultValue={String(controller.tolerance)}
              aria-label={toleranceStem}
              title={`${toleranceStem} — How far each colour channel may drift from the clicked sample, in percent (${TOLERANCE.min}–${TOLERANCE.max})`}
              disabled={busy}
            />
            {" %"}
          </label>
          {/* The checkbox's own 4px UA inset is the row convention's source: every
              field row takes the same 4px, so they share one left inset. */}
          <label className="editor-field">
            <input
              type="checkbox"
              aria-label={featherStem}
              title={`${featherStem} — Soften the selection's edge by half a pixel; uncheck it for hard edges`}
              checked={controller.feathered}
              disabled={busy}
              onChange={(e) => {
                controller.setFeathered(e.currentTarget.checked);
                e.currentTarget.blur();
              }}
            />
            {" Feather"}
          </label>
          <hr className="editor-panel-sep" />
          <div className="editor-tool-list">
            <button
              className="secondary"
              disabled={busy || cutReason !== null}
              title={blockedTitle(cutStem, cutReason, cutTitle)}
              onClick={() => void controller.run(() => controller.cutSelection())}
            >
              Cut
            </button>
            <button
              className="secondary"
              disabled={busy}
              title={pasteTitle}
              onClick={() => void controller.run(() => controller.pasteFromButton())}
            >
              Paste
            </button>
          </div>
        </Section>

        {/* Paint: the refine brushes with their size, background removal (it stays
            with its brushes, owner decision 2026-11-25), and Warp's settings. */}
        <Section name="paint" title="Paint">
          <div className="editor-tool-list">
            <ToolButton
              tool="erase"
              name="Erase"
              action="erase"
              description="Paint on the selected image layer (or the base image) to make it transparent"
            />
            <ToolButton
              tool="restore"
              name="Restore"
              action="restore"
              description="Paint on the selected image layer (or the base image) to bring back what was removed or erased"
            />
            <ToolButton
              tool="warp"
              name="Warp"
              action="warp"
              description="Enlarge parts of the selected layer (or the base image) with a bulge brush"
            />
          </div>
          <label className="editor-field editor-field-indent">
            {"Brush "}
            <input
              ref={brushInput}
              className="editor-side-input"
              type="number"
              min={String(BRUSH_SIZE.min)}
              max={String(BRUSH_SIZE.max)}
              step="1"
              defaultValue={String(controller.brushSize)}
              aria-label={brushStem}
              title={`${brushStem} — The brush size in canvas px (${BRUSH_SIZE.min}–${BRUSH_SIZE.max})`}
              disabled={busy}
            />
            {" px"}
          </label>
          <div className="editor-tool-list">
            <button
              className="secondary"
              disabled={busy || removeReason !== null}
              title={blockedTitle(removeBackgroundStem, removeReason, removeBackgroundTitle)}
              onClick={() => void controller.run(() => controller.removeBackground())}
            >
              Remove background
            </button>
            {/* Shown only while the model downloads; stays usable while everything else waits. */}
            <button className="secondary" hidden={!controller.cancelDownloadShown} onClick={() => void cancelBackgroundDownload()}>
              Cancel download
            </button>
          </div>
          <ImperativeNode node={effectControls.warpBlock} />
        </Section>

        {/* Effects: the two effect tools, each one's settings beneath, then the
            Apply/Cancel pair centred in the panel (owner revision r3). */}
        <Section name="effects" title="Effects">
          <div className="editor-tool-list">
            <ToolButton
              tool="outline"
              name="Outline"
              action="outline"
              description="Outline the selected layer (or the base image): preview, then Apply"
            />
            <ToolButton
              tool="glow"
              name="Glow"
              action="glow"
              description="Give the selected layer (or the base image) a fuzzy glow: preview, then Apply"
            />
          </div>
          <ImperativeNode node={effectControls.outlineBlock} />
          <ImperativeNode node={effectControls.glowBlock} />
          <ImperativeNode node={effectControls.actions} />
        </Section>

        {/* Text: the el()-built section, embedded whole until S11. */}
        <ImperativeNode node={textSection} />
      </div>
    </aside>
  );
});
