// Page helpers for driving the Editor through its real UI. Assertions go
// through what the owner sees (DOM text, titles, disabled flags, focus); the
// only window hook used is the read-only controller handle, for the stage's
// zoom/pan (mouse positions) and pixel read-back.
import type { Locator, Page } from "playwright-core";
import type { App } from "./index";
import { ACTIVE_TAB } from "./index";

/**
 * The viewport height at which the LEFT tools content is clipped (items 44, 27c): Paste sits below the body's visible
 * bottom and the Text tab has a scroll range. The floor is 600 (tauri.conf.json), the body is the window height minus
 * 268px (a shorter window gives a shorter body, so more of the content is clipped), and the scroll mode is panel-wide
 * (SPM-102): on if ANY reachable category spills. Measured content heights: Select 363px on Linux and 344px on macOS
 * Chromium (San Francisco is tighter than Linux's `system-ui` fallback); Text 329px on macOS.
 *
 * At 600 on Linux the body is 332px, so Select spills by 31px and Paste hangs past the visible bottom. At 600 on macOS
 * Chromium the body is also 332px and is in scroll mode (Select's 344px spills), but only by 12px: Paste's bottom
 * (522) is still above the body's visible bottom (523, inside its 1px border), so it is fully visible without scrolling, and Text (329px)
 * has no scroll range at all (max scrollTop 0). [#44] needs Paste clipped and [#27c] needs a body that can scroll
 * back up, so on macOS they run at 580: a 312px body, where Select scrolls by 32px and Text by 17px. The assertions
 * are unchanged.
 *
 * The macOS figures are Chromium-on-mac measurements. The owner's real app renders in Tauri's WKWebView, so they do
 * not prove the real window's layout at 600. On macOS the tests run at 580, below tauri.conf.json's minHeight 600,
 * only to reach the clipped state; [#44] separately checks that nothing is clipped at the real 600 floor.
 */
export const LEFT_TOOLS_CLIP_HEIGHT = process.platform === "darwin" ? 580 : 600;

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

