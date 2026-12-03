// Native-picker seam for the real-app e2e suite (SPM-110, W5).
//
// Every native picker in the app goes through `openNativePicker`, not the plugin's
// `open` directly: a WebDriver run cannot operate the OS dialogs. In a
// normal or release build the seam command does not exist, the probe rejects
// (or resolves false in tests), and the call is exactly the plugin `open`
// that shipped before this wrapper.
//
// A build with the Rust `e2e-seams` feature (src-tauri/src/e2e_seams.rs)
// additionally answers from the `SPM_E2E_DIALOG_ANSWERS` file the test
// runner controls: `e2e_dialog_open` pops the next answer (a string, an
// array for multi-select, or null for cancel) instead of opening a dialog.

import { invoke } from "@tauri-apps/api/core";
import { open, type OpenDialogOptions } from "@tauri-apps/plugin-dialog";

/**
 * Whether the e2e seam answered pickers on this build. Probed once and
 * cached: outside Tauri, in every unit test and the release build, the
 * command is absent and the probe rejects, so every later picker goes
 * straight to the real dialog without another round trip.
 */
let seamProbe: Promise<boolean> | null = null;

function seamEnabled(): Promise<boolean> {
  seamProbe ??= invoke<boolean>("e2e_seam_enabled").then(
    (enabled) => enabled === true,
    () => false,
  );
  return seamProbe;
}

/**
 * Open a native picker (single or multi select) through the plugin, unless
 * the e2e seam build is answering. The seam returns whatever `open` would
 * have returned; the caller normalizes it exactly as before.
 */
export function openNativePicker(options: OpenDialogOptions): Promise<unknown> {
  return seamEnabled().then((enabled) =>
    enabled
      ? invoke<unknown>("e2e_dialog_open")
      : open(options),
  );
}
