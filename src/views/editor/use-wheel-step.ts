// Scroll over a number field steps its value (SPM-118, owner decision
// 2026-12-10): hover is enough (no focus needed), up increases, the value
// clamps to the field's min/max, and the step goes through the field's own
// `change` listener, the path typing takes. The listener is native and
// non-passive and sits on the field's label (an always-enabled ancestor: a
// disabled input gets no wheel events in Chromium/WebKit), and swallows EVERY
// wheel event over it, so nothing scrolls the panel (a step or not, at a range
// limit or not, busy or not). Only an enabled field steps: a field stays enabled
// and steps during its own scroll restyle (the steps queue, see restyle-queue.ts),
// while other busy states disable it.
//
// The step's `change` event is a CustomEvent carrying the scroll burst (see
// scroll-burst.ts): the commit handler keeps focus where it is for it (no blur,
// no refocus of the text overlay) and keys its History entry with the burst,
// so a burst of steps is one undo step (owner decision 2026-12-10).
import { useLayoutEffect, useRef, type RefObject } from "react";
import { clamp, createWheelStepper } from "../../editor/view/wheel-steps";
import { insideTooltip } from "../../lib/wheel-through";
import { createBurstTracker } from "../../editor/view/scroll-burst";
import { enteredOf, type ScrollStepDetail } from "./store";

// One tracker for every field: scrolling another field ends the burst.
const bursts = createBurstTracker();
let fields = 0;

/**
 * `committed` is the field's last committed value: a scroll over a field
 * holding typed text steps from that text when it is a valid number, else from
 * the committed value (garbage is never committed).
 */
export function useWheelStep(ref: RefObject<HTMLInputElement | null>, committed: () => number): void {
  const latest = useRef(committed);
  latest.current = committed;
  const attached = useRef<{ input: HTMLInputElement; detach: () => void } | null>(null);
  // No dependency list, as useNativeChange: the ref is checked after every
  // render and the listener re-bound only when the element differs.
  useLayoutEffect(() => {
    const input = ref.current;
    if (attached.current?.input === input) return;
    attached.current?.detach();
    attached.current = null;
    if (input === null) return;
    // The input itself only if it renders outside a label.
    const wrapper: HTMLElement = input.closest("label") ?? input;
    const stepper = createWheelStepper();
    const key = `field-${fields++}`;
    // A tooltip popping up under the pointer fires pointerleave on the label
    // but is ignored for scrolling (owner 2026-12-10): it must not end the burst.
    const leave = (event: PointerEvent): void => {
      const to = event.relatedTarget;
      if (to instanceof Element && insideTooltip(to)) return;
      bursts.end();
    };
    const wheel = (event: WheelEvent): void => {
      event.preventDefault();
      if (input.disabled) return;
      const steps = stepper.step(event);
      if (steps === 0) return;
      const typed = enteredOf(input.value);
      const base = Number.isFinite(typed) ? typed : latest.current();
      const min = input.min === "" ? -Infinity : Number(input.min);
      const max = input.max === "" ? Infinity : Number(input.max);
      const next = clamp(Math.round(base) + steps, min, max);
      // Nothing to commit only when the box already shows the committed value.
      if (next === latest.current() && input.value === String(next)) return;
      input.value = String(next);
      const detail: ScrollStepDetail = { scrollBurst: `${key}#${bursts.touch(key)}` };
      input.dispatchEvent(new CustomEvent("change", { bubbles: true, detail }));
    };
    wrapper.addEventListener("wheel", wheel, { passive: false });
    wrapper.addEventListener("pointerleave", leave);
    attached.current = {
      input,
      detach: () => {
        wrapper.removeEventListener("wheel", wheel);
        wrapper.removeEventListener("pointerleave", leave);
      },
    };
  });
  useLayoutEffect(() => () => {
    attached.current?.detach();
    attached.current = null;
  }, []);
}
