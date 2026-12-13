// Regression test SPM-102 (owner finding, 2026-12-02): a disabled control must
// show its blocker reason on hover again. Tip puts the reason on a disabled
// control as the native `title` (owner decision CMT-837), but the shadcn
// Button and NativeSelect carried `disabled:pointer-events-none`, so the pointer
// fell through to the parent and the title never showed. The check is the hit
// test: the element under the control's centre is the control (or inside it).
import { expect } from "bun:test";
import { e2e } from "./harness/test";
import { FILES, KEYS } from "./harness/platform-text";
import { FIX } from "./harness/editor";
import { Pm } from "./harness/pack-manager";
import type { Locator, Page } from "playwright-core";

/** Scrolls `control` into view and checks it is disabled, has the exact `reason` as its title, and receives the pointer at its centre. */
async function expectHoverable(control: Locator, name: string, reason: string): Promise<void> {
  await control.scrollIntoViewIfNeeded();
  // A disabled Button shows the styled tooltip (SPM-93: it stays focusable-when-disabled,
  // so the pointer reaches it); any other disabled control keeps the native title.
  const isButton = (await control.getAttribute("data-slot")) === "button" && (await control.getAttribute("data-tooltip")) === reason;
  const r = await control.evaluate((el) => {
    const b = el.getBoundingClientRect();
    const hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
    return {
      disabled: (el as HTMLButtonElement).disabled === true || el.getAttribute("aria-disabled") === "true",
      title: el.getAttribute("title") ?? "",
      tooltip: el.getAttribute("data-tooltip") ?? "",
      ariaDisabled: el.getAttribute("aria-disabled") === "true",
      hit: hit === el || (hit !== null && el.contains(hit)),
      hitName: hit ? `${hit.tagName}.${hit.className}` : "nothing",
      pointerEvents: getComputedStyle(el).pointerEvents,
    };
  });
  expect(r.disabled, `${name} is disabled here`).toBe(true);
  if (isButton) {
    expect(r.title, `${name}: a disabled Button has no native title (the styled tooltip shows)`).toBe("");
    expect(r.tooltip, `${name} carries its reason as its tooltip`).toBe(reason);
  } else {
    expect(r.title, `${name} carries its reason as the title`).toBe(reason);
  }
  expect(r.hit, `${name}: the element under its centre is the control itself, not ${r.hitName} (pointer-events: ${r.pointerEvents})`).toBe(true);
  if (isButton) {
    // The real hover: the popup opens over the disabled button with the exact reason, and a click on it dismisses it.
    const page = control.page();
    await control.hover();
    const popup = page.locator("[data-slot=tooltip-content]");
    await popup.first().waitFor({ state: "visible", timeout: 5000 });
    expect(await popup.allInnerTexts(), `${name}: the styled tooltip text`).toEqual([reason]);
    await popup.first().click();
    await popup.first().waitFor({ state: "detached", timeout: 3000 });
    await page.mouse.move(0, 0);
  }
}

e2e("[SPM-102] Editor: disabled Undo, Redo and Crop take the pointer, so their title can show", async (e) => {
  await e.openImage(FIX.square);
  await expectHoverable(e.btn("Undo"), "Undo", `Undo (${KEYS.undo}) — Nothing to step back to yet`);
  await expectHoverable(e.btn("Redo"), "Redo", `Redo (${KEYS.redo}) — Nothing to step forward to yet`);
  await expectHoverable(e.btn("Crop"), "Crop", "Crop to 512×512 — Everything is already inside the 512×512 box.");
});

