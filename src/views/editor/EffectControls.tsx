// The effect tools' settings as React (SPM-56): Outline's and Glow's blocks
// with the Apply/Cancel pair, and Warp's brush block, mounted by ToolsPanel in
// their categories (Outline and Glow under Effects, Warp under Paint). The
// values live in the EffectControls island (src/editor/view/effect-controls.ts),
// whose handlers this panel calls; one instance per app run keeps them across a
// tab switch. Every control here is a shadcn component or a kept native one
// (the colour swatch — SPEC §2); the eyedropper stays the
// imperative button of eyedropper.ts, mounted through the ImperativeNode
// bridge, as TextControls does.
import { useLayoutEffect, useRef, type ReactNode } from "react";
import { Button } from "../../components/ui/button";
import { ColorSwatch } from "../../components/ui/color-swatch";
import { Input } from "../../components/ui/input";
import { Slider } from "../../components/ui/slider";
import { editorController as controller } from "../../editor/app/editor-controller";
import { Tip } from "../../components/Tip";
import {
  GLOW_OPACITY,
  GLOW_RADIUS,
  GLOW_SOFTNESS,
  OUTLINE_WIDTH,
  effectKindOf,
  effectTarget,
  typedSliderValue,
  warpTarget,
  type Range,
} from "../../editor/model/effects";
import { layerIndex, type Doc } from "../../editor/model/document";
import { isHexColor } from "../../editor/model/text";
import { WARP_RADIUS, WARP_STRENGTH } from "../../editor/model/warp";
import type { EffectControls } from "../../editor/view/effect-controls";
import { eyedropperButton } from "../../editor/view/eyedropper";
import { clamp, createWheelStepper } from "../../editor/view/wheel-steps";
import { ImperativeNode } from "../../react/ImperativeNode";

/**
 * What the effect tools show about their target (SPEC §6): the layer the active
 * tool works on, or the blocker. Computed once per ToolsPanel render (the
 * component that mounts every block below) and passed down.
 */
export interface EffectTargetView {
  /** The active effect tool, or null when neither Outline, Glow nor Warp is active. */
  readonly kind: "outline" | "glow" | "warp" | null;
  readonly busy: boolean;
  /** The layer the tool works on, as the user knows it. */
  readonly targetName: string | null;
  /** Why the tool cannot work now (several layers selected, text for warp), or null. */
  readonly blocker: string | null;
  /** True when the target is a text layer: Outline restyles it in place, Glow converts it (SPM-18). */
  readonly textTarget: boolean;
}

/** A target layer's name, saying when it is the base image by default. */
function layerLabel(doc: Doc, id: string, selection: readonly string[]): string {
  const name = doc.layers[layerIndex(doc, id)].name;
  return selection.length === 0 ? `${name} (base image)` : name;
}

/** The one target view a render of ToolsPanel reads; a pure read of the controller. */
export function effectTargetView(): EffectTargetView {
  const session = controller.session;
  const tool = controller.tool;
  const kind = tool === "warp" ? "warp" : effectKindOf(tool);
  const busy = controller.busy;
  if (!session || kind === null) return { kind, busy, targetName: null, blocker: null, textTarget: false };
  const doc = session.doc;
  const on = kind === "warp" ? warpTarget(doc, session.selection) : effectTarget(doc, session.selection);
  const layer = "id" in on ? doc.layers[layerIndex(doc, on.id)] : null;
  return {
    kind,
    busy,
    targetName: "id" in on ? layerLabel(doc, on.id, session.selection) : null,
    blocker: "blocker" in on ? on.blocker : null,
    // The pair's Apply says what it does on a text layer (SPM-18): Outline restyles it, Glow converts it.
    textTarget: layer?.kind === "text",
  };
}

