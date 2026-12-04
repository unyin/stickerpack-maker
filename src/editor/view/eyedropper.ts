// The eyedropper beside every colour swatch in the Editor (SPEC §6, owner
// decision 2026-11-23, CMT-296): the pick is CANVAS-ONLY. The browser
// EyeDropper API ships in WebView2 but its sampler does not work in the
// embedded runtime (the owner's Windows test saw no sampler at all), so
// presence-based detection was a false positive and the API route is gone:
// the button starts a canvas pick on the stage instead. The native input
// type=color stays the visual picker. No model state lives here: the
// callers already know what a picked colour means.
import { el } from "../../ui";
import { icon } from "../../icons";
import { buttonVariants } from "../../components/ui/button";

/** The button's meaning, as its tooltip and aria-label (owner-vetoable copy, one place). */
const PICK_FROM_CANVAS = "Pick a colour from the canvas";
/** The §2 tooltip's Name stem, shared with the Editor's blocked-title helper. */
export const EYEDROPPER_STEM = "Eyedropper";
/** The §2 tooltip: Name — description (SPEC §6 Layout). Exported so the Editor can swap in a blocker. */
export const EYEDROPPER_TITLE = `${EYEDROPPER_STEM} — ${PICK_FROM_CANVAS}`;

/**
 * An icon-only button that starts a canvas colour pick: the view wires
 * `pick` to the stage, and the completed sample lands through the caller's
 * own apply path, exactly as typing the hex into the picker would. The
 * button is always enabled while a session is open; it joins `enroll` -
 * the caller's busy-disable loop - itself, so a third picker cannot forget
 * the rule.
 */
export function eyedropperButton(pick: () => void, enroll: { disabled: boolean }[]): HTMLButtonElement {
  const button = el(
    "button",
    // The shadcn outline icon button's own classes: this island builds the DOM
    // by hand, so it takes the component's class list instead of its element.
    { class: `${buttonVariants({ variant: "outline", size: "icon-sm" })} editor-eyedropper`, "data-slot": "button", type: "button", title: EYEDROPPER_TITLE, "aria-label": PICK_FROM_CANVAS },
    icon("eyedropper"),
  ) as HTMLButtonElement;
  // The component's variants gate hover on `not-data-disabled:`, which the React
  // Button gets from Base UI; this island mirrors the native flag into
  // data-disabled itself, so a disabled eyedropper shows no hover fill.
  const native = Object.getOwnPropertyDescriptor(HTMLButtonElement.prototype, "disabled")!;
  Object.defineProperty(button, "disabled", {
    configurable: true,
    get: () => native.get!.call(button) as boolean,
    set: (value: boolean) => {
      native.set!.call(button, value);
      button.toggleAttribute("data-disabled", value);
    },
  });
  enroll.push(button);
  button.addEventListener("click", () => {
    pick();
    button.blur(); // the Editor's shortcuts work at once, as after a picker commit
  });
  return button;
}