/** A byte count as the app words it (src/pack-manager/model/messages.ts, formatBytes): bytes, then KB or MB to one decimal. */
export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} bytes`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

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

  /**
   * Make this page's next `times` calls of `cmd` fail as a refusing core does: Tauri rejects the invoke promise with
   * Rust's `Err(String)`, which `errorMessage` passes through as it stands. The layer wraps
   * `window.__TAURI_INTERNALS__.invoke` (the seam `fake/install.ts` sets up, and what `@tauri-apps/api/core` reaches
   * for every command), so the shared fake stays untouched, the fault dies with the page, and a refused call never
   * reaches the fake: its call log and disk show that nothing was done. See tests/e2e/README.md, "Invoke faults".
   */
  async fault(cmd: string, message: string, times = 1): Promise<void> {
    await this.page.evaluate(
      ([name, reason, count]) => {
        const w = window as any;
        if (!w.__faults) {
          const faults: { cmd: string; message: string; left: number }[] = [];
          const refused: Record<string, number> = {};
          w.__faults = { faults, refused };
          const below = w.__TAURI_INTERNALS__.invoke;
          w.__TAURI_INTERNALS__.invoke = (c: string, a: unknown, o: unknown) => {
            const one = faults.find((f) => f.cmd === c && f.left > 0);
            if (!one) return below(c, a, o);
            one.left -= 1;
            refused[c] = (refused[c] ?? 0) + 1;
            return Promise.reject(one.message);
          };
        }
        w.__faults.faults.push({ cmd: name, message: reason, left: count });
      },
      [cmd, message, times] as const,
    );
  }
  /** How many calls of `cmd` this page's faults refused (proof that a failure came from the fault). */
  refused(cmd: string): Promise<number> {
    return this.page.evaluate((c) => (window as any).__faults?.refused[c] ?? 0, cmd);
  }
  /** The fake Library's row for a pack, by Title (null when there is none, e.g. once it is deleted). */
  packRow(title: string): Promise<{ id: number; title: string; shortName: string; status: string; thumbnail: string | null } | null> {
    return this.page.evaluate((t) => {
      const p = (window as any).__e2e.backend.packs.find((q: { title: string }) => q.title === t);
      return p ? { id: p.id, title: p.title, shortName: p.shortName, status: p.status, thumbnail: p.thumbnail } : null;
    }, title);
  }
  /** The fake Library's row for the last sticker in its table (the one the last save appended). */
  lastSticker(): Promise<{ id: number; packId: number; position: number; fileName: string; format: string; emojiString: string } | null> {
    return this.backend((b) => {
      const s = b.stickers[b.stickers.length - 1];
      return s ? { id: s.id, packId: s.packId, position: s.position, fileName: s.fileName, format: s.format, emojiString: s.emojiString } : null;
    });
  }
  /**
   * What the fake disk holds at `path`: the size the core reports for it, the image format the bytes' own header
   * proves (PNG's 8-byte signature, or WebP's RIFF…WEBP form; never the extension or the request), and the pixel
   * size a reader sees. null when there is no file.
   */
  storedAt(path: string): Promise<{ size: number; mime: string; png: boolean; webp: boolean; signature: string; riff: string; form: string; width: number; height: number } | null> {
    return this.page.evaluate((p) => {
      const file = (window as any).__e2e.backend.files.get(p);
      if (!file) return null;
      const bytes: Uint8Array = file.bytes;
      const hex = (from: number, to: number) =>
        Array.from(bytes.slice(from, to))
          .map((b) => b.toString(16).padStart(2, "0"))
          .join(" ");
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const png = bytes.length > 24 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
      const webp = bytes.length > 12 && String.fromCharCode(...bytes.slice(8, 12)) === "WEBP";
      return {
        size: file.size ?? bytes.length,
        mime: file.mime,
        png,
        webp,
        signature: hex(0, 8),
        riff: hex(0, 4),
        form: hex(8, 12),
        width: png ? view.getUint32(16) : file.width,
        height: png ? view.getUint32(20) : file.height,
      };
    }, path);
  }
  /** The focused element, as the owner sees it (SPEC §6 Save says which control takes the focus). */
  focused(): Promise<{ tag: string; label: string; expanded: string; text: string } | null> {
    return this.page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      return el
        ? { tag: el.tagName, label: el.getAttribute("aria-label") ?? "", expanded: el.getAttribute("aria-expanded") ?? "", text: (el.textContent ?? "").trim() }
        : null;
    });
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
  /**
   * Polls `read` until `done` holds or `timeout` ms pass, and returns the last value read. The caller asserts on
   * that value, so a positive check waits for the real state instead of a fixed sleep, and a failure still prints
   * what the page actually showed.
   */
  async until<T>(read: () => Promise<T>, done: (v: T) => boolean, timeout = 3000): Promise<T> {
    const end = Date.now() + timeout;
    let v = await read();
    while (!done(v) && Date.now() < end) {
      await this.page.waitForTimeout(25);
      v = await read();
    }
    return v;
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
    await this.page.locator(".editor-empty:not([hidden]) button, .editor-toolbar button:has-text('Open image')").first().click();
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
    return this.page.$$eval("section.editor button:disabled, section.editor button[aria-disabled=true]", (bs) =>
      bs
        .filter((b) => (b as HTMLElement).offsetParent !== null)
        .map((b) => ({ text: (b.textContent ?? "").trim(), title: b.getAttribute("title") ?? b.getAttribute("data-tooltip") ?? "" })),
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
    await this.page.keyboard.press("ControlOrMeta+s");
    await this.page.waitForSelector(`[data-slot=dialog-content] h2:has-text('${title}')`);
    await this.settle(350);
  }
  /** The save dialogs' pack field: the shared Picker's input. */
  get packField(): Locator {
    return this.saveDialog.locator("[data-picker=pack] input");
  }
  /** The pack picker's open list (its popup). */
  get packPopup(): Locator {
    return this.saveDialog.locator("[data-picker-popup=pack]");
  }
  /** The pack picker's rows. */
  get packItems(): Locator {
    return this.saveDialog.locator("[data-picker-popup=pack] [cmdk-item]");
  }
  /** The pack picker's rows, by Title. */
  async packTitles(): Promise<string[]> {
    return (await this.packItems.locator(".pm-target-title").allInnerTexts()).map((t) => t.trim());
  }
  async pickPack(title = "Cats"): Promise<void> {
    const opt = this.packItems.filter({ hasText: title });
    if (!(await opt.isVisible())) await this.packField.click();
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