/**
 * A whole-number slider with its value in an editable field beside it (owner
 * decision 2026-11-23): dragging, the mousewheel or trackpad over the row (hover
 * suffices, whole steps per wheel-steps.ts, up increases) and typing all set the same value. A
 * typed number commits on Enter or blur, clamped into the range; invalid or
 * empty reverts; Esc reverts and blurs; nothing reverts while typing. The row's
 * own wheel listener is native and non-passive, so the value steps instead of
 * anything scrolling.
 */
function SliderRow({
  label,
  description,
  range,
  unit,
  value,
  disabled,
  onChange,
}: {
  label: string;
  description: string;
  range: Range;
  unit: string;
  value: number;
  disabled: boolean;
  onChange: (value: number) => void;
}) {
  const row = useRef<HTMLLabelElement>(null);
  const slider = useRef<HTMLInputElement>(null);
  const disabledRef = useRef(disabled);
  useLayoutEffect(() => {
    disabledRef.current = disabled;
  }, [disabled]);
  const field = useRef<HTMLInputElement>(null);
  // The setting's value as this row last read or wrote it: a wheel burst and
  // the blur an Enter already committed step from it, never from a stale render.
  const latest = useRef(value);
  latest.current = value;
  const change = useRef(onChange);
  change.current = onChange;
  const setValue = (next: number): void => {
    latest.current = next;
    // The box shows it even while focused (SPM-118): a scroll or a drag that
    // lands while the box is focused must not leave stale text for the blur to commit.
    if (field.current) field.current.value = String(next);
    change.current(next);
  };

  // A re-render never clobbers what is being typed (as the font size field does); a drag or scroll writes the box itself, in setValue.
  useLayoutEffect(() => {
    if (field.current && document.activeElement !== field.current) field.current.value = String(latest.current);
  }, [value]);

  // Back to the setting's value, even while the field holds focus: the blur
  // that follows must find nothing left to commit.
  const revert = (): void => {
    if (field.current) field.current.value = String(latest.current);
  };
  const commit = (): void => {
    const entered = typedSliderValue(field.current?.value ?? "", range);
    if (entered === null || entered === latest.current) {
      revert(); // invalid, empty or unchanged: back to the setting's value
      return;
    }
    setValue(entered); // writes the clamped value into the box too
  };

  // The wheel rides on the whole row, registered once (label, track, box and
  // the gaps between them all belong to it): EVERY wheel event over it is
  // swallowed so nothing scrolls the panel, a step or not, at a range limit or
  // not, even while the slider is disabled (busy: SPEC §2, same hover, no
  // effect). Steps follow wheel-steps.ts (SPM-118).
  useLayoutEffect(() => {
    const element = row.current!;
    const stepper = createWheelStepper();
    const wheel = (event: WheelEvent): void => {
      event.preventDefault();
      if (disabledRef.current) return;
      const steps = stepper.step(event);
      if (steps === 0) return;
      // Valid typed text in the box is the base; otherwise the committed value.
      const base = typedSliderValue(field.current?.value ?? "", range) ?? latest.current;
      const next = clamp(base + steps, range.min, range.max);
      if (next !== latest.current || field.current?.value !== String(next)) setValue(next);
    };
    element.addEventListener("wheel", wheel, { passive: false });
    return () => element.removeEventListener("wheel", wheel);
  }, [range.min, range.max]);

  return (
    <label className="editor-slider" ref={row}>
      <span className="editor-slider-name">{label}</span>
      <Tip text={`${label} — ${description}`}>
        <Slider
          thumbRef={slider}
          min={range.min}
          max={range.max}
          step={1}
          aria-label={label}
          value={value}
          disabled={disabled}
          onValueChange={(next) => setValue(next)}
          // The slider gives up focus once its drag or key press ends, so
          // the Editor's shortcuts work at once (as the text controls do).
          onValueCommitted={() => slider.current?.blur()}
        />
      </Tip>
      <Tip text={`${label} value — Type a whole number, or drag the slider`}>
        <Input
          ref={field}
          className="editor-effect-value"
          type="text"
          inputMode="numeric"
          aria-label={`${label} value`}
          defaultValue={String(value)}
          disabled={disabled}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              commit();
              field.current?.blur(); // the field gives up focus, so shortcuts work at once
            } else if (e.key === "Escape") {
              e.preventDefault();
              revert(); // no commit: the blur below finds the setting's own value
              field.current?.blur();
            }
          }}
          onBlur={() => commit()}
        />
      </Tip>
      {` ${unit}`}
    </label>
  );
}

