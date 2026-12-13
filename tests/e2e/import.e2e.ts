// Checklist "Import and canvas" (SPEC §6): the Paste button's clipboard read
// (item 6's Paste; the real WebView2 clipboard stays the owner's) and the
// 2000×2000 import cap on the two paths that were never pressed (item 38):
// Add image as layer… and the Paste button. Open image's own cap question is
// #38c, and the Paste button's empty-clipboard refusal is #44; neither is
// repeated here.
//
// The clipboard is the browser's: `navigator.clipboard.read` is replaced for
// these cases with what a clipboard holding one image answers (the same
// in-memory stand-in the paste shortcut's synthetic event uses; headless
// Chromium cannot be relied on to hold a PNG across a real write). What is
// asserted is the app's own work on those bytes — the probe, the cap
// question, the decode, the layer and the history — never the stub.
import { expect } from "bun:test";
import { e2e } from "./harness/test";
import { KEYS } from "./harness/platform-text";
import { FIX, type Ed } from "./harness/editor";

/**
 * Put one of the fake disk's images on the clipboard, as `navigator.clipboard.read` reports it
 * (the Paste button's one source of an image; SPEC §6 says copied FILES are Ctrl+V's alone).
 */
async function clipboardImage(e: Ed, path: string): Promise<void> {
  await e.page.evaluate((p) => {
    const file = (window as any).__e2e.backend.files.get(p);
    const blob = new Blob([file.bytes], { type: file.mime });
    (navigator.clipboard as any).read = async () => [{ types: [file.mime], getType: async () => blob }];
  }, path);
}

/** The cap question's own locator (the shared two-option dialog). */
const dialog = (e: Ed) => e.page.locator("[data-slot=dialog-content]");

e2e("[#6c] the Paste button: a clipboard image becomes a selected \"Pasted image\" layer as one undo step, and a clipboard the webview refuses says why and adds nothing", async (e) => {
  await e.openImage(FIX.photo);
  expect(await e.activeToolTab()).toBe("Select");
  const paste = e.btn(`Paste (${KEYS.paste})`);
  expect(await paste.isEnabled()).toBe(true);

  // ---- an image on the clipboard: the real handler pastes it ----
  await clipboardImage(e, FIX.small); // 64x48
  await paste.click();
  await e.page.waitForFunction(() => document.querySelectorAll(".editor-layers-list li").length === 2);
  const pasted = (await e.layers())[1];
  expect(pasted.name, "the layer's own name (SPEC §6)").toBe("Pasted image");
  expect(pasted.kind.trim()).toBe("Image");
  expect(pasted.selected, "the paste is selected").toBe(true);
  const layer = (await e.sessionDoc()).layers[1];
  expect([layer.w, layer.h], "native size, not the canvas size").toEqual([64, 48]);
  expect([layer.transform.x, layer.transform.y], "centred: round((512-64)/2), round((512-48)/2)").toEqual([224, 232]);
  expect(await e.actions(), "one undo step").toEqual(["Opened image", "Paste image"]);
  // one step, untied: a single Undo takes the pasted layer away and Redo brings it back
  await e.btn("Undo").click();
  expect(await e.until(() => e.layers(), (l) => l.length === 1), "one Undo removes exactly the paste").toHaveLength(1);
  await e.btn("Redo").click();
  expect(await e.until(() => e.layers(), (l) => l.length === 2)).toHaveLength(2);

  // ---- the webview refuses the read: the line says so and nothing is added ----
  await e.page.evaluate(() => {
    (navigator.clipboard as any).read = async () => {
      throw new Error("NotAllowedError: the user denied clipboard read permission");
    };
  });
  await paste.click();
  const refusal = `The clipboard can't be read here: press ${KEYS.paste} to paste an image.`;
  expect(await e.until(() => e.say(), (t) => t === refusal)).toBe(refusal);
  expect(await e.layers(), "no layer from a refused read").toHaveLength(2);
  expect(await e.actions()).toEqual(["Opened image", "Paste image"]);
});

e2e("[#38d] the import cap holds for Add image as layer… and for the Paste button: Cancel adds nothing, Scale to fit loads the longest side at 2000 px with the aspect kept", async (e) => {
  await e.openImage(FIX.photo);
  const dlg = dialog(e);
  const add = e.page.locator("button.editor-cell-add");
  const addImage = async (path: string) => {
    await e.answerDialog(path);
    await add.click();
  };

  // ---- Add image as layer…: 2100x300 asks; Cancel refuses ----
  await addImage(FIX.huge);
  await dlg.waitFor();
  expect(await dlg.locator("h2").innerText()).toBe("Image too large");
  expect(await dlg.locator("p").first().innerText()).toBe("This image is 2100×300, larger than 2000×2000.");
  expect((await dlg.locator("button").allInnerTexts()).map((t) => t.trim())).toEqual(["Scale to fit", "Cancel"]);
  await dlg.locator("button:has-text('Cancel')").click();
  await e.settle(300);
  expect(await e.layers(), "Cancel adds nothing at all").toHaveLength(1);
  expect(await e.actions()).toEqual(["Opened image"]);
  expect(await e.say(), "a refusal is not an error line").toBe("");

  // ---- Add image as layer…: Scale to fit ----
  await addImage(FIX.huge);
  await dlg.waitFor();
  await dlg.locator("button:has-text('Scale to fit')").click();
  await e.page.waitForFunction(() => document.querySelectorAll(".editor-layers-list li").length === 2);
  const added = (await e.sessionDoc()).layers[1];
  expect(added.name).toBe("huge.png");
  // import::fit_within (src-tauri/src/editor/import.rs:104): round(side * 2000 / 2100)
  expect([added.w, added.h], "longest side 2000, the 7:1 aspect kept").toEqual([2000, 286]);
  expect(await e.actions()).toEqual(["Opened image", "Add image as layer"]);

  // ---- the Paste button, same cap: Cancel refuses ----
  const paste = e.btn(`Paste (${KEYS.paste})`);
  await clipboardImage(e, FIX.huge);
  await paste.click();
  await dlg.waitFor();
  expect(await dlg.locator("h2").innerText()).toBe("Image too large");
  expect(await dlg.locator("p").first().innerText()).toBe("This image is 2100×300, larger than 2000×2000.");
  await dlg.locator("button:has-text('Cancel')").click();
  await e.settle(300);
  expect(await e.layers(), "Cancel pastes nothing").toHaveLength(2);
  expect(await e.actions()).toEqual(["Opened image", "Add image as layer"]);

  // ---- the Paste button, same cap: Scale to fit ----
  await paste.click();
  await dlg.waitFor();
  await dlg.locator("button:has-text('Scale to fit')").click();
  await e.page.waitForFunction(() => document.querySelectorAll(".editor-layers-list li").length === 3);
  const pasted = (await e.sessionDoc()).layers[2];
  expect(pasted.name).toBe("Pasted image");
  expect([pasted.w, pasted.h]).toEqual([2000, 286]);
  expect(await e.actions()).toEqual(["Opened image", "Add image as layer", "Paste image"]);
});
