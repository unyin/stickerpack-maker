import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// SPEC §6 window: the app opens at 1350×1000 and cannot be made smaller than
// 1100×600 (the Editor's layout floor). Tauri reads these from tauri.conf.json;
// tests/e2e/window.e2e.ts runs the app at both sizes from the same file.
test("[SPM-108] the main window opens at 1350×1000 with a 1100×600 minimum", () => {
  const conf = JSON.parse(readFileSync(join(import.meta.dir, "..", "src-tauri", "tauri.conf.json"), "utf8"));
  const windows = conf.app.windows;
  expect(windows).toHaveLength(1);
  expect(windows[0]).toMatchObject({ label: "main", width: 1350, height: 1000, minWidth: 1100, minHeight: 600 });
});