/**
 * A colour picker with its eyedropper beside it (owner decision 2026-11-23);
 * the preview follows while the picker is open, and the picker gives up focus
 * once a colour is chosen, so the Editor's shortcuts work at once.
 */
function ColorRow({
  label,
  description,
  value,
  disabled,
  onChange,
  pick,
}: {
  label: string;
  description: string;
  value: string;
  disabled: boolean;
  onChange: (hex: string) => void;
  pick: (apply: (hex: string) => void) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const enrolled = useRef<{ disabled: boolean }[]>([]);
  const dropper = useRef<HTMLButtonElement | null>(null);
  // The pick lands through the latest onChange, never a stale closure: the
  // eyedropper itself is built once (it is the imperative island of
  // eyedropper.ts, mounted through the bridge).
  const latest = useRef(onChange);
  latest.current = onChange;
  if (dropper.current === null) {
    dropper.current = eyedropperButton(() => pick((hex) => latest.current(hex)), enrolled.current);
  }

  useLayoutEffect(() => {
    const button = enrolled.current[0];
    if (button) button.disabled = disabled; // busy disables the picker with the rest of the block
  }, [disabled]);

  // The picker gives up focus once a colour is chosen (its native change), so
  // the Editor's shortcuts work at once, as the text controls' do.
  useLayoutEffect(() => {
    const element = input.current!;
    const blur = (): void => element.blur();
    element.addEventListener("change", blur);
    return () => element.removeEventListener("change", blur);
  }, []);

  return (
    <span className="editor-effect-color">
      <Tip text={`${label} — ${description}`}>
        <ColorSwatch
          ref={input}
          className="editor-color-input"
          aria-label={label}
          value={value}
          disabled={disabled}
          onChange={(e) => {
            const next = e.currentTarget.value;
            if (isHexColor(next)) onChange(next.toLowerCase());
          }}
        />
      </Tip>
      <ImperativeNode node={dropper.current} as="span" />
    </span>
  );
}

/** One settings block: its mini-heading, its controls and, while it is the active tool, the target line. */
function SettingsBlock({ title, hidden, children }: { title: string; hidden: boolean; children: ReactNode }) {
  return (
    <div className="editor-effect-settings" role="group" aria-label={title} hidden={hidden}>
      <p className="editor-tool-subtitle">{title}</p>
      {children}
    </div>
  );
}

/**
 * The line naming the tool's target (or its blocker), at the end of the active
 * tool's own block so it stays beside that tool's settings — for Outline and
 * Glow directly above the Apply/Cancel pair.
 */
function TargetLine({ view }: { view: EffectTargetView }) {
  return (
    <span className={view.blocker !== null ? "editor-effect-target tone-danger tone-text" : "editor-effect-target muted"}>
      {view.blocker ?? (view.targetName ? `On: ${view.targetName}` : "")}
    </span>
  );
}

/** Warp's brush block: its two sliders and the click-to-bulge hint. */
export function WarpSettings({ controls, view }: { controls: EffectControls; view: EffectTargetView }) {
  const brush = controls.warp;
  return (
    <SettingsBlock title="Warp settings" hidden={view.kind !== "warp"}>
      <SliderRow
        label="Strength"
        description="How much the bulge magnifies, in percent"
        range={WARP_STRENGTH}
        unit="%"
        value={brush.strength}
        disabled={view.busy}
        onChange={(strength) => controls.setWarpSetting({ strength })}
      />
      <SliderRow
        label="Radius"
        description="The bulge's radius in px"
        range={WARP_RADIUS}
        unit="px"
        value={brush.radius}
        disabled={view.busy}
        onChange={(radius) => controls.setWarpSetting({ radius })}
      />
      <span className="muted">Click to bulge; drag to size it (Shift: strength, up = more). Choose the layer in Layers.</span>
      {view.kind === "warp" && <TargetLine view={view} />}
    </SettingsBlock>
  );
}

/** Outline's or Glow's settings block (mounted under the Effects category). */
export function EffectSettings({
  controls,
  kind,
  view,
}: {
  controls: EffectControls;
  kind: "outline" | "glow";
  view: EffectTargetView;
}) {
  const outline = controls.outlineSettings;
  const glow = controls.glowSettings;
  const colorRow = (label: string, description: string, value: string, onChange: (hex: string) => void) => (
    <ColorRow
      label={label}
      description={description}
      value={value}
      disabled={view.busy}
      onChange={onChange}
      pick={(apply) => controls.pick(apply)}
    />
  );
  return (
    <SettingsBlock title={kind === "outline" ? "Outline settings" : "Glow settings"} hidden={view.kind !== kind}>
      {kind === "outline" ? (
        <>
          {colorRow("Outline colour", "The outline's colour", outline.color, (color) => controls.setOutline({ color }))}
          <SliderRow
            label="Width"
            description="The outline's width in px"
            range={OUTLINE_WIDTH}
            unit="px"
            value={outline.width}
            disabled={view.busy}
            onChange={(width) => controls.setOutline({ width })}
          />
        </>
      ) : (
        <>
          {colorRow("Glow colour", "The glow's colour", glow.color, (color) => controls.setGlow({ color }))}
          <SliderRow
            label="Radius"
            description="The glow's radius in px"
            range={GLOW_RADIUS}
            unit="px"
            value={glow.radius}
            disabled={view.busy}
            onChange={(radius) => controls.setGlow({ radius })}
          />
          <SliderRow
            label="Softness"
            description="How soft the glow's edge is, in percent"
            range={GLOW_SOFTNESS}
            unit="%"
            value={glow.softness}
            disabled={view.busy}
            onChange={(softness) => controls.setGlow({ softness })}
          />
          <SliderRow
            label="Opacity"
            description="The glow's opacity, in percent"
            range={GLOW_OPACITY}
            unit="%"
            value={glow.opacity}
            disabled={view.busy}
            onChange={(opacity) => controls.setGlow({ opacity })}
          />
        </>
      )}
      {view.kind === kind && <TargetLine view={view} />}
    </SettingsBlock>
  );
}

/**
 * Apply and Cancel, centred in the panel (owner revision r3). Warp has no
 * Apply: a press commits it, so the pair hides while Warp is the tool.
 */
export function EffectActions({ controls, view }: { controls: EffectControls; view: EffectTargetView }) {
  const kind = view.kind === "glow" || view.kind === "outline" ? view.kind : null;
  const applyAction =
    view.textTarget && kind === "outline"
      ? "Set the outline style on the text layer (one undo step); it stays editable text"
      : `Bake the ${view.kind ?? "effect"} into the layer's pixels (one undo step)`;
  return (
    <div className="editor-effect-actions" role="group" aria-label="Apply the effect" hidden={kind === null}>
      <Tip text={view.blocker !== null ? `Apply — ${view.blocker}` : `Apply — ${applyAction}`}>
        <Button
          variant="default"
          size="sm"
          disabled={view.busy || view.blocker !== null}
          onClick={() => controls.apply()}
        >
          Apply
        </Button>
      </Tip>
      <Tip text="Cancel — Discard the preview and go back to the Move tool">
        <Button variant="outline" size="sm" disabled={view.busy} onClick={() => controls.cancel()}>
          Cancel
        </Button>
      </Tip>
    </div>
  );
}
