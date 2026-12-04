// Page helpers for driving the Pack Manager and Settings through their real
// UI (the e2e suite's second subject, after the Editor). Same rules as
// harness/editor.ts: assertions go through what the owner sees — DOM text,
// tooltips, disabled flags, focus, the visible lists — and the fake backend's
// call log. No stylesheet or pixel-width assertion lives here.
import type { Locator, Page } from "playwright-core";
import type { Ed } from "./editor";
import { ACTIVE_TAB } from "./index";

/** One Pack list row, as the list shows it. */
export interface RowFacts {
  id: number;
  title: string;
  shortName: string;
  /** The status badge's text (the issues badge), "" when there is none. */
  status: string;
  /** The status badge's tooltip (the issue details). */
  statusTitle: string;
  /** The Draft/Live badge's text. */
  phase: string;
  /** The thumbnail cell's tooltip, which says which picture it shows. */
  thumb: string;
  /** True while the search hides the row. */
  hidden: boolean;
  /** True when the grip is rendered (it is hidden while the search filters). */
  grip: boolean;
}

/** One sticker tile, as the pack view shows it. */
export interface TileFacts {
  id: number;
  position: string;
  missing: boolean;
  selected: boolean;
  flags: string[];
  /** The tile's image alt, or "" when the tile shows the Missing art. */
  img: string;
}

export const disk = (pm: Pm, folder: string) =>
  pm.run((b, f: string) => b.disk(f), folder) as Promise<Record<string, string>>;

export const filesIn = (pm: Pm, dir: string) =>
  pm.run(
    (b, path: string) => [...b.files.keys()]
      .filter((key: string) => key.startsWith(`${path}\\`))
      .map((key: string) => key.slice(path.length + 1))
      .sort(),
    dir,
  ) as Promise<string[]>;

export const callsOf = async (pm: Pm, cmd: string) => (await pm.calls()).filter((c) => c === cmd);

/**
 * The one page function behind both `focusedLabel` and `waitForFocusedLabel`
 * (Playwright evaluates its source in the page, so no closure may be used):
 * with `want` null it returns the focused control's label ("" for the page
 * body); otherwise it reports whether that label is `want`.
 */
function focusedLabelFn(want: string | null): string | boolean {
  const el = document.activeElement as HTMLElement | null;
  if (!el) return want === null ? "" : false;
  const l =
    el.tagName === "INPUT" || el.tagName === "TEXTAREA"
      ? `<${el.tagName.toLowerCase()}:${el.getAttribute("aria-label") ?? el.id}>`
      : el.getAttribute("aria-label") ?? (el.textContent ?? "").trim();
  return want === null ? l : l === want;
}

export class Pm {
  readonly page: Page;
  constructor(readonly e: Ed) {
    this.page = e.page;
  }

  // ---- shared with Ed ----

  async settle(ms = 120): Promise<void> {
    await this.e.settle(ms);
  }
  async idle(): Promise<void> {
    await this.e.idle();
  }
  async title(loc: Locator): Promise<string> {
    return this.e.title(loc);
  }
  backend<T>(fn: (b: any) => T): Promise<Awaited<T>> {
    return this.e.backend(fn);
  }
  /**
   * Run code against the fake backend, with an argument: `Ed.backend` evaluates
   * a stringified function, so a closure would be lost — pass the data instead.
   */
  async run<T, A>(fn: (b: any, arg: A) => T, arg: A): Promise<Awaited<T>> {
    // The function's source is evaluated in the page (its closure is gone), so
    // everything it needs beyond the backend arrives as `arg`.
    const source = `(${fn.toString()})(window.__e2e.backend, ${JSON.stringify(arg)})`;
    return this.page.evaluate(source as never) as Promise<Awaited<T>>;
  }
  async calls(): Promise<string[]> {
    return this.e.calls();
  }

  // ---- dialogs (the app's shared dialog, src/react/app-dialog.tsx) ----