e2e("[SPM-108] disabled Live Short Name, Missing Edit and Send dialog controls receive the pointer and explain why", async (e) => {
  const pm = new Pm(e);
  const ids = await pm.run((b) => {
    const pack = b.packs[0];
    pack.status = "live";
    const ids = b.stickerIds(pack.id);
    b.dropStickerFile(ids[1]);
    return ids;
  }, null);
  await pm.showList();
  await pm.openByRowClick("Cats");
  await expectHoverable(pm.shortNameInput, "Short Name", "Locked: a Live pack's Short Name cannot change (Telegram short names are permanent).");
  await pm.tile(ids[1]).click();
  await expectHoverable(pm.panelButton("Edit"), "Edit", "This sticker's file is Missing; replace it first.");
  await pm.tile(ids[0]).click();
  await pm.panelButton("Send to pack…").click();
  await expectHoverable(pm.dialogButton("Send"), "Send", "Choose a pack to send to");
  await pm.dialog.getByRole("button", { name: "New pack…" }).click();
  await expectHoverable(pm.dialog.getByRole("button", { name: "New pack…" }), "New pack…", "Create the pack below first");
  await expectHoverable(pm.dialog.getByRole("button", { name: "Create and select" }), "Create and select", "Enter a Title.");
});

e2e("[SPM-108] on first run disabled Create Library explains the missing folder and a creation in progress", async (e) => {
  const create = e.page.getByRole("button", { name: "Create Library" });
  await e.page.getByText("No default available — choose a folder.").waitFor({ timeout: 5000 });
  const checkCreateReason = async (reason: string) => {
    await expectHoverable(create, "Create Library", reason);
    expect(await create.getAttribute("data-tooltip")).toBe(reason);
  };
  await checkCreateReason("Choose a Library folder first.");

  await e.backend((b) => b.hold("create_library"));
  await e.answerDialog("E:\\Fresh");
  await e.page.getByRole("button", { name: "Choose folder…" }).click();
  await create.click();
  await create.and(e.page.locator("[aria-disabled=true]")).waitFor({ timeout: 5000 });
  await checkCreateReason("Creating the Library…");
  await e.backend((b) => b.release("create_library"));
  await e.page.locator("button.nav-btn[data-active][data-view=editor]").waitFor({ timeout: 5000 });
}, { query: "?library=unconfigured&documents=fail" });

/** Drive dismissal with the mouse, including a real hit test before the popup click. */
async function expectDismissal<T>(pm: Pm, trigger: Locator, state: () => Promise<T>, checkTriggerClick = false): Promise<void> {
  const text = await trigger.getAttribute("data-tooltip");
  expect(text).toBeTruthy();
  const popup = pm.page.locator("[data-slot=tooltip-content][data-open]").filter({ hasText: text! });
  const closed = () => popup.waitFor({ state: "hidden", timeout: 1500 });
  await trigger.hover();
  await popup.waitFor({ timeout: 5000 });
  await pm.page.mouse.move(0, 0);
  await closed();

  await trigger.hover();
  await popup.waitFor({ timeout: 5000 });
  const before = await state();
  const calls = await pm.calls();
  const point = await popup.evaluate((el) => {
    const box = el.getBoundingClientRect();
    const x = box.left + box.width / 2;
    const y = box.top + box.height / 2;
    return { x, y, hit: el.contains(document.elementFromPoint(x, y)) };
  });
  expect(point.hit, text!).toBe(true);
  await pm.page.mouse.click(point.x, point.y);
  await closed();
  await pm.idle();
  expect(await pm.calls()).toEqual(calls);
  expect(await state()).toEqual(before);

  if (checkTriggerClick) {
    await pm.page.mouse.move(0, 0);
    await trigger.hover();
    await popup.waitFor({ timeout: 5000 });
    const beforeTriggerClick = await state();
    const callsBeforeTriggerClick = await pm.calls();
    await trigger.click();
    await closed();
    await pm.idle();
    expect(await pm.calls()).toEqual(callsBeforeTriggerClick);
    expect(await state()).toEqual(beforeTriggerClick);
  }
}

e2e("[SPM-108] Pack list Open, Delete, badge and grip tooltips dismiss on popup click and move away", async (e) => {
  const pm = new Pm(e);
  await pm.showList();
  const cats = pm.row("Cats");
  const state = async () => ({ rows: await pm.rows(), pack: await pm.packRoot.isVisible(), dialog: await pm.dialog.isVisible() });
  await expectDismissal(pm, cats.locator(".pm-pack-open"), state);
  await expectDismissal(pm, cats.getByRole("button", { name: "Delete" }), state);
  await expectDismissal(pm, cats.locator(".pm-status-cell [data-slot=badge]"), state);
  await expectDismissal(pm, cats.locator(".pm-grip"), state);
  expect(await pm.listRoot.isVisible()).toBe(true);
});

