// The e2e picker seam's flag logic (SPM-110, W5): the seams build's
// initialization script sets window.__SPM_E2E_SEAMS__ before any page
// script runs, and ONLY then do pickers call the seam command — a plain
// build makes no seam IPC at all, not even a probe.
import { afterEach, expect, mock, test } from "bun:test";

const calls: Array<{ cmd: string; args?: Record<string, unknown> }> = [];
mock.module("@tauri-apps/api/core", () => ({
  invoke: async (cmd: string, args?: Record<string, unknown>) => {
    calls.push({ cmd, args });
    return null;
  },
  Channel: class {},
}));

const dialogCalls: Array<Record<string, unknown>> = [];
mock.module("@tauri-apps/plugin-dialog", () => ({
  open: async (opts: Record<string, unknown>) => {
    dialogCalls.push(opts);
    return "C:\\picked\\folder";
  },
}));

const seam = await import("../src/dialog-seam");

/** The webview the page script would see (the flag is read per call). */
function fakeWindow(flag: unknown): void {
  (globalThis as { window?: unknown }).window = { __SPM_E2E_SEAMS__: flag };
}

afterEach(() => {
  delete (globalThis as { window?: unknown }).window;
});

test("without the window object every picker goes to the plugin dialog", async () => {
  delete (globalThis as { window?: unknown }).window;
  calls.length = 0;
  dialogCalls.length = 0;
  const picked = await seam.openNativePicker({ directory: true });
  expect(picked).toBe("C:\\picked\\folder");
  expect(calls).toEqual([]);
  expect(dialogCalls).toEqual([{ directory: true }]);
});

test("without the flag every picker goes to the plugin dialog (no seam IPC)", async () => {
  fakeWindow(undefined);
  calls.length = 0;
  dialogCalls.length = 0;
  await seam.openNativePicker({ directory: true });
  expect(calls).toEqual([]);
  expect(dialogCalls).toEqual([{ directory: true }]);
});

test("the flag routes pickers to the seam command instead of the dialog", async () => {
  fakeWindow(true);
  calls.length = 0;
  dialogCalls.length = 0;
  const picked = await seam.openNativePicker({ directory: true });
  expect(picked).toBe(null);
  expect(calls).toEqual([{ cmd: "e2e_dialog_open", args: undefined }]);
  expect(dialogCalls).toEqual([]);
});

test("a flag that is not exactly true does not count", async () => {
  fakeWindow("true");
  calls.length = 0;
  dialogCalls.length = 0;
  await seam.openNativePicker({ directory: true });
  expect(calls).toEqual([]);
  expect(dialogCalls).toEqual([{ directory: true }]);
});