  get dialog(): Locator {
    return this.page.locator("[data-slot=dialog-content]").last();
  }
  async dialogTitle(): Promise<string> {
    return (await this.dialog.locator("h2").first().innerText()).trim();
  }
  async dialogText(): Promise<string> {
    return (await this.dialog.innerText()).trim();
  }
  /** The dialog's buttons' labels, in DOM order. */
  async dialogButtons(): Promise<string[]> {
    return (await this.dialog.locator("[data-slot=dialog-footer] button").allInnerTexts()).map((t) => t.trim());
  }
  /** The dialog's body text, without its title and buttons. */
  async dialogBody(): Promise<string> {
    return (await this.dialog.locator(".app-dialog-body").innerText()).trim();
  }
  async clickDialog(label: string): Promise<void> {
    await this.dialogButton(label).click();
    await this.settle(200);
  }
  /** The dialog's own button by label (the footer's buttons, never a body one). */
  dialogButton(label: string): Locator {
    return this.dialog.locator(`[data-slot=dialog-footer] button:has-text("${label}")`).first();
  }
  async esc(): Promise<void> {
    await this.page.keyboard.press("Escape");
    await this.settle(200);
  }
  /** The control that currently has focus: its aria-label, else its text ("" for the page body). */
  async focusedLabel(): Promise<string> {
    return (await this.page.evaluate(focusedLabelFn, null)) as string;
  }
  /** Wait until the focused control's label (`focusedLabel`'s) is `label`. */
  async waitForFocusedLabel(label: string): Promise<void> {
    await this.page.waitForFunction(focusedLabelFn, label);
  }

  // ---- pack list ----

  /** Show the Pack list (the Pack Manager tab, or the back button). */
  async showList(): Promise<void> {
    const active = this.page.locator(ACTIVE_TAB, { hasText: "Pack Manager" });
    // Click the tab again on an already-active list: that refresh adds IPC
    // calls. When a pack is open, use Back instead.
    if (!(await active.isVisible()) || !(await this.packRoot.isVisible())) await this.e.tab("Pack Manager");
    // The tab restores whatever the Pack Manager held — an open pack view
    // included — so the back button is checked AFTER the switch, when the
    // view is mounted and its back button exists.
    await this.listRoot.or(this.packRoot).waitFor();
    if (await this.packRoot.isVisible()) await this.backToList();
    await this.page.waitForSelector(".pm-list");
    await this.idle();
  }
  /** The top bar's back button: the open pack closes and the list shows. */
  async backToList(): Promise<void> {
    await this.page.locator(".tb-back").click();
    await this.page.waitForSelector(".pm-list");
    await this.settle(250);
    await this.idle();
  }
  get listRoot(): Locator {
    return this.page.locator("section.pm-list");
  }
  get searchBox(): Locator {
    return this.page.locator("input.pm-search");
  }
  async search(text: string): Promise<void> {
    await this.searchBox.fill(text);
    await this.settle(150);
  }
  /** The head's pack count ("3 packs", or "1 of 3 packs" while filtering). */
  async count(): Promise<string> {
    return (await this.page.locator(".pm-pack-count").innerText()).trim();
  }
  /** Every row's facts, in the stored display order (hidden rows included). */
  async rows(): Promise<RowFacts[]> {
    return this.page.$$eval("li.pm-pack-row[data-id]", (lis) =>
      lis.map((li) => {
        const statusCell = li.querySelector(".pm-status-cell");
        const badge = statusCell?.querySelector("[data-slot=badge]") as HTMLElement | null;
        const phases = Array.from(li.querySelectorAll("[data-slot=badge]")) as HTMLElement[];
        const thumb = li.querySelector(".pm-row-thumb") as HTMLElement | null;
        const thumbTip = thumb?.getAttribute("data-tooltip") ?? thumb?.getAttribute("title") ?? "";
        return {
          id: Number(li.getAttribute("data-id")),
          title: li.querySelector(".pm-pack-title")?.textContent?.trim() ?? "",
          shortName: li.querySelector(".pm-mono")?.textContent?.trim() ?? "",
          status: badge?.textContent?.trim() ?? "",
          statusTitle: (badge?.getAttribute("data-tooltip") ?? badge?.getAttribute("title") ?? "") as string,
          phase: (phases.find((b) => b !== badge)?.textContent ?? "").trim(),
          thumb: thumbTip,
          hidden: (li as HTMLElement).hidden,
          grip: li.querySelector(".pm-grip") !== null,
        };
      }),
    );
  }
  row(title: string): Locator {
    return this.page.locator("li.pm-pack-row", { has: this.page.locator(`.pm-pack-title:text-is("${title}")`) });
  }
  /** Click a row (not one of its controls): the pack opens. */
  async openByRowClick(title: string): Promise<void> {
    await this.row(title).locator(".pm-pack-title").click();
    await this.page.waitForSelector(".pm-grid");
    await this.e.settle(250);
    await this.idle();
  }
  /** "New pack…": fill the dialog and press Create. */
  async newPack(title: string, shortName?: string): Promise<void> {
    await this.page.locator('section.pm-list button:has-text("New pack…")').click();
    await this.page.waitForSelector("[data-slot=dialog-content]");
    await this.settle(200);
    const dialog = this.dialog;
    await dialog.locator('input[aria-label="Title"]').fill(title);
    if (shortName !== undefined) await dialog.locator('input[aria-label="Short Name"]').fill(shortName);
    await this.settle(200);
    await this.clickDialog("Create");
  }
  /** The notice line under the search head ("" when empty). */
  async listNotice(): Promise<string> {
    return (await this.page.locator("p.pm-notice").innerText()).trim();
  }
  /** The Pack list's message line ("" when empty). */
  async listMessage(): Promise<string> {
    return (await this.page.locator("section.pm-list p.message").innerText()).trim();
  }

