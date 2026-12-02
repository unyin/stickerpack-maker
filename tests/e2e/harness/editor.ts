// Page helpers for driving the Editor through its real UI. Assertions go
// through what the owner sees (DOM text, titles, disabled flags, focus); the
// only window hook used is the read-only controller handle, for the stage's
// zoom/pan (mouse positions) and pixel read-back.
import type { Locator, Page } from "playwright-core";
import type { App } from "./index";
import { ACTIVE_TAB } from "./index";

export const FIX = {
  photo: "C:\\fixtures\\photo.png", // 300x200
  odd: "C:\\fixtures\\odd.png", // 333x177
  big: "C:\\fixtures\\big.png", // 1000x800
  small: "C:\\fixtures\\small.png", // 64x48
  square: "C:\\fixtures\\square.png", // 512x512
  webp: "C:\\fixtures\\sticker.webp", // 400x300
  huge: "C:\\fixtures\\huge.png", // 2100x300 (over the 2000 import cap)
  wide: "C:\\fixtures\\wide.png", // 512x300
};

export type Tab = "Editor" | "Pack Manager" | "Settings";

export class Ed {
  readonly page: Page;
  constructor(readonly app: App) {
    this.page = app.page;
  }

  // ---- backend steering ----
  /** Queue what the next native picker answers. */
  async answerDialog(...answers: unknown[]): Promise<void> {
    await this.page.evaluate((a) => (window as any).__e2e.backend.dialogAnswers.push(...a), answers);
  }
  /** Run code against the fake backend in the page. */
  backend<T>(fn: (b: any) => T): Promise<Awaited<T>> {
    return this.page.evaluate(`(${fn.toString()})(window.__e2e.backend)`) as Promise<Awaited<T>>;
  }
  /** Force the encoded sizes the next saves report (bytes per format). */
  setSizes(sizes: { png?: number[]; webp?: number[] }): Promise<void> {
    return this.page.evaluate((s) => void ((window as any).__e2e.backend.forcedSizes = s), sizes);
  }
  async calls(): Promise<string[]> {
    return this.backend((b) => b.calls.map((c: any) => c.cmd));
  }
  /** The metadata header of every call of `cmd` so far, parsed (pixel commands carry their request there). */
  async metas(cmd: string): Promise<any[]> {
    return this.page.evaluate(
      (name) => (window as any).__e2e.backend.calls.filter((c: any) => c.cmd === name).map((c: any) => Object.values(c.meta ?? {}).map((v: any) => JSON.parse(v))[0]),
      cmd,
    );
  }

  // ---- shell ----
  async tab(name: Tab): Promise<void> {
    await this.page.click(`button.nav-btn:has-text("${name}")`);
    await this.page.waitForSelector(`${ACTIVE_TAB}:has-text("${name}")`);
    await this.settle();
  }
  async activeTab(): Promise<string> {
    return (await this.page.locator(ACTIVE_TAB).first().innerText()).trim();
  }
  /**
   * Waits until nothing is in flight: the fake backend's IPC call log has stopped growing for several polls and two
   * animation frames have passed. Used before asserting that something did NOT happen, so the absence is read after
   * the app has had every chance (a follow-up command, a re-render) rather than after a fixed sleep.
   */
  async idle(): Promise<void> {
    await this.page.evaluate(async () => {
      const calls = () => (window as any).__e2e.backend.calls.length as number;
      let last = -1;
      let stable = 0;
      for (let i = 0; i < 100 && stable < 4; i++) {
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        await new Promise((r) => setTimeout(r, 30));
        const n = calls();
        stable = n === last ? stable + 1 : 0;
        last = n;
      }
    });
  }
  async settle(ms = 120): Promise<void> {
    await this.page.waitForTimeout(ms);
  }

