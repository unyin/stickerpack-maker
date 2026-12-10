// How the Editor canvas reads the wheel, the trackpad and a pinch (SPM-114).
//
// Pure functions only: the stage feeds them events and applies the result
// through its hand-view path (a hand move: an automatic fit never overrides it).

import type { ScrollMode } from "../../api";
import { ZOOM_STEP } from "./geometry";

/** The wheel event fields the guess reads (a WheelEvent fits; `wheelDeltaY` is the legacy WebKit/Chromium extra). */
export interface WheelLike {
  readonly deltaX: number;
  readonly deltaY: number;
  /** 0 pixels, 1 lines, 2 pages. */
  readonly deltaMode: number;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly wheelDeltaY?: number;
}

/** What one wheel event does to the view. */
export type WheelAction =
  /** One zoom step around the pointer (the wheel notch of today). */
  | "zoom"
  /** Pan by the event's deltas. */
  | "pan"
  /** Continuous zoom by the event's deltaY (a trackpad pinch in Chromium). */
  | "pinch";

/** A pixel delta this large or larger is a mouse wheel step (trackpads send many small ones). */
const WHEEL_STEP_MIN = 50;
/** A trackpad event this many ms ago or less still counts as "a moment ago" (a flick and its momentum). */
export const TRACKPAD_RECENT_MS = 200;
/**
 * WebKit's macOS mouse-wheel line step in pixels: 4 + 1/4096, a float32 artefact
 * (a single notch reads deltaY -4.000244140625, deltaX 0, wheelDeltaY 12).
 */
const WEBKIT_MOUSE_LINE_PX = 4.000244140625;
/** How close (px) a deltaY must be to a whole multiple of the WebKit line step. */
const WEBKIT_MOUSE_EPSILON_PX = 1e-4;
/** Pinch zoom: log-scale change per pixel of Chromium's ctrl+wheel deltaY. */
const PINCH_PER_PX = 0.01;

/** A non-integer deltaY that is a (near-)whole multiple of WebKit's macOS mouse line step. */
function isWebKitMouseStep(deltaY: number): boolean {
  if (Number.isInteger(deltaY)) return false;
  const k = Math.round(Math.abs(deltaY) / WEBKIT_MOUSE_LINE_PX);
  return k >= 1 && Math.abs(Math.abs(deltaY) - k * WEBKIT_MOUSE_LINE_PX) <= WEBKIT_MOUSE_EPSILON_PX;
}

/**
 * A GUESS, never a fact: does this wheel event come from a trackpad? The
 * browser does not say. Mice send whole, large steps (100 or 120 pixels, or
 * lines); trackpads send many small deltas, often fractional, and two-axis.
 *  - line or page deltas: a mouse wheel;
 *  - any horizontal delta: a trackpad (a plain wheel has none);
 *  - a fractional deltaY: a trackpad;
 *  - wheelDeltaY a multiple of 120 that is not the 3x pixel delta a trackpad
 *    reports: a mouse wheel;
 *  - a fractional deltaY that is a whole multiple of 4.000244140625 with no
 *    horizontal delta: a mouse wheel. That is WebKit's macOS mouse line step
 *    (owner's Mac recording, WKWebView, 2026-12-10, SPM-118: five single
 *    notches, each deltaY -4.000244140625, deltaX 0, wheelDeltaY 12; fast
 *    spinning may give multiples). A WebKit trackpad sends whole-number
 *    deltaY (1 to 9 in the recordings), so the two never meet. The rule sits
 *    before the fractional-deltaY and the recentTrackpad rules: it is
 *    unambiguous, so a notch right after a trackpad swipe is still a mouse;
 *  - otherwise a large whole step is a mouse wheel, a small one a trackpad.
 * `recentTrackpad` is true while a trackpad event came a moment ago: a fast
 * flick or its momentum can open with a large delta, and must stay a pan.
 * A slow mouse wheel on some systems sends small steps and is taken for a
 * trackpad; this is why Settings offers Pan and Zoom as well as Adaptive.
 */
export function looksLikeTrackpad(e: WheelLike, recentTrackpad = false): boolean {
  if (e.deltaMode !== 0) return false;
  if (e.deltaX !== 0) return true;
  if (isWebKitMouseStep(e.deltaY)) return false;
  if (!Number.isInteger(e.deltaY)) return true;
  if (recentTrackpad) return true;
  const legacy = e.wheelDeltaY;
  if (legacy !== undefined && legacy !== 0 && legacy % 120 === 0 && legacy !== -3 * e.deltaY) return false;
  return Math.abs(e.deltaY) < WHEEL_STEP_MIN;
}

/**
 * What a wheel event does, given the Settings choice and the verdict of
 * looksLikeTrackpad (the caller classifies once). A ctrl or cmd wheel
 * zooms in every mode: Chromium reports a trackpad pinch as ctrl+wheel, small
 * continuous deltas ("pinch"), while a ctrl-held mouse notch steps ("zoom").
 */
export function wheelAction(mode: ScrollMode, e: Pick<WheelLike, "ctrlKey" | "metaKey">, trackpad: boolean): WheelAction {
  if (e.ctrlKey || e.metaKey) {
    // A held key makes a notch a zoom; small continuous deltas (a pinch, or
    // a trackpad scroll with the key held) zoom smoothly, not a step per event.
    return trackpad ? "pinch" : "zoom";
  }
  if (mode === "zoom") return "zoom";
  if (mode === "pan") return "pan";
  return trackpad ? "pan" : "zoom";
}

/**
 * The zoom factor of one Chromium pinch event (ctrl+wheel): a negative deltaY
 * zooms in. Never beyond one wheel notch (ZOOM_STEP) either way, the only
 * bound on a single event, so a free-spinning mouse with Ctrl held zooms no
 * faster per event than a notch.
 */
export function pinchFactor(deltaY: number): number {
  return Math.min(ZOOM_STEP, Math.max(1 / ZOOM_STEP, Math.exp(-deltaY * PINCH_PER_PX)));
}