  // ---- pack view ----

  get packRoot(): Locator {
    return this.page.locator("section.pm-pack");
  }
  async waitForPack(): Promise<void> {
    await this.page.waitForSelector(".pm-grid");
    await this.settle(250);
    await this.idle();
  }
  get titleInput(): Locator {
    return this.page.locator('[aria-label="Title"]');
  }
  get shortNameInput(): Locator {
    return this.page.locator('input[aria-label="Short Name"]');
  }
  get lockNote(): Locator {
    return this.page.locator(".pm-lock-note");
  }
  /** The header's Draft/Live badge text. */
  async phaseBadge(): Promise<string> {
    return (await this.page.locator(".pm-header-status [data-slot=badge]").first().innerText()).trim();
  }
  /** The header's Draft/Live toggle ("Go Live" / "Revert to Draft"). */
  get statusButton(): Locator {
    return this.page.locator('.pm-header-status button:has-text("Go Live"), .pm-header-status button:has-text("Revert to Draft")').first();
  }
  get uploadButton(): Locator {
    return this.page.locator('.pm-header-status button:has-text("Upload…")');
  }
  get reorderButton(): Locator {
    return this.page.locator(".pm-toolbar button", { hasText: /Reorder|Done reordering/ });
  }
  get refreshButton(): Locator {
    return this.page.locator('.pm-toolbar button:has-text("Refresh")');
  }
  get addImagesButton(): Locator {
    return this.page.locator('.pm-toolbar button:has-text("Add images…")');
  }
  /** The toolbar's sticker count text ("3 stickers"). */
  async stickerCount(): Promise<string> {
    return (await this.page.locator(".pm-sticker-count .pm-count-text").innerText()).trim();
  }
  /** True while the toolbar count carries the warn tone. */
  async countWarns(): Promise<boolean> {
    return this.page.locator(".pm-sticker-count").evaluate((n) => n.classList.contains("tone-warning") || n.classList.contains("tone-surface"));
  }
  /** The pack view's message line ("" when empty). */
  async message(): Promise<string> {
    return (await this.page.locator(".pm-notices p.message").innerText()).trim();
  }
  /** The info notice's text ("" when there is none). */
  async notice(): Promise<string> {
    const body = this.page.locator(".pm-banner-info .pm-banner-body");
    if (!(await body.count())) return "";
    return (await body.innerText()).trim();
  }
  async tiles(): Promise<TileFacts[]> {
    return this.page.$$eval(".pm-grid li.pm-tile[data-id]", (lis) =>
      lis.map((li) => ({
        id: Number(li.getAttribute("data-id")),
        position: li.querySelector(".pm-pos")?.textContent?.trim() ?? "",
        missing: li.classList.contains("missing"),
        selected: li.getAttribute("aria-selected") === "true",
        flags: Array.from(li.querySelectorAll(".pm-flag")).map((f) => (f.textContent ?? "").trim()),
        img: (li.querySelector("img") as HTMLImageElement | null)?.alt ?? "",
      })),
    );
  }
  tile(id: number): Locator {
    return this.page.locator(`.pm-tile[data-id="${id}"]`);
  }
  get thumbTile(): Locator {
    return this.page.locator(".pm-thumb-slot");
  }
  /** The selection panel's text. */
  async panel(): Promise<string> {
    return (await this.page.locator(".pm-panel").innerText()).trim();
  }
  /** A panel action button by its label (the actions row, or a banner's own actions). */
  panelButton(label: string): Locator {
    return this.page.locator(".pm-panel button", { hasText: label }).first();
  }
  /** The detail panel's meta rows, as "key: value" strings. */
  async meta(): Promise<string[]> {
    return this.page.$$eval(".pm-meta", (dls) =>
      dls.map((dl) => Array.from(dl.children).map((n) => (n.textContent ?? "").trim())).flat(),
    );
  }
  get emojiBox(): Locator {
    return this.page.locator("#pm-emoji-input");
  }
  async emojiCount(): Promise<string> {
    return (await this.page.locator(".pm-emoji-count").innerText()).trim();
  }
  async emojiWarning(): Promise<string> {
    return (await this.page.locator(".pm-warning-text").innerText()).trim();
  }
  /** A warning banner's text inside a panel (the Missing banner, say). */
  async panelBanner(): Promise<string> {
    const banner = this.page.locator(".pm-panel .pm-banner");
    if (!(await banner.count())) return "";
    return (await banner.first().innerText()).trim();
  }
  /** The row of a notification's "Show…" link. */
  get showRejected(): Locator {
    return this.page.locator('.pm-banner-info button.pm-link:has-text("Show…")');
  }

