// Native-picker seam for the real-app e2e suite (SPM-110, W5).
//
// Every native picker in the app goes through `openNativePicker`, not the
// plugin's `open` directly: a WebDriver run cannot operate the OS dialogs.
//
// The e2e-seams build marks the webview with `window.__SPM_E2E_SEAMS__ = true`
// as an initialization script that runs BEFORE any page script
// (src-tauri/src/lib.rs `build_main_window`, under the `e2e-seams` cargo
// feature). In a normal or release build the flag is undefined and this
// wrapper is exactly the plugin `open` that shipped before it — not one IPC
// call is made (the earlier one-shot probe command was a failing invoke on
// the first picker of every plain build).
//
// A build with the Rust `e2e-seams` feature (src-tauri/src/e2e_seams.rs)
// additionally answers from the `SPM_E2E_DIALOG_ANSWERS` file the test
// runner controls: `e2e_dialog_open` pops the next answer (a string, an
// array for multi-select, or null for cancel) instead of opening a dialog.

import { invoke } from "@tauri-apps/api/core";
import { open, type OpenDialogOptions } from "@tauri-apps/plugin-dialog";

declare global {
  interface Window {
    /**
     * Set (to true) only by the e2e-seams build's initialization script,
     * before any page script runs. Undefined in every other build.
     */
    __SPM_E2E_SEAMS__?: boolean;
  }
}

/**
 * Whether the e2e seam build is answering pickers: the flag its
 * initialization script set before any page script ran. Read per call, so
 * nothing is cached and a test can flip the flag. Outside a webview — every
 * unit test, a plain browser — `window` is not the webview's or does not
 * exist, the flag is undefined, and every picker goes to the real dialog.
 */
export function seamEnabled(): boolean {
  return typeof window !== "undefined" && window.__SPM_E2E_SEAMS__ === true;
}

/**
 * Open a native picker (single or multi select) through the plugin, unless
 * the e2e seam build is answering. The seam returns whatever `open` would
 * have returned; the caller normalizes it exactly as before.
 */
export function openNativePicker(options: OpenDialogOptions): Promise<unknown> {
  return seamEnabled()
    ? invoke<unknown>("e2e_dialog_open")
    : open(options);
}