  // ---- locators ----
  /** A button by the start of its title (the tooltip text before the dash). */
  btn(titleStart: string): Locator {
    return this.page.locator(`button[data-tooltip^="${titleStart}"]`).first();
  }
  tool(name: string): Locator {
    return this.page.locator(`.editor-tool-list button[data-tooltip^="${name} ("], .editor-tool-list button[data-tooltip^="${name} —"]`).first();
  }
  get message(): Locator {
    return this.page.locator("p.editor-message");
  }
  async say(): Promise<string> {
    return ((await this.message.innerText()) ?? "").trim();
  }
  /** The note's own text, without the "Show in Pack Manager" link button appended to it. */
  async note(): Promise<string> {
    return this.message.evaluate((p) => {
      const c = p.cloneNode(true) as HTMLElement;
      c.querySelectorAll("button").forEach((b) => b.remove());
      return (c.textContent ?? "").trim();
    });
  }
  field(label: string): Locator {
    return this.page.locator(`[aria-label="${label}"]`).first();
  }

  // ---- sessions ----
  async openImage(path: string, opts: { dialogs?: boolean } = {}): Promise<void> {
    await this.answerDialog(path);
    await this.page.locator(".editor-empty:not([hidden]) button.primary, .editor-toolbar button:has-text('Open image')").first().click();
    if (opts.dialogs) return;
    await this.page.waitForSelector(".editor-workspace:not([hidden]) .editor-layers-list li", { state: "attached" });
    await this.page.waitForSelector(".editor-workspace:not([hidden])");
    await this.settle(250);
  }
  /**
   * The tooltip text of a control, in full. Enabled controls carry it as `data-tooltip` (Tip, SPEC §2) and show it in
   * the styled Tooltip; disabled controls and the imperative Editor islands keep the native `title`.
   */
  async title(loc: Locator): Promise<string> {
    return (await loc.getAttribute("data-tooltip")) ?? (await loc.getAttribute("title")) ?? "";
  }
  /** Hover a control and return the text of the styled Tooltip that opens (SPEC §2; the 500 ms delay is waited out). */
  async hoverTip(loc: Locator): Promise<string> {
    await this.page.mouse.move(0, 0);
    await loc.hover();
    const tip = this.page.locator("[data-slot=tooltip-content]");
    await tip.first().waitFor({ state: "visible", timeout: 5000 });
    return ((await tip.last().innerText()) ?? "").trim();
  }
  /** The font picker: its input and its option list (shadcn Command in a `data-picker=font` root). */
  get fontPicker(): { input: Locator; popup: Locator; options: Locator } {
    return {
      input: this.page.locator("[data-picker=font] input"),
      popup: this.page.locator("[data-picker-popup=font]"),
      options: this.page.locator("[data-picker-popup=font] [cmdk-item]"),
    };
  }

  // ---- layers / actions ----
  async layers(): Promise<{ id: string; kind: string; name: string; selected: boolean }[]> {
    return this.page.$$eval(".editor-layers-list li", (lis) =>
      lis.map((li) => ({
        id: li.getAttribute("data-layer-id") ?? "",
        kind: li.querySelector(".editor-layer-kind")?.textContent ?? "",
        name: li.querySelector(".editor-layer-name")?.textContent ?? "",
        selected: li.classList.contains("selected") || li.classList.contains("is-selected") || li.getAttribute("aria-selected") === "true",
      })),
    );
  }
  async actions(): Promise<string[]> {
    return this.page.$$eval(".editor-actions-list li:not(.editor-actions-empty):not(.editor-actions-fill)", (lis) =>
      lis.map((li) => (li.firstChild?.textContent ?? "").trim()),
    );
  }
  async currentAction(): Promise<string> {
    return this.page.$eval(".editor-actions-list li.is-current", (li) => (li.firstChild?.textContent ?? "").trim());
  }
  async undoEnabled(): Promise<boolean> {
    return !(await this.btn("Undo").isDisabled());
  }
  async redoEnabled(): Promise<boolean> {
    return !(await this.btn("Redo").isDisabled());
  }
  async layerTab(name: "Layers" | "Actions" | "Emoji"): Promise<void> {
    await this.page.click(`#editor-layer-tab-${name.toLowerCase()}`);
  }
  async toolTab(name: "Select" | "Paint" | "Effects" | "Text"): Promise<void> {
    await this.page.click(`#editor-tool-tab-${name.toLowerCase()}`);
  }
  async activeToolTab(): Promise<string> {
    return this.page.$eval('.editor-tools [role=tab][aria-selected="true"]', (b) => b.textContent ?? "");
  }
  async activeLayerTab(): Promise<string> {
    return this.page.$eval('.editor-layers [role=tab][aria-selected="true"]', (b) => b.textContent ?? "");
  }
  async readout(): Promise<string> {
    return (await this.page.locator(".editor-readout").innerText()).trim();
  }
  async dirty(): Promise<boolean> {
    return this.page.locator(".editor-dirty").isVisible();
  }
  async zoomText(): Promise<string> {
    return (await this.page.locator(".editor-zoom").innerText()).trim();
  }