  // ---- pack view: drags ----

  /** Drag a tile onto another tile's left half (Reorder mode). */
  async dragTile(fromId: number, ontoId: number, opts: { release?: boolean; esc?: boolean; half?: "left" | "right" } = {}): Promise<void> {
    const from = (await this.tile(fromId).boundingBox())!;
    const onto = (await this.tile(ontoId).boundingBox())!;
    const m = this.page.mouse;
    await m.move(from.x + from.width / 2, from.y + from.height / 2);
    await m.down();
    await m.move(onto.x + onto.width * (opts.half === "right" ? 0.75 : 0.25), onto.y + onto.height / 2, { steps: 6 });
    if (opts.esc) {
      await this.page.keyboard.press("Escape");
      await this.settle(150);
    }
    if (opts.release !== false) await m.up();
    await this.settle(250);
    await this.idle();
  }
  /** Drag a Pack list row's grip onto another row's top half. */
  async dragRow(fromTitle: string, ontoTitle: string, opts: { release?: boolean; esc?: boolean } = {}): Promise<void> {
    const from = (await this.row(fromTitle).locator(".pm-grip").boundingBox())!;
    const onto = (await this.row(ontoTitle).boundingBox())!;
    const m = this.page.mouse;
    await m.move(from.x + from.width / 2, from.y + from.height / 2);
    await m.down();
    await m.move(onto.x + onto.width / 2, onto.y + onto.height * 0.25, { steps: 8 });
    if (opts.esc) {
      await this.page.keyboard.press("Escape");
      await this.settle(150);
    }
    if (opts.release !== false) await m.up();
    await this.settle(300);
    await this.idle();
  }

