// The Text category's section content (S11, SPM-51): the Add text / Edit text
// buttons and the five style controls, ported line by line from the el() build
// in src/views/editor.ts. The FontPicker is React (src/editor/view/font-picker
// .tsx, the shadcn Command picker); the two eyedroppers stay imperative embeds
// (they paint on the canvas, T4's residual). The inputs are uncontrolled: the
// layout effect below writes their values after every render under the same
// two activeElement guards as before, and the numbers commit on the native
// `change` event (Enter or leaving the field), as today.
//
// The controls edit `controller.nextStyle` while no text layer is selected
// (SPM-18: new text starts with no outline), restyle the selected text layers,
// and while a text edit is open restyle that edit live without ending it
// (SPM-87). The edit-keeping guards for presses and blurs live in
// ./text-overlay (bindTextEditGuards), bound here while this is mounted.
// SPM-56: the two actions are shadcn Buttons, the two number fields Inputs and
// the swatches the native colour input the Editor's pickers use (SPEC §2).
import { memo, useLayoutEffect, useRef, type RefObject } from "react";
import { Button } from "../../components/ui/button";
import { ColorSwatch } from "../../components/ui/color-swatch";
import { Input } from "../../components/ui/input";
import { editorController as controller } from "../../editor/app/editor-controller";
import { Tip } from "../../components/Tip";
import { TEXT_FONT_SIZE, TEXT_OUTLINE_WIDTH } from "../../editor/model/constraints";
import { textStyleOf } from "../../editor/model/document";
import { DEFAULT_OUTLINE_COLOR, fontSizeProblem, isHexColor, outlineWidthProblem, type NextStyle } from "../../editor/model/text";
import { EYEDROPPER_STEM, EYEDROPPER_TITLE, eyedropperButton } from "../../editor/view/eyedropper";
import { FontPicker } from "../../editor/view/font-picker";
import { editTextBlocker, fontChoices, textBlocker } from "../../editor/view/geometry";
import { ImperativeNode } from "../../react/ImperativeNode";
import { useWheelStep } from "./use-wheel-step";
import { bindTextEditGuards, editText, keepEditOnLabelClick } from "./text-overlay";
import { enteredOf, scrollStepOf, useControllerVersion, useNativeChange } from "./store";
import { blockedTitle } from "./titles";

// The text controls' Name stems (the §2 title contract): each control's
// aria-label and its tooltip's name come from one string, so neither can
// desync from the other. The unit context lives in the description.
const fontStem = "Font";
const fontSizeStem = "Font size";
const textColourStem = "Text colour";
const textOutlineColourStem = "Text outline colour";
const textOutlineWidthStem = "Text outline width";
const addTextStem = "Add text";
const addTextTitle =
  `${addTextStem} — Type a new text layer in the chosen font, size and colour (Enter to finish, Shift+Enter for a new line)`;
const editTextStem = "Edit text";
const editTextTitle = `${editTextStem} — Edit the selected text layer's text (or double-click it)`;

/**
 * The style the text controls show and act on: the open edit's PENDING
 * style (SPM-87 — mid-edit changes live there, never in the document, so
 * the controls must not snap back to the committed layer), else the first
 * selected text layer's, else the next new text's.
 */
function shownTextStyle(): NextStyle {
  const texts = controller.session?.selectedTexts ?? [];
  switch (shownStyleSource()) {
    case "edit":
      return controller.editStyle!;
    case "selected":
      return textStyleOf(texts[0]);
    default:
      return controller.nextStyle;
  }
}

/** Which style the controls show and act on (the precedence shownTextStyle's doc states), for the titles' wording too. */
function shownStyleSource(): "edit" | "selected" | "next" {
  if (controller.editStyle) return "edit";
  return (controller.session?.selectedTexts.length ?? 0) > 0 ? "selected" : "next";
}

/** Text colour commit shared by the picker and its eyedropper. */
function commitTextColor(hex: string): void {
  controller.restyle({ color: hex });
}