  // ---- stage geometry (the one place the controller hook is read) ----
  async view(): Promise<{ scale: number; x: number; y: number }> {
    return this.page.evaluate(() => (globalThis as any).__spmController.stage.view());
  }
  async canvasRect(): Promise<{ x: number; y: number; width: number; height: number }> {
    const r = await this.page.locator(".editor-canvas .konvajs-content").boundingBox();
    return r!;
  }
  /** Document pixel -> client coordinates. */
  async toClient(dx: number, dy: number): Promise<{ x: number; y: number }> {
    const v = await this.view();
    const r = await this.canvasRect();
    return { x: r.x + v.x + dx * v.scale, y: r.y + v.y + dy * v.scale };
  }
  async dragDoc(
    from: [number, number],
    to: [number, number],
    o: { steps?: number; shift?: boolean; alt?: boolean; button?: "left" | "middle" | "right"; release?: boolean } = {},
  ): Promise<void> {
    const a = await this.toClient(...from);
    const b = await this.toClient(...to);
    const m = this.page.mouse;
    if (o.shift) await this.page.keyboard.down("Shift");
    if (o.alt) await this.page.keyboard.down("Alt");
    await m.move(a.x, a.y);
    await m.down({ button: o.button ?? "left" });
    await m.move(b.x, b.y, { steps: o.steps ?? 8 });
    if (o.release !== false) {
      await m.up({ button: o.button ?? "left" });
      if (o.alt) await this.page.keyboard.up("Alt");
      if (o.shift) await this.page.keyboard.up("Shift");
      await this.settle(150);
    }
  }
  async releaseMouse(): Promise<void> {
    await this.page.mouse.up();
    await this.settle(150);
  }
  async clickDoc(x: number, y: number, o: { shift?: boolean; alt?: boolean } = {}): Promise<void> {
    const p = await this.toClient(x, y);
    if (o.shift) await this.page.keyboard.down("Shift");
    if (o.alt) await this.page.keyboard.down("Alt");
    await this.page.mouse.click(p.x, p.y);
    if (o.alt) await this.page.keyboard.up("Alt");
    if (o.shift) await this.page.keyboard.up("Shift");
    await this.settle(200);
  }
  /** The base layer's pixel at layer coordinates (read-back; alpha is what Erase/Restore change). */
  async pixel(layerIndex: number, x: number, y: number): Promise<number[]> {
    return this.page.evaluate(
      ([i, px, py]) => {
        const l = (globalThis as any).__spmController.session.doc.layers[i];
        const o = (py * l.image.width + px) * 4;
        return Array.from(l.image.pixels.slice(o, o + 4) as Uint8ClampedArray);
      },
      [layerIndex, x, y] as const,
    );
  }
  async sessionDoc(): Promise<{ width: number; height: number; layers: any[] }> {
    return this.page.evaluate(() => {
      const d = (globalThis as any).__spmController.session.doc;
      return { width: d.width, height: d.height, layers: d.layers.map((l: any) => ({ id: l.id, kind: l.kind, name: l.name, transform: l.transform, w: l.image?.width ?? l.render.image.width, h: l.image?.height ?? l.render.image.height, text: l.text, fontSize: l.fontSize, fontFamily: l.fontFamily, color: l.color, outline: l.outline })) };
    });
  }

