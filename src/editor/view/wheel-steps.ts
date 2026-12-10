// Wheel and trackpad scroll over a stepped control, as whole steps (SPM-118,
// owner decision 2026-12-10). Shared by the slider rows and the number fields.
//
// A mouse-wheel notch is exactly one step, whatever its pixel size. A trackpad
// sends many small deltas: they are accumulated, one step per
// WHEEL_NOTCH_PX of distance, the remainder kept. The accumulator resets when
// the direction reverses and after a short idle gap, so a stale half-notch
// never turns the next gesture into a step.
//
// Up (negative deltaY) increases, so a positive result means "more".
import { looksLikeTrackpad, TRACKPAD_RECENT_MS, type WheelLike } from "./scroll";

/** Pixels of trackpad scroll that make one step: about one mouse-wheel notch (Chromium reports 100). */
export const WHEEL_NOTCH_PX = 100;
/** Pixels one line of a line-mode delta stands for. */
const LINE_PX = 16;
/** Pixels one page of a page-mode delta stands for. */
const PAGE_PX = 400;
/** A pause this long (ms) between events drops the accumulated remainder. */
export const WHEEL_IDLE_RESET_MS = 250;

export type WheelStepEvent = Pick<WheelLike, "deltaX" | "deltaY" | "deltaMode"> & Partial<Pick<WheelLike, "ctrlKey" | "metaKey" | "wheelDeltaY">>;

export interface WheelStepper {
  /** Steps this event adds: positive for up (increase), negative for down, 0 when it does not complete a step. */
  step(e: WheelStepEvent, now?: number): number;
  reset(): void;
}

export function createWheelStepper(): WheelStepper {
  let acc = 0;
  let last = -Infinity;
  let lastTrackpad = -Infinity;
  return {
    reset() {
      acc = 0;
      last = -Infinity;
      lastTrackpad = -Infinity;
    },
    step(e, now = performance.now()) {
      const dir = e.deltaY < 0 ? 1 : e.deltaY > 0 ? -1 : 0;
      if (dir === 0) return 0;
      const idle = now - last > WHEEL_IDLE_RESET_MS;
      last = now;
      // Field by field: a real WheelEvent keeps its fields on the prototype, so a spread would lose them.
      const full: WheelLike = { deltaX: e.deltaX, deltaY: e.deltaY, deltaMode: e.deltaMode, wheelDeltaY: e.wheelDeltaY, ctrlKey: false, metaKey: false };
      const trackpad = looksLikeTrackpad(full, now - lastTrackpad <= TRACKPAD_RECENT_MS);
      if (!trackpad) {
        // A mouse wheel: one notch, one step; nothing carries over.
        acc = 0;
        return dir;
      }
      lastTrackpad = now;
      const unit = e.deltaMode === 1 ? LINE_PX : e.deltaMode === 2 ? PAGE_PX : 1;
      const delta = -e.deltaY * unit; // up is positive
      if (idle || Math.sign(acc) === -dir) acc = 0;
      acc += delta;
      const steps = Math.trunc(acc / WHEEL_NOTCH_PX);
      acc -= steps * WHEEL_NOTCH_PX;
      return steps + 0; // never -0
    },
  };
}