e2e("[SPM-108] Refresh and Missing sticker tooltips dismiss without clicking through, and clicking a Missing sticker does not pick it", async (e) => {
  const pm = new Pm(e);
  const ids = await pm.run((b) => {
    const ids = b.stickerIds(b.packs[0].id);
    b.dropStickerFile(ids[1]);
    return ids;
  }, null);
  await pm.showList();
  await pm.openByRowClick("Cats");
  const state = async () => ({ tiles: await pm.tiles(), notice: await pm.notice(), dialog: await pm.dialog.isVisible() });
  await expectDismissal(pm, pm.refreshButton, state);
  await pm.thumbTile.click();
  await pm.panelButton("Create…").click();
  await pm.clickDialog("From a copy of a sticker…");
  await expectDismissal(pm, pm.dialog.locator("figure.missing"), async () => ({
    title: await pm.dialogTitle(),
    ...(await state()),
  }), true);
});

e2e("[SPM-102] Editor: Save and the Long/Short side select take the pointer while disabled (busy)", async (e) => {
  await e.openImage(FIX.square);
  await e.backend((b) => b.hold("editor_import_image"));
  await e.answerDialog(FIX.small);
  await e.page.locator("button.editor-cell-add").click();
  await e.page.waitForFunction(() => (document.querySelector('button[data-tooltip^="Save"]') as HTMLButtonElement)?.getAttribute("aria-disabled") === "true");
  await expectHoverable(e.btn("Save"), "Save", `Save… (${KEYS.save}) — Save the canvas as a sticker in a pack`);
  await expectHoverable(
    e.page.locator('select[data-slot="native-select"]').first(),
    "the Long/Short side select",
    "Long side — The entered size applies to the image's longest side (Short side: its shortest)",
  );
  await e.backend((b) => b.release("editor_import_image"));
});

e2e("[SPM-102] Pack Manager: a disabled Upload… and a Missing sticker's Open in explorer take the pointer", async (e) => {
  const pm = new Pm(e);
  await pm.run((b) => b.addPackRow("Empty", "empty"), null);
  await pm.showList();
  await pm.openByRowClick("Empty");
  await expectHoverable(pm.uploadButton, "Upload…", "The pack has no stickers yet");
  await pm.thumbTile.click();
  await pm.panelButton("Create…").click();
  await expectHoverable(pm.dialogButton("From a copy of a sticker…"), "From a copy of a sticker…", "This pack has no stickers yet");
  await pm.esc();

  await pm.backToList();
  await pm.openByRowClick("Cats");
  const ids = await pm.run((b) => b.stickerIds(b.packs[0].id), null);
  await pm.run((b, id: number) => b.dropStickerFile(id), ids[1]);
  await pm.refreshButton.click();
  await pm.settle(400);
  await pm.openUploadList();
  await expectHoverable(pm.page.locator(".ul-open").nth(1), FILES.button, "This sticker's file is Missing; replace it first.");
});

// [SPM-93] layout evidence: rendering a Button as disabled (focusable-when-disabled, the styled tooltip) must not change its
// box. For every disabled shadcn Button in `scope` the box is measured as it stands, then again with the disabled state
// stripped (the same button, enabled), and the two must agree within 0.5px.
type BoxFacts = { name: string; disabled: DOMRect; enabled: DOMRect };
async function expectDisabledBoxesUnchanged(page: Page, surface: string, scopeSelector: string): Promise<number> {
  const facts = await page.evaluate((sel) => {
    const scope = document.querySelector(sel)!;
    const isDisabled = (b: Element) => b.getAttribute("aria-disabled") === "true" || (b as HTMLButtonElement).disabled === true;
    const out: unknown[] = [];
    for (const b of scope.querySelectorAll('[data-slot="button"]')) {
      if (!isDisabled(b)) continue;
      const before = b.getBoundingClientRect().toJSON();
      if (before.width === 0 || before.height === 0) continue; // not rendered (a hidden tab's Button)
      const saved = ["aria-disabled", "data-disabled", "disabled"].map((a) => [a, b.getAttribute(a)] as const);
      for (const [a] of saved) b.removeAttribute(a);
      const after = b.getBoundingClientRect().toJSON();
      for (const [a, v] of saved) if (v !== null) b.setAttribute(a, v);
      out.push({ name: (b.textContent || b.getAttribute("aria-label") || b.className).trim().slice(0, 40), disabled: before, enabled: after });
    }
    return out;
  }, scopeSelector) as BoxFacts[];
  for (const f of facts) {
    for (const k of ["x", "y", "width", "height"] as const) {
      expect(Math.abs(f.disabled[k] - f.enabled[k]), `${surface}: "${f.name}" ${k} disabled ${f.disabled[k]} vs enabled ${f.enabled[k]}`).toBeLessThanOrEqual(0.5);
    }
  }
  return facts.length;
}

