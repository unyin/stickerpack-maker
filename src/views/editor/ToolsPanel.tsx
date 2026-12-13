// The Editor's left tools panel (S09, SPM-49): the four category tabs and the
// Select, Paint and Effects sections. The Text section is TextControls.tsx
// (S11, SPM-51). The effect tools' settings are React too now (SPM-56,
// ./EffectControls), so the panel's only ImperativeNode hosts are the colour
// rows' eyedroppers.
//
// The panel is a tab set (SPEC §6 Layout, SPM-15 D2): browser-style leaves on
// its own top edge, the active one merging into the body. One category is
// visible at a time; Select is the default. The four text leaves total wider
// than the 192px panel and OVERHANG its right edge over the canvas, the
// owner-accepted state until the labels become icons (owner decision
// 2026-11-25; editor.css carries the same note). The active tab is controller
// state (SPM-47): a tab click, setTool or opening text editing writes it, and
// this panel only renders it, so a remount lands on the same tab.
//
// SPM-56 moved the panel's controls onto shadcn components in the T1 style
// (SPEC §2): the leaves are the Button `leaf` variant, the tool and action
// buttons the outline one, the fields Input, the Feather checkbox Checkbox.
// The panel's own layout — the 192px column, the tab leaves' shape, the
// section boxes and the full-width button lists — stays in editor.css.
import { memo, useLayoutEffect, useRef, type ReactNode, type Ref } from "react";
import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import { Input } from "../../components/ui/input";
import { cancelBackgroundDownload } from "../../editor/api";
import { editorController as controller, type ToolsPanelTab } from "../../editor/app/editor-controller";
import { Tip } from "../../components/Tip";
import { backgroundTarget } from "../../editor/model/background";
import { BRUSH_SIZE, brushSizeProblem } from "../../editor/model/brush";
import { TOLERANCE, toleranceProblem } from "../../editor/model/wand";
import type { ShortcutAction } from "../../editor/model/shortcuts";
import type { CanvasTool } from "../../editor/model/tools";
import type { EffectControls } from "../../editor/view/effect-controls";
import { cutBlocker } from "../../editor/view/geometry";
import { primaryShortcutLabel } from "../../platform";
import { blockedTitle, toolTitle } from "./titles";
import { EffectActions, EffectSettings, WarpSettings, effectTargetView } from "./EffectControls";
import { TabLabel } from "./TabLabel";
import { TextControls } from "./TextControls";
import { enteredOf, scrollStepOf, useControllerVersion, useNativeChange } from "./store";
import { useToolsBodyScroll } from "./use-tools-body-scroll";
import { useWheelStep } from "./use-wheel-step";

const TABS: readonly ToolsPanelTab[] = ["select", "paint", "effects", "text"];
const TAB_LABELS: Record<ToolsPanelTab, string> = { select: "Select", paint: "Paint", effects: "Effects", text: "Text" };
const TAB_TITLES: Record<ToolsPanelTab, string> = {
  select: "Select — Move and select layers, cut and paste",
  paint: "Paint — Erase, restore and warp pixels, and remove the background",
  effects: "Effects — Outline or glow the selected layer",
  text: toolTitle("Text", "text-tab", "Add and style text layers"),
};

const cutStem = `Cut (${primaryShortcutLabel("cut")})`;
const cutTitle = `${cutStem} — Move the selected pixels into a new floating layer at the same spot`;
const pasteTitle = `Paste (${primaryShortcutLabel("paste")}) — Paste an image from the clipboard as a new layer`;
const removeBackgroundStem = "Remove background";
const removeBackgroundTitle =
  `${removeBackgroundStem} — Make the background of the selected image layer (or the base image) transparent; works offline after a one-time model download`;
// The brush size's, tolerance's and feather's Name stems, shared by each aria-label and tooltip.
const brushStem = "Brush";
const toleranceStem = "Tolerance";
const featherStem = "Feather";