  // ---- upload list ----

  get uploadDialog(): Locator {
    return this.page.locator(".ul-dialog");
  }
  async openUploadList(): Promise<void> {
    await this.uploadButton.click();
    await this.page.waitForSelector(".ul-dialog");
    await this.settle(300);
    await this.idle();
  }
  async uploadRows(): Promise<{ position: string; missing: boolean; openLabel: string; openDisabled: boolean; note: string; emoji: string | null }[]> {
    return this.page.$$eval(".ul-list > li", (lis) =>
      lis.map((li) => {
        const open = li.querySelector(".ul-open") as HTMLButtonElement | null;
        const box = li.querySelector("textarea") as HTMLTextAreaElement | null;
        return {
          position: li.querySelector(".pm-pos")?.textContent?.trim() ?? "",
          missing: li.classList.contains("missing"),
          openLabel: open?.getAttribute("aria-label") ?? "",
          openDisabled: (open?.disabled || open?.getAttribute("aria-disabled") === "true") ?? false,
          note: li.querySelector(".ul-thumb-note")?.textContent?.trim() ?? "",
          emoji: box ? box.value : null,
        };
      }),
    );
  }

  // ---- settings ----

  async showSettings(): Promise<void> {
    await this.e.tab("Settings");
    await this.page.waitForSelector("section.view h1:has-text('Settings')");
    await this.settle(150);
  }
  /**
   * Reload the page and wait for the app to boot again: a fresh fake backend
   * (the seed re-runs) with the same browser context, so `localStorage` — the
   * theme preference — survives, as it does across a real app start.
   */
  async reload(): Promise<void> {
    await this.page.reload();
    await this.page.waitForFunction(() => (window as any).__e2e !== undefined);
    await this.page.evaluate(() => (window as any).__e2e.ready);
    await this.page.waitForSelector(ACTIVE_TAB);
    await this.settle(250);
  }
  card(label: string): Locator {
    return this.page.locator(".card", { has: this.page.locator(`.field-label:text-is("${label}")`) });
  }
  get themeSelect(): Locator {
    return this.card("Appearance").locator("select");
  }
  /**
   * Switch the app's theme through its own Appearance select — the sequence
   * every both-themes test starts from (the preference persists in
   * localStorage, so it survives later page loads). The select's change
   * handler applies asynchronously, so the wait is on the applied end state
   * (the root's `data-theme`, what `theme()` reads), never a fixed settle.
   */
  async switchTheme(theme: "light" | "dark"): Promise<void> {
    await this.showSettings();
    await this.themeSelect.selectOption(theme);
    await this.page.waitForFunction((t) => document.documentElement.dataset.theme === t, theme);
  }
  get emojiSelect(): Locator {
    return this.card("Emoji font").locator("select");
  }
  async theme(): Promise<string> {
    return this.page.evaluate(() => document.documentElement.dataset.theme ?? "");
  }
  /** The Settings message line of a card ("" when empty). */
  async cardMessage(label: string): Promise<string> {
    return (await this.card(label).locator("p.message").first().innerText()).trim();
  }
  /** Every message line a card is showing (the Emoji card has two: its problem and its message). */
  async cardMessages(label: string): Promise<string[]> {
    return (await this.card(label).locator("p.message").allInnerTexts()).map((t) => t.trim()).filter((t) => t !== "");
  }
  async libraryStatus(): Promise<string> {
    const text = await this.card("Library path").locator("p.muted").first().innerText();
    return text.trim();
  }
  async libraryPath(): Promise<string> {
    return (await this.card("Library path").locator("code.path").innerText()).trim();
  }
  /** The emoji card's "Using:" file row text ("" when hidden). */
  async emojiUsing(): Promise<string> {
    const row = this.card("Emoji font").locator("p.muted", { hasText: "Using:" });
    if (!(await row.count()) || (await row.first().isHidden())) return "";
    return (await row.first().innerText()).trim();
  }
}