e2e("[SPM-93] Editor: disabled toolbar and panel Buttons keep their enabled boxes", async (e) => {
  await e.openImage(FIX.square);
  expect(await expectDisabledBoxesUnchanged(e.page, "Editor", "body"), "the Editor shows disabled Buttons (Undo, Redo, Crop)").toBeGreaterThanOrEqual(3);
});

e2e("[SPM-93] Pack Manager: disabled Pack view and Create… dialog Buttons keep their enabled boxes (the Pack list has none at rest)", async (e) => {
  const pm = new Pm(e);
  await pm.run((b) => b.addPackRow("Empty", "empty"), null);
  await pm.showList();
  // The Pack list has no disabled shadcn Button at rest; the pass still checks that none is distorted.
  await expectDisabledBoxesUnchanged(e.page, "Pack list", "body");
  await pm.openByRowClick("Empty");
  expect(await expectDisabledBoxesUnchanged(e.page, "Pack view", "body"), "the empty pack's Upload… is disabled").toBeGreaterThanOrEqual(1);
  await pm.thumbTile.click();
  await pm.panelButton("Create…").click();
  expect(await expectDisabledBoxesUnchanged(e.page, "Create dialog", "[data-slot=dialog-content]"), "the dialog's disabled choice").toBeGreaterThanOrEqual(1);
  await pm.esc();
});

e2e("[SPM-93] Pack Manager: Send to pack's disabled New pack… keeps its enabled box", async (e) => {
  const pm = new Pm(e);
  await pm.showList();
  await pm.openByRowClick("Cats");
  await pm.tile((await pm.run((b) => b.stickerIds(b.packs[0].id), null))[0]).click();
  await pm.panelButton("Send to pack…").click();
  await pm.dialog.getByRole("button", { name: "New pack…" }).click();
  expect(await expectDisabledBoxesUnchanged(e.page, "Send dialog", "[data-slot=dialog-content]"), "New pack… is disabled").toBeGreaterThanOrEqual(1);
});

e2e("[SPM-93] first run: the disabled Create Library keeps its enabled box", async (e) => {
  await e.page.getByText("No default available — choose a folder.").waitFor({ timeout: 5000 });
  expect(await expectDisabledBoxesUnchanged(e.page, "First run", "body"), "Create Library is disabled").toBeGreaterThanOrEqual(1);
}, { query: "?library=unconfigured&documents=fail" });

e2e("[SPM-93] the disabled eyedropper carries data-disabled, so it shows no hover fill", async (e) => {
  await e.openImage(FIX.square);
  const dropper = e.page.locator("button.editor-eyedropper").first();
  const state = () => dropper.evaluate((el) => ({ disabled: (el as HTMLButtonElement).disabled, data: el.hasAttribute("data-disabled") }));
  expect(await state()).toEqual({ disabled: false, data: false });
  await e.backend((b) => b.hold("editor_import_image"));
  await e.answerDialog(FIX.small);
  await e.page.locator("button.editor-cell-add").click();
  await e.page.waitForFunction(() => (document.querySelector("button.editor-eyedropper") as HTMLButtonElement)?.disabled === true);
  expect(await state()).toEqual({ disabled: true, data: true });
  await e.backend((b) => b.release("editor_import_image"));
});