/** One canvas tool button: pressed from `tool`, disabled while busy (SPM-8: with or without a session). */
function ToolButton({ tool, name, action, description }: { tool: CanvasTool; name: string; action: ShortcutAction; description: string }) {
  return (
    <Tip text={toolTitle(name, action, description)}>
      <Button
        variant="outline"
        size="sm"
        aria-pressed={controller.tool === tool}
        disabled={controller.busy}
        onClick={() => controller.setTool(tool)}
      >
        {name}
      </Button>
    </Tip>
  );
}

/** One category's section: a tabpanel wired to its leaf, hidden unless it is the active tab. */
function Section({ name, title, children, ref }: { name: ToolsPanelTab; title: string; children: ReactNode; ref?: Ref<HTMLElement> }) {
  return (
    <section
      ref={ref}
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

export const ToolsPanel = memo(function ToolsPanel({ effectControls }: { effectControls: EffectControls }) {
  useControllerVersion();
  const bodyScroll = useToolsBodyScroll(controller.leftTab);
  const textSection = useRef<HTMLElement>(null);
  const toleranceInput = useRef<HTMLInputElement>(null);
  const brushInput = useRef<HTMLInputElement>(null);
  const featherBox = useRef<HTMLElement>(null);
  useWheelStep(toleranceInput, () => controller.tolerance);
  useWheelStep(brushInput, () => controller.brushSize);
  useNativeChange(toleranceInput, (input, event) => {
    const value = enteredOf(input.value); // empty is refused, not 0 (0 is a valid tolerance and must be typed)
    const problem = toleranceProblem(value);
    if (problem) {
      controller.say(problem);
      input.value = String(controller.tolerance);
      return;
    }
    controller.setTolerance(value); // a valid tolerance replaces an earlier complaint, as any command does
    if (!scrollStepOf(event)) input.blur(); // a scrolled step keeps focus (SPM-118)
  });
  useNativeChange(brushInput, (input, event) => {
    const size = enteredOf(input.value);
    const problem = brushSizeProblem(size);
    if (problem) {
      controller.say(problem);
      input.value = String(controller.brushSize);
      return;
    }
    controller.setBrushSize(size); // a valid size replaces an earlier complaint, as any command does
    if (!scrollStepOf(event)) input.blur(); // a scrolled step keeps focus (SPM-118)
  });

  const session = controller.session;
  const busy = controller.busy;
  const leftTab = controller.leftTab;
  const doc = session?.doc ?? null;
  const cutReason = session && doc ? cutBlocker(doc, session.selection, session.region) : null;
  // Background removal (SPM-7); the brushes say why on a press instead.
  const bgTarget = session && doc ? backgroundTarget(doc, session.selection) : null;
  const removeReason = bgTarget && "reason" in bgTarget ? bgTarget.reason : null;
  // One target view for the whole panel: every effect block below reads this
  // render's instead of recomputing the same pure view of the controller.
  const effectView = effectTargetView();

  // The old refresh()'s post-render sync, what is left of it: a wand drag's
  // tolerance (applied under the same focus guard as before — typed text wins
  // while the field has focus — then dropped, a silent consume of a pending
  // value rather than a command) and the live effect preview.
  useLayoutEffect(() => {
    if (!controller.session) return;
    if (controller.toleranceValue !== null) {
      const input = toleranceInput.current;
      if (input && document.activeElement !== input) input.value = String(controller.toleranceValue);
      controller.toleranceValue = null;
    }
    controller.preview.request(controller.previewRequest());
  });

  return (
    <aside className="editor-tools" aria-label="Tools" hidden={session === null}>
      <div className="editor-tabrow" role="tablist" aria-label="Tool categories">
        {TABS.map((name) => (
          <Tip key={name} text={TAB_TITLES[name]}>
            <Button
              variant="leaf"
              size="xs"
              className="editor-tool-tab"
              type="button"
              role="tab"
              id={`editor-tool-tab-${name}`}
              aria-selected={leftTab === name}
              aria-controls={`editor-tool-panel-${name}`}
              onClick={() => controller.surfaceLeftTab(name)}
            >
              <TabLabel text={TAB_LABELS[name]} />
            </Button>
          </Tip>
        ))}
      </div>
      <div className="editor-tools-body" ref={bodyScroll}>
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
          <label className="editor-field editor-field-indent editor-field-nowrap">
            {"Tolerance "}
            {/* Uncontrolled: only the layout effect writes a wand drag's value, under the focus guard. */}
            <Tip
              text={`${toleranceStem} — How far each colour channel may drift from the clicked sample, in percent (${TOLERANCE.min}–${TOLERANCE.max})`}
            >
              <Input
                ref={toleranceInput}
                className="editor-side-input"
                type="number"
                min={String(TOLERANCE.min)}
                max={String(TOLERANCE.max)}
                step="1"
                defaultValue={String(controller.tolerance)}
                aria-label={toleranceStem}
                disabled={busy}
              />
            </Tip>
            {" %"}
          </label>
          {/* The row takes the panel's one 4px inset, like the field rows above
              it. A press on the label's text toggles the box through the
              component's own hidden input, exactly as the native checkbox did. */}
          <label className="editor-field editor-field-indent">
            <Tip text={`${featherStem} — Soften the selection's edge by half a pixel; uncheck it for hard edges`}>
              <Checkbox
                ref={featherBox}
                aria-label={featherStem}
                checked={controller.feathered}
                disabled={busy}
                onCheckedChange={(checked) => {
                  controller.setFeathered(checked);
                  // The box gives up focus, so the Editor's shortcuts work at once (as the fields do).
                  featherBox.current?.blur();
                }}
              />
            </Tip>
            {" Feather"}
          </label>
          <hr className="editor-panel-sep" />
          <div className="editor-tool-list">
            <Tip text={blockedTitle(cutStem, cutReason, cutTitle)}>
              <Button
                variant="outline"
                size="sm"
                disabled={busy || cutReason !== null}
                onClick={() => void controller.run(() => controller.cutSelection())}
              >
                Cut
              </Button>
            </Tip>
            <Tip text={pasteTitle}>
              <Button
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() => void controller.run(() => controller.pasteFromButton())}
              >
                Paste
              </Button>
            </Tip>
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
          <label className="editor-field editor-field-indent editor-field-nowrap">
            {"Brush "}
            <Tip text={`${brushStem} — The brush size in canvas px (${BRUSH_SIZE.min}–${BRUSH_SIZE.max})`}>
              <Input
                ref={brushInput}
                className="editor-side-input"
                type="number"
                min={String(BRUSH_SIZE.min)}
                max={String(BRUSH_SIZE.max)}
                step="1"
                defaultValue={String(controller.brushSize)}
                aria-label={brushStem}
                disabled={busy}
              />
            </Tip>
            {" px"}
          </label>
          <div className="editor-tool-list">
            <Tip text={blockedTitle(removeBackgroundStem, removeReason, removeBackgroundTitle)}>
              <Button
                variant="outline"
                size="sm"
                disabled={busy || removeReason !== null}
                onClick={() => void controller.run(() => controller.removeBackground())}
              >
                Remove background
              </Button>
            </Tip>
            {/* Shown only while the model downloads; stays usable while everything else waits. */}
            <Tip text="Cancel download — Stop the one-time model download; Remove background then offers to download it again">
              <Button
                variant="outline"
                size="sm"
                hidden={!controller.cancelDownloadShown}
                onClick={() => void cancelBackgroundDownload()}
              >
                Cancel download
              </Button>
            </Tip>
          </div>
          <WarpSettings controls={effectControls} view={effectView} />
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
          <EffectSettings controls={effectControls} kind="outline" view={effectView} />
          <EffectSettings controls={effectControls} kind="glow" view={effectView} />
          <EffectActions controls={effectControls} view={effectView} />
        </Section>

        {/* Text: the two text actions and the six style controls (TextControls). */}
        <Section name="text" title="Text" ref={textSection}>
          <TextControls section={textSection} />
        </Section>
      </div>
    </aside>
  );
});
