// Regression test SPM-102 (owner finding, 2026-12-02): a disabled control must
// show its blocker reason on hover again. Tip puts the reason on a disabled
// control as the native `title` (owner decision CMT-837), but the shadcn
// Button and NativeSelect carried `disabled:pointer-events-none`, so the pointer
// fell through to the parent and the title never showed. The check is the hit
// test: the element under the control's centre is the control (or inside it).
import { expect } from "bun:test";
import { e2e } from "./harness/test";
import { FIX } from "./harness/editor";
import { Pm } from "./harness/pack-manager";
import type { Locator } from "playwright-core";

/** Asserts `control` is disabled, has a title, and receives the pointer at its centre. */
async function expectHoverable(control: Locator, name: string): Promise<void> {
  const r = await control.evaluate((el) => {
    const b = el.getBoundingClientRect();
    const hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
    return {
      disabled: (el as HTMLButtonElement).disabled === true,
      title: el.getAttribute("title") ?? "",
      hit: hit === el || (hit !== null && el.contains(hit)),
      hitName: hit ? `${hit.tagName}.${hit.className}` : "nothing",
      pointerEvents: getComputedStyle(el).pointerEvents,
    };
  });
  expect(r.disabled, `${name} is disabled here`).toBe(true);
  expect(r.title.length, `${name} carries its reason as the title`).toBeGreaterThan(0);
  expect(r.hit, `${name}: the element under its centre is the control itself, not ${r.hitName} (pointer-events: ${r.pointerEvents})`).toBe(true);
}

e2e("[SPM-102] Editor: disabled Undo, Redo and Crop take the pointer, so their title can show", async (e) => {
  await e.openImage(FIX.square);
  await expectHoverable(e.btn("Undo"), "Undo");
  await expectHoverable(e.btn("Redo"), "Redo");
  await expectHoverable(e.btn("Crop"), "Crop");
});

e2e("[SPM-102] Editor: Save and the Long/Short side select take the pointer while disabled (busy)", async (e) => {
  await e.openImage(FIX.square);
  await e.backend((b) => b.hold("editor_import_image"));
  await e.answerDialog(FIX.small);
  await e.page.locator("button.editor-cell-add").click();
  await e.page.waitForFunction(() => (document.querySelector('button[data-tooltip^="Save"]') as HTMLButtonElement)?.disabled);
  await expectHoverable(e.btn("Save"), "Save");
  await expectHoverable(e.page.locator('select[data-slot="native-select"]').first(), "the Long/Short side select");
  await e.backend((b) => b.release("editor_import_image"));
});

e2e("[SPM-102] Pack Manager: a disabled Upload… and a Missing sticker's Open in explorer take the pointer", async (e) => {
  const pm = new Pm(e);
  await pm.run((b) => b.addPackRow("Empty", "empty"), null);
  await pm.showList();
  await pm.openByRowClick("Empty");
  await expectHoverable(pm.uploadButton, "Upload…");

  await pm.backToList();
  await pm.openByRowClick("Cats");
  const ids = await pm.run((b) => b.stickerIds(b.packs[0].id), null);
  await pm.run((b, id: number) => b.dropStickerFile(id), ids[1]);
  await pm.refreshButton.click();
  await pm.settle(400);
  await pm.openUploadList();
  await expectHoverable(pm.page.locator(".ul-open").nth(1), "Open in explorer");
});
