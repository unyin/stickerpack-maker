// Checklist item 43: Fast Refresh. The dev server (the harness's own Vite) is running with an Editor session
// open; a label in a .tsx under src/views/editor/ is edited on disk and restored afterwards.
import { expect } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { e2e } from "./harness/test";
import { FIX, type Ed } from "./harness/editor";
import { applyTemporaryEdit, REPO, restorePendingEdit } from "./harness";

const FILE = join(REPO, "src/views/editor/LayersPanel.tsx");
const OLD = "Add image as layer…\n          </Button>";
const NEW = "Add image as layer… (hot)\n          </Button>";

e2e("[#43] editing a label in src/views/editor/*.tsx hot-swaps it without a reload and keeps the session and its undo state", async (e: Ed) => {
  const original = readFileSync(FILE, "utf8");
  expect(original, "the label to edit is where the test expects it").toContain(OLD);
  const log: string[] = [];
  e.page.on("console", (m) => log.push(m.text()));
  e.page.on("framenavigated", () => log.push("NAVIGATED"));
  try {
    await e.openImage(FIX.photo);
    await e.dragDoc([256, 256], [290, 280]);
    await e.layerTab("Layers");
    // state that must survive: layers, the undo trail, the left tab, a half-typed side length, the view
    await e.toolTab("Effects");
    await e.page.locator("input.editor-side-input[type=number]").first().fill("77");
    const trail = await e.actions();
    const view = await e.view();
    await e.settle(800); // let the dev server's file watcher settle before the edit
    await e.page.evaluate(() => ((window as any).__reloadMarker = "still-here"));
    expect(await e.page.locator("button.editor-cell-add").innerText()).toBe("Add image as layer…");

    applyTemporaryEdit(FILE, (text) => text.replace(OLD, NEW));
    await e.page.waitForFunction(() => document.querySelector("button.editor-cell-add")?.textContent?.includes("(hot)"), undefined, { timeout: 20_000 });

    // hot-swapped: same page, same session
    expect(await e.page.evaluate(() => (window as any).__reloadMarker), "no page reload").toBe("still-here");
    expect(log.filter((l) => l === "NAVIGATED" || /page reload/i.test(l)), "Vite did not full-reload").toEqual([]);
    expect(log.some((l) => /hot updated/.test(l)), "Vite announced a hot update").toBe(true);
    expect(await e.page.locator("button.editor-cell-add").innerText()).toBe("Add image as layer… (hot)");
    expect(await e.actions()).toEqual(trail);
    expect((await e.layers()).length).toBe(1);
    expect(await e.undoEnabled()).toBe(true);
    expect(await e.activeToolTab()).toBe("Effects");
    expect(await e.page.locator("input.editor-side-input[type=number]").first().inputValue()).toBe("77");
    const after = await e.view();
    expect(after.scale).toBeCloseTo(view.scale, 5);
    // the session still works: undo, then redo
    await e.btn("Undo").click();
    expect(await e.currentAction()).toBe("Opened image");
    await e.btn("Redo").click();
    expect(await e.currentAction()).toBe("Move layer");
  } finally {
    restorePendingEdit();
  }
  // restored on disk, and the page follows it back
  expect(readFileSync(FILE, "utf8")).toBe(original);
  await e.page.waitForFunction(() => document.querySelector("button.editor-cell-add")?.textContent === "Add image as layer…", undefined, { timeout: 20_000 });
  expect(await e.page.evaluate(() => (window as any).__reloadMarker)).toBe("still-here");
});