  // ---- text ----
  /** Add a text layer through the real Add text flow (Text tab, type, Enter). */
  async addText(text: string): Promise<void> {
    await this.toolTab("Text");
    const before = (await this.layers()).length;
    await this.page.locator('button[data-tooltip^="Add text"]').click();
    await this.page.waitForSelector("textarea.editor-text-edit");
    await this.page.keyboard.type(text);
    await this.page.keyboard.press("Enter");
    await this.page.waitForFunction((n) => document.querySelectorAll(".editor-layers-list li").length === n + 1, before);
    await this.settle(200);
  }
  /** The visible, disabled buttons of the Editor view with their titles. */
  async disabledButtons(): Promise<{ text: string; title: string }[]> {
    return this.page.$$eval("section.editor button:disabled", (bs) =>
      bs
        .filter((b) => (b as HTMLElement).offsetParent !== null)
        .map((b) => ({ text: (b.textContent ?? "").trim(), title: b.getAttribute("title") ?? "" })),
    );
  }
  async pressKey(key: string): Promise<void> {
    await this.page.keyboard.press(key);
    await this.settle(120);
  }

  // ---- Pack Manager ----
  /** Open the pack with this title in the Pack Manager (from its list). */
  async openPack(title = "Cats"): Promise<void> {
    await this.tab("Pack Manager");
    const open = this.page.locator(".pm-pack-open", { hasText: title });
    if (await open.count()) await open.first().click();
    await this.page.waitForSelector(".pm-grid");
    await this.settle(250);
  }
  /** Pack Manager: select a sticker tile and press Edit (opens it in the Editor with its origin). */
  async editSticker(stickerId: number): Promise<void> {
    await this.page.locator(`.pm-tile[data-id='${stickerId}']`).click();
    await this.page.locator('.pm-panel-actions button[data-tooltip^="Open this sticker"]').click();
    await this.page.locator("[data-slot=dialog-content] button:has-text('Edit')").click(); // "Edit sticker #N?" asks Edit / Replace… / Cancel
    await this.page.waitForSelector(".editor-workspace:not([hidden]) .editor-layers-list li", { state: "attached" });
    await this.page.waitForSelector(".editor-workspace:not([hidden])");
    await this.settle(300);
  }
  /** Pack Manager: start a Thumbnail session for the open pack from a new image file. */
  async openThumbnailSession(path = FIX.photo): Promise<void> {
    await this.page.locator(".pm-thumb-slot").click();
    await this.page.locator('.pm-panel-actions button[data-tooltip^="Make this pack"], .pm-panel-actions button:has-text("Create…"), .pm-panel-actions button:has-text("Replace…")').first().click();
    const dialog = this.page.locator("[data-slot=dialog-content]");
    await dialog.waitFor();
    await this.answerDialog(path);
    await dialog.locator("button:has-text('From a new image')").click();
    await this.page.waitForSelector(".editor-workspace:not([hidden]) .editor-layers-list li", { state: "attached" });
    await this.page.waitForSelector(".editor-workspace:not([hidden])");
    await this.settle(300);
  }
  // ---- saving ----
  get saveDialog(): Locator {
    return this.page.locator("[data-slot=dialog-content]");
  }
  /** The save dialog's Save button (shadcn Button, no app class: found by its accessible name). */
  get saveButton(): Locator {
    return this.saveDialog.getByRole("button", { name: "Save", exact: true });
  }
  /** Open the Save dialog with Ctrl+S and wait for it (the pack list loaded). */
  async openSave(title = "Save sticker"): Promise<void> {
    await this.page.keyboard.press("Control+s");
    await this.page.waitForSelector(`[data-slot=dialog-content] h2:has-text('${title}')`);
    await this.settle(350);
  }
  async pickPack(title = "Cats"): Promise<void> {
    const opt = this.saveDialog.locator("[data-picker-popup=pack] [cmdk-item]", { hasText: title });
    if (!(await opt.isVisible())) await this.saveDialog.locator("[data-picker=pack] input").click();
    await opt.click();
    await this.settle(100);
  }
  async chooseFormat(f: "png" | "webp"): Promise<void> {
    await this.saveDialog.locator(`label.editor-format-half:has(input[value=${f}])`).click();
  }
  async checkedFormat(): Promise<string> {
    return this.saveDialog.evaluate((d) => (d.querySelector("input[name=save-format]:checked") as HTMLInputElement | null)?.value ?? "");
  }
  /** The dialog's Save button, then wait for the dialog to go (or not). */
  async pressSave(): Promise<void> {
    await this.saveDialog.locator("button:has-text('Save')").first().click();
    await this.settle(400);
  }
}
