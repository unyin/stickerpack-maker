// Checklist item 8: drag-and-drop of an image file (the Tauri drag-drop event
// is emitted by the fake native side; a real Explorer drag stays the owner's).
import { expect } from "bun:test";
import { e2e } from "./harness/test";
import { FIX, type Ed } from "./harness/editor";

const drag = (e: Ed, name: "enter" | "over" | "drop" | "leave", paths: string[] = [FIX.small]) =>
  e.page.evaluate(([n, p]) => (window as any).__e2e.emit(`tauri://drag-${n}`, { paths: p, position: { x: 400, y: 300 } }), [name, paths] as const).then(() => e.settle(120));

const importCalls = async (e: Ed) => (await e.calls()).filter((c) => c === "editor_import_image").length;

e2e("[#8a] a file dragged onto the empty Editor shows the drop outline; dropping opens it", async (e) => {
  expect(await e.page.locator(".editor-empty.drop-target").count()).toBe(0);
  await drag(e, "enter");
  expect(await e.page.locator(".editor-empty.drop-target").count()).toBe(1);
  await drag(e, "over");
  expect(await e.page.locator(".editor-empty.drop-target").count()).toBe(1);
  await drag(e, "leave");
  expect(await e.page.locator(".editor-empty.drop-target").count()).toBe(0);
  await drag(e, "enter");
  await drag(e, "drop", [FIX.photo]);
  await e.page.waitForSelector(".editor-layers-list li");
  expect(await e.page.locator(".editor-empty.drop-target").count()).toBe(0);
  expect((await e.layers()).map((l) => l.name)).toEqual(["photo.png"]);
  expect(await importCalls(e)).toBe(1);
});

e2e("[#8b] a file dragged onto an open session outlines the canvas and asks what to do (Add as layer / Open instead / Cancel)", async (e) => {
  await e.openImage(FIX.photo);
  await drag(e, "enter");
  expect(await e.page.locator(".editor-canvas.drop-target").count()).toBe(1);
  await drag(e, "leave");
  expect(await e.page.locator(".editor-canvas.drop-target").count()).toBe(0);
  await drag(e, "drop", [FIX.small]);
  const dialog = e.page.locator("[data-slot=dialog-content]");
  await dialog.waitFor();
  expect(await dialog.locator("h2").innerText()).toBe("Dropped image");
  expect(await dialog.innerText()).toContain("What should happen to “small.png”?");
  expect((await dialog.locator("button").allInnerTexts()).map((t) => t.trim())).toEqual(["Add as layer", "Open instead", "Cancel"]);
  await dialog.locator("button:has-text('Add as layer')").click();
  await e.page.waitForFunction(() => document.querySelectorAll(".editor-layers-list li").length === 2);
  expect(await e.say()).toBe("Added “small.png” as a layer.");
  expect((await e.layers()).map((l) => l.name)).toEqual(["photo.png", "small.png"]);
  // an unsupported file says so
  await drag(e, "drop", ["C:\\fixtures\\notes.txt"]);
  expect(await e.say()).toBe("Can't open “notes.txt”: the Editor opens PNG, JPEG and WEBP files.");
});

e2e("[#8c] a drop is refused while a dialog is open: no outline, no open, no second dialog", async (e) => {
  await e.openImage(FIX.photo);
  await e.page.keyboard.press("ControlOrMeta+s");
  await e.page.waitForSelector("[data-slot=dialog-content] h2:has-text('Save sticker')");
  const before = await importCalls(e);
  await drag(e, "enter");
  await drag(e, "over");
  expect(await e.page.locator(".editor-canvas.drop-target").count(), "no outline under a dialog").toBe(0);
  await drag(e, "drop", [FIX.small]);
  await e.idle();
  expect(await e.page.locator("[data-slot=dialog-content]").count()).toBe(1);
  expect(await e.page.locator("[data-slot=dialog-content] h2").innerText()).toBe("Save sticker");
  expect(await importCalls(e)).toBe(before);
  expect((await e.layers()).length).toBe(1);
  // positive follow-up: with the dialog closed the same drop is handled (the listener is alive), and the refused
  // drop did not leave anything queued behind it
  await e.page.locator("[data-slot=dialog-content] button:has-text('Cancel')").click();
  await drag(e, "drop", [FIX.small]);
  await e.page.waitForSelector("[data-slot=dialog-content] h2:has-text('Dropped image')");
  await e.idle();
  expect(await e.page.locator("[data-slot=dialog-content]").count()).toBe(1);
  expect(await importCalls(e)).toBe(before);
});

e2e("[#8d] after several app-tab switches a drop opens the file once, not several times", async (e) => {
  for (let i = 0; i < 4; i++) {
    await e.tab("Pack Manager");
    await e.tab("Editor");
  }
  await e.tab("Settings");
  await e.tab("Editor");
  await drag(e, "enter");
  await drag(e, "drop", [FIX.photo]);
  await e.page.waitForSelector(".editor-layers-list li");
  await e.idle();
  expect(await importCalls(e)).toBe(1);
  expect((await e.calls()).filter((c) => c === "editor_probe_image").length).toBe(1);
  expect((await e.layers()).length).toBe(1);
  // and on an open session: one question, one dialog
  for (let i = 0; i < 3; i++) {
    await e.tab("Pack Manager");
    await e.tab("Editor");
  }
  await drag(e, "drop", [FIX.small]);
  await e.page.waitForSelector("[data-slot=dialog-content]");
  await e.idle();
  expect(await e.page.locator("[data-slot=dialog-content]").count()).toBe(1);
  await e.page.locator("[data-slot=dialog-content] button:has-text('Cancel')").click();
  await e.idle();
  expect(await e.page.locator("[data-slot=dialog-content]").count(), "Cancel leaves no second dialog queued").toBe(0);
});