/**
 * Outline colour commit shared by the picker and its eyedropper. It commits
 * only when an outline exists (a width above 0): with none it commits nothing
 * and the picker KEEPS the choice — the next width commit takes it along, so
 * colour first, width second works too.
 */
function commitOutlineColor(hex: string): void {
  const width = shownTextStyle().outline?.width ?? 0;
  if (width > 0) controller.restyle({ outline: { color: hex, width } });
}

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

/** The imperative embeds, built once per mount: the two eyedroppers and the disable loop's members. */
interface Embeds {
  readonly textEyedropper: HTMLButtonElement;
  readonly outlineEyedropper: HTMLButtonElement;
  /** The text controls' busy/text-reason disable loop members that are not JSX (the eyedroppers enroll themselves). */
  readonly enrolled: { disabled: boolean }[];
}

export const TextControls = memo(function TextControls({ section }: { section: RefObject<HTMLElement | null> }) {
  useControllerVersion();
  const textButton = useRef<HTMLButtonElement>(null);
  const editTextButton = useRef<HTMLButtonElement>(null);
  const fontSizeInput = useRef<HTMLInputElement>(null);
  const colorInput = useRef<HTMLInputElement>(null);
  const outlineColorInput = useRef<HTMLInputElement>(null);
  const outlineWidthInput = useRef<HTMLInputElement>(null);
  const fontPicker = useRef<HTMLDivElement>(null);
  const initial = useRef<NextStyle | null>(null);
  initial.current ??= shownTextStyle();
  const embeds = useRef<Embeds | null>(null);
  if (embeds.current === null) {
    // The text controls' busy/text-reason disable loop; the eyedroppers beside
    // the colour pickers enroll themselves (owner decision 2026-11-23) and
    // start canvas picks whose samples follow the pickers' own paths.
    const enrolled: { disabled: boolean }[] = [];
    const textEyedropper = eyedropperButton(
      () =>
        controller.stage?.beginColorPick((hex) => {
          colorInput.current!.value = hex;
          commitTextColor(hex);
          afterStyleChange(textEyedropper);
        }),
      enrolled,
    );
    const outlineEyedropper = eyedropperButton(
      () =>
        controller.stage?.beginColorPick((hex) => {
          outlineColorInput.current!.value = hex;
          commitOutlineColor(hex);
          afterStyleChange(outlineEyedropper);
        }),
      enrolled,
    );
    embeds.current = { textEyedropper, outlineEyedropper, enrolled };
  }
  const { textEyedropper, outlineEyedropper, enrolled } = embeds.current;

  useWheelStep(fontSizeInput, () => shownTextStyle().fontSize);
  useWheelStep(outlineWidthInput, () => shownTextStyle().outline?.width ?? 0);
  useNativeChange(fontSizeInput, (input, event) => {
    const scroll = scrollStepOf(event);
    const size = enteredOf(input.value);
    const problem = fontSizeProblem(size);
    if (problem) {
      controller.say(problem);
      // Refused: back to the value it held (SPM-91). The post-render sync skips a focused field, so without this the typed text would stay.
      input.value = String(shownTextStyle().fontSize);
      return;
    }
    controller.restyle({ fontSize: size }, scroll?.scrollBurst ?? null);
    if (!scroll) afterStyleChange(input); // a scrolled step keeps focus where it is (SPM-118)
  });
  useNativeChange(colorInput, (input) => {
    if (isHexColor(input.value)) commitTextColor(input.value.toLowerCase());
    afterStyleChange(input);
  });
  useNativeChange(outlineColorInput, (input) => {
    if (isHexColor(input.value)) commitOutlineColor(input.value.toLowerCase());
    afterStyleChange(input);
  });
  useNativeChange(outlineWidthInput, (input, event) => {
    const scroll = scrollStepOf(event);
    // Empty reverts like every slider field's rule (SPEC §6, owner decision
    // 2026-11-23): it never means 0, which would silently remove the outline.
    const width = enteredOf(input.value);
    const problem = outlineWidthProblem(width);
    if (problem) {
      controller.say(problem);
      // Refused: back to the value it held (SPM-91), for the same reason as the size field above.
      input.value = String(shownTextStyle().outline?.width ?? 0);
      return;
    }
    // The colour the picker shows rides along, so width first, colour
    // second is the natural order; 0 removes the outline (the null style).
    const color = outlineColorInput.current!.value.toLowerCase();
    controller.restyle({ outline: width === 0 ? null : { color, width } }, scroll?.scrollBurst ?? null);
    if (!scroll) afterStyleChange(input);
  });

  // The edit-keeping guards (SPM-87) for as long as these controls are mounted.
  useLayoutEffect(
    () =>
      bindTextEditGuards({
        section: () => section.current,
        actions: [textButton.current!, editTextButton.current!],
        cluster: [
          fontPicker.current!,
          fontSizeInput.current!,
          colorInput.current!,
          outlineColorInput.current!,
          outlineWidthInput.current!,
          textEyedropper,
          outlineEyedropper,
        ],
      }),
    [],
  );

  const session = controller.session;
  const busy = controller.busy;
  const fonts = controller.fonts;
  const fontsProblem = controller.fontsProblem;
  const textReason = textBlocker(fonts, fontsProblem);
  const editReason = session ? editTextBlocker(textReason, session.doc, session.selection) : null;
  // What the titles say the controls act on: the open edit's pending style
  // (SPM-87), else the first selected text layer's, else the next new text's.
  const target = { edit: "the text being edited", selected: "the selected text", next: "the next text" }[shownStyleSource()];
  const disabled = busy || textReason !== null;
  // A restyle that scroll steps started is busy but not blocked for the two
  // scrollable fields, Size and Outline width: they stay enabled (no not-allowed
  // cursor flash under the pointer, no dropped steps). Everything else in the
  // cluster stays disabled meanwhile.
  const scrollFieldDisabled = (busy && !controller.scrollRestyling) || textReason !== null;
  // The font field renders from this same state. With no session it stays empty,
  // as the imperative picker's did (its sync ran only while a session existed).
  const shown = shownTextStyle();

  // The old refresh()'s Text section as this component's post-render sync:
  // the same inputs in the same order, after every render, with a session.
  useLayoutEffect(() => {
    if (!controller.session) return;
    const now = shownTextStyle();
    // While scroll steps are still applying, the boxes hold the scrolled-to
    // target, not the older committed value (SPM-118).
    const scrolling = controller.scrollRestyling;
    if (!scrolling && document.activeElement !== fontSizeInput.current) fontSizeInput.current!.value = String(now.fontSize);
    colorInput.current!.value = now.color;
    // The outline controls (SPM-18): width 0 stands for the style's null.
    if (!scrolling && document.activeElement !== outlineWidthInput.current) outlineWidthInput.current!.value = String(now.outline?.width ?? 0);
    // The picker keeps its colour while the style has no outline (owner decision
    // 2026-12-10, SPM-118): width 0 must not forget it, so raising the width
    // again brings the same colour back. A style with an outline shows its own.
    if (now.outline) outlineColorInput.current!.value = now.outline.color;
    // The open overlay follows the pending style in this same pass (SPM-87):
    // a control used mid-edit restyles the text being edited live. The
    // outline stays off the overlay — the committed render is the only place
    // it shows (SPEC §6).
    if (controller.editStyle) controller.textOverlay?.restyle(controller.editStyle);
    for (const control of enrolled) control.disabled = disabled;
    // The two eyedroppers join the text controls' disable loop, so a disabled
    // one says the same fonts blocker (SPEC §2).
    textEyedropper.title = blockedTitle(EYEDROPPER_STEM, textReason, EYEDROPPER_TITLE);
    outlineEyedropper.title = blockedTitle(EYEDROPPER_STEM, textReason, EYEDROPPER_TITLE);
  });

  return (
    <>
      <div className="editor-tool-list">
        <Tip text={blockedTitle(addTextStem, textReason, addTextTitle)}>
          <Button ref={textButton} variant="outline" size="sm" disabled={disabled} onClick={() => editText(null)}>
            Add text
          </Button>
        </Tip>
        <Tip text={blockedTitle(editTextStem, editReason, editTextTitle)}>
          <Button
            ref={editTextButton}
            variant="outline"
            size="sm"
            disabled={busy || editReason !== null}
            onClick={() => {
              const id = controller.session?.selection[0];
              if (id) editText(id);
            }}
          >
            Edit text
          </Button>
        </Tip>
      </div>
      <FontPicker
        ref={fontPicker}
        fonts={fontChoices(fonts ?? [], session === null ? "" : shown.fontFamily)}
        family={session === null ? "" : shown.fontFamily}
        disabled={disabled}
        tooltip={blockedTitle(fontStem, textReason, `${fontStem} — The font of ${target}`)}
        onPick={(fontFamily) => {
          // A restyle, then back to the open edit; the picker gives up the focus itself.
          controller.restyle({ fontFamily });
          afterStyleChange(fontPicker.current!);
        }}
      />
      <label className="editor-field editor-field-indent editor-field-nowrap" onClick={keepEditOnLabelClick(fontSizeInput)}>
        {"Size "}
        <Tip
          text={blockedTitle(
            fontSizeStem,
            textReason,
            `${fontSizeStem} — The size of ${target} in px (${TEXT_FONT_SIZE.min}–${TEXT_FONT_SIZE.max})`,
          )}
        >
          <Input
            ref={fontSizeInput}
            className="editor-side-input"
            type="number"
            min={String(TEXT_FONT_SIZE.min)}
            max={String(TEXT_FONT_SIZE.max)}
            step="1"
            defaultValue={String(initial.current.fontSize)}
            aria-label={fontSizeStem}
            disabled={scrollFieldDisabled}
          />
        </Tip>
        {" px"}
      </label>
      <div className="editor-field editor-field-indent">
        <span className="editor-cap">Text colour</span>
        <Tip text={blockedTitle(textColourStem, textReason, `${textColourStem} — The colour of ${target}`)}>
          <ColorSwatch
            ref={colorInput}
            className="editor-color-input"
            defaultValue={initial.current.color}
            aria-label={textColourStem}
            disabled={disabled}
          />
        </Tip>
        <ImperativeNode node={textEyedropper} />
      </div>
      <div className="editor-field editor-field-indent">
        <span className="editor-cap">Outline colour</span>
        <Tip text={blockedTitle(textOutlineColourStem, textReason, `${textOutlineColourStem} — The outline colour of ${target}`)}>
          <ColorSwatch
            ref={outlineColorInput}
            className="editor-color-input"
            defaultValue={initial.current.outline?.color ?? DEFAULT_OUTLINE_COLOR}
            aria-label={textOutlineColourStem}
            disabled={disabled}
          />
        </Tip>
        <ImperativeNode node={outlineEyedropper} />
      </div>
      <label className="editor-field editor-field-indent editor-field-nowrap" onClick={keepEditOnLabelClick(outlineWidthInput)}>
        {"Outline "}
        <Tip
          text={blockedTitle(
            textOutlineWidthStem,
            textReason,
            `${textOutlineWidthStem} — The outline width of ${target} in px (0 for no outline)`,
          )}
        >
          <Input
            ref={outlineWidthInput}
            className="editor-side-input"
            type="number"
            min={String(TEXT_OUTLINE_WIDTH.min)}
            max={String(TEXT_OUTLINE_WIDTH.max)}
            step="1"
            defaultValue={String(initial.current.outline?.width ?? 0)}
            aria-label={textOutlineWidthStem}
            disabled={scrollFieldDisabled}
          />
        </Tip>
        {" px"}
      </label>
    </>
  );
});
