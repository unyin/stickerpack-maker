// Scroll on the canvas (SPM-114): what a plain scroll does on the Editor
// canvas. Persisted in the RUST app config like the emoji style; the platform
// default (Pan on macOS, Zoom on Windows and any other platform) is applied by
// the core, so a config without the field arrives here already defaulted. The
// module keeps the live value the stage reads on every wheel event.

import { setScrollMode, type ScrollMode } from "./api";

/** The choices in display order; the settings view builds its options from this. */
export const SCROLL_MODE_CHOICES: readonly { value: ScrollMode; label: string }[] = [
  { value: "adaptive", label: "Adaptive (guess mouse or trackpad)" },
  { value: "pan", label: "Pan (scroll moves the canvas)" },
  { value: "zoom", label: "Zoom (scroll zooms)" },
];

/** The value set matches the Rust enum; anything else is the Windows default. */
export function parseScrollMode(value: string): ScrollMode {
  return SCROLL_MODE_CHOICES.find((c) => c.value === value)?.value ?? "zoom";
}

let current: ScrollMode = "zoom";

export function getScrollMode(): ScrollMode {
  return current;
}

/** Seed the live value without touching the config (boot). */
export function applyScrollMode(mode: ScrollMode): void {
  current = mode;
}

/** Choose from Settings: persist first, then apply, so a failed write changes nothing. */
export async function chooseScrollMode(mode: ScrollMode): Promise<void> {
  const state = await setScrollMode(mode);
  applyScrollMode(state.scrollMode);
}
