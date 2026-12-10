// Wheel and trackpad scroll over a stepped control, as whole steps (SPM-118,
// owner decision 2026-12-10). Shared by the slider rows and the number fields.
//
// A mouse-wheel notch is exactly one step, whatever its pixel size. A trackpad
// sends many small deltas: they are accumulated, one step per
// TRACKPAD_STEP_PX of distance, the remainder kept. The accumulator resets when
// the direction reverses and after a short idle gap, so a stale half-notch
// never turns the next gesture into a step.
//
// On macOS WebKit a fast mouse spin accelerates: after the first notch (a
// multiple of 4.000244) the deltas are fractional and large (±40, ±167, ±231…, growing in either direction),
// which look like a trackpad. Owner recordings 2026-12-10 show one event per
// notch, so once an event is classified as a mouse, later events stay mouse (one
// step each, whatever their size) while they keep coming within
// WHEEL_IDLE_RESET_MS with no deltaX, deltaMode 0 and a fractional deltaY. A
// whole-number deltaY, any deltaX or an idle gap ends that burst (the whole
// number is WebKit's trackpad signature).
//
// Up (negative deltaY) increases, so a positive result means "more".
import { looksLikeTrackpad, TRACKPAD_RECENT_MS, type WheelLike } from "./scroll";

/** Pixels of trackpad scroll that make one step. 12, from the owner's Mac recordings (2026-12-10): a slow swipe of 11 to 33 px should give 0 to 2 steps, a normal one of 56 to 123 px about 4 to 10. */
export const TRACKPAD_STEP_PX = 12;
/** A pause this long (ms) between events drops the accumulated remainder. */
export const WHEEL_IDLE_RESET_MS = 250;

/** The wheel fields `step` reads (line and page deltas are a mouse: one step per event). */
export type WheelStepEvent = Pick<WheelLike, "deltaX" | "deltaY" | "deltaMode" | "wheelDeltaY">;

/** `value` held within [min, max]. */
export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export interface WheelStepper {
  /** Steps this event adds: positive for up (increase), negative for down, 0 when it does not complete a step. */
  step(e: WheelStepEvent, now?: number): number;
  reset(): void;
}

export function createWheelStepper(): WheelStepper {
  let acc = 0;
  let last = -Infinity;
  let lastTrackpad = -Infinity;
  let mouseBurst = false;
  return {
    reset() {
      mouseBurst = false;
      acc = 0;
      last = -Infinity;
      lastTrackpad = -Infinity;
    },
    step(e, now = performance.now()) {
      const dir = e.deltaY < 0 ? 1 : e.deltaY > 0 ? -1 : 0;
      if (dir === 0) return 0;
      const idle = now - last > WHEEL_IDLE_RESET_MS;
      last = now;
      const fractional = e.deltaX === 0 && e.deltaMode === 0 && !Number.isInteger(e.deltaY);
      if (mouseBurst && !idle && fractional) {
        acc = 0;
        return dir;
      }
      mouseBurst = false;
      // Field by field: a real WheelEvent keeps its fields on the prototype, so a spread would lose them.
      const full: WheelLike = { deltaX: e.deltaX, deltaY: e.deltaY, deltaMode: e.deltaMode, wheelDeltaY: e.wheelDeltaY, ctrlKey: false, metaKey: false };
      const trackpad = looksLikeTrackpad(full, now - lastTrackpad <= TRACKPAD_RECENT_MS);
      if (!trackpad) {
        // A mouse wheel: one notch, one step; nothing carries over.
        acc = 0;
        mouseBurst = fractional;
        return dir;
      }
      lastTrackpad = now;
      const delta = -e.deltaY; // up is positive
      if (idle || Math.sign(acc) === -dir) acc = 0;
      acc += delta;
      const steps = Math.trunc(acc / TRACKPAD_STEP_PX);
      acc -= steps * TRACKPAD_STEP_PX;
      return steps + 0; // never -0
    },
  };
}
