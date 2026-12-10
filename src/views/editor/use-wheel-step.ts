// Scroll over a number field steps its value (SPM-118, owner decision
// 2026-12-10): hover is enough (no focus needed), up increases, the value
// clamps to the field's min/max, and the step goes through the field's own
// `change` listener, the path typing takes. The listener is native and
// non-passive and swallows EVERY wheel event over the field, so nothing
// scrolls the panel (a step or not, at a range limit or not).
import { useLayoutEffect, type RefObject } from "react";
import { createWheelStepper } from "../../editor/view/wheel-steps";

export function useWheelStep(ref: RefObject<HTMLInputElement | null>): void {
  useLayoutEffect(() => {
    const input = ref.current;
    if (input === null) return;
    const stepper = createWheelStepper();
    const wheel = (event: WheelEvent): void => {
      event.preventDefault();
      if (input.disabled) return;
      const steps = stepper.step(event);
      if (steps === 0) return;
      const current = Number(input.value);
      if (input.value.trim() === "" || !Number.isFinite(current)) return;
      const min = input.min === "" ? -Infinity : Number(input.min);
      const max = input.max === "" ? Infinity : Number(input.max);
      const next = Math.max(min, Math.min(max, Math.round(current) + steps));
      if (next === current) return;
      input.value = String(next);
      input.dispatchEvent(new Event("change", { bubbles: true }));
    };
    input.addEventListener("wheel", wheel, { passive: false });
    return () => input.removeEventListener("wheel", wheel);
  }, [ref]);
}
