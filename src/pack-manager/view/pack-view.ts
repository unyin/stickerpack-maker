// The pack view (SPEC §5): header (Title, Short Name, Draft/Live), toolbar
// (Reorder toggle, Refresh, Add images), banners, the sticker grid with the
// thumbnail slot at its end, and the selection panel. Rules live in
// ../model; this file wires them to the DOM and the commands.
import { createElement } from "react";
import { flushSync } from "react-dom";
import { bridgeInPlace } from "../../react/bridge";
import { stickerOrigin, type StickerOrigin } from "../../shared/sticker-origin";
import type { ThumbnailOrigin } from "../../shared/thumbnail-origin";
import { takeChangedStickers, takeChangedThumbnails } from "../model/changed-files";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { open } from "@tauri-apps/plugin-dialog";
import { editorCanImport, IMPORT_EXTENSIONS } from "../../shared/import-extensions";
import { explorerLabel, icon } from "../../icons";
import { el, errorMessage, withMessage } from "../../ui";
import {
  checkStickerFile,
  deleteStickers,
  deleteThumbnail,
  importStickers,
  loadPackView,
  openPack,
  pickStickerFiles,
  reorderSticker,
  replaceSticker,
  revealPack,
  revealSticker,
  revealThumbnail,
  setEmojiString,
  setPackShortName,
  setPackStatus,
  setPackTitle,
  stickerFilePath,
  type FileError,
  type PackView,
  type StickerView,
} from "../api";
import {
  fileNameOf,
  importSummary,
  countWarningText,
  REVEAL_BUSY,
  REVEAL_GONE,
  SHORT_NAME_LOCKED,
  stickerCountText,
  thumbnailFormat,
  warningText,
} from "../model/messages";
import { escapeAction, selectionActive, toggleMode, type Mode } from "../model/modes";
import {
  clickSticker,
  clickThumbnail,
  modifiersOf,
  NO_SELECTION,
  panelFor,
  pruneSelection,
  type SelectionState,
} from "../model/selection";
import { emojiCountWarning, emojiWarning } from "../model/emoji";
import { packFactsOfView, readyToGoLive } from "../model/pack-issues";
import { UPLOAD_LIST_TITLE, UPLOAD_READY_TITLE, uploadListBlocker } from "../model/upload-list";
import { importOrder } from "../model/import-order";
import { rustTrim, shortNameProblem, titleProblem } from "../model/names";
import { dialogOpen, openDialog } from "../../dialog";
import {
  confirmGoLive,
  confirmRevertToDraft,
  confirmStickerDelete,
  confirmThumbnailDelete,
  editChoiceDialog,
  invalidFileDialog,
  sendDialog,
  reservedLabel,
  statusBadge,
  stickerChoiceDialog,
  thumbnailSourceDialog,
} from "./dialogs";
import { openUploadList } from "./upload-list";
import { AggregatePanel, DetailPanel, EmptyPanel, ThumbnailPanel, type PanelActions } from "./panels";
import { previewImage, Previews } from "./previews";
import { cancelReorderDrag, startReorderDrag, type ReorderDragHost } from "./reorder-drag";

export interface PackViewHost {
  /**
   * The pack's Title and whether an action is running, reported after every
   * render (the first one included) and whenever the busy state flips: the top bar names the pack and
   * disables its back button while busy (SPM-26).
   */
  report(title: string, busy: boolean): void;
  /** Show the Editor with this image open; `origin` when it is this pack's sticker (Edit). */
  openInEditor(path: string, origin?: StickerOrigin): void;
  /** Show the Editor's Thumbnail mode with this image open (the pack's thumbnail session). */
  openThumbnailInEditor(path: string, origin: ThumbnailOrigin): void;
}

export interface PackViewHandle {
  element: HTMLElement;
  /** Re-read the pack without a Missing scan (e.g. the Editor saved into it). */
  reload(): void;
  /**
   * Show sticker `id` (the Editor's saved-note link), or the thumbnail slot
   * when `id` is null: re-read the pack unless `fresh` (just opened), then
   * Normal mode, that one alone selected (its panel), scrolled into view.
   * Runs like every pack action: one at a time, errors (and a sticker gone
   * meanwhile) in the message line.
   */
  reveal(id: number | null, fresh: boolean): void;
  destroy(): void;
}

/** Open a pack (recovery + desync detection) and build its view. */
export async function buildPackView(packId: number, host: PackViewHost): Promise<PackViewHandle> {
  let view: PackView = await openPack(packId);
  let mode: Mode = "normal";
  let selection: SelectionState = NO_SELECTION;
  let busy = false;
  // The info notice and the rejected files its Show… link opens: ONE state, so the list can never outlive its notice.
  let notice = "";
  let rejected: FileError[] = [];
  const setNotice = (text: string, rejectedFiles: FileError[] = []): void => {
    notice = text;
    rejected = text ? rejectedFiles : [];
  };
  const previews = new Previews();

  const message = el("p", { class: "message", role: "alert" });
  const titleInput = el("input", { class: "pm-input pm-title-input", type: "text", "aria-label": "Title" }) as HTMLInputElement;
  const shortInput = el("input", {
    class: "pm-input pm-mono",
    type: "text",
    spellcheck: "false",
    "aria-label": "Short Name",
  }) as HTMLInputElement;
  // Beside the "Short Name" label, so showing it never changes the header's height (owner, 2026-11-22).
  const shortNote = el("span", { class: "muted pm-lock-note" });
  const badgeHost = el("span", {});
  const statusButton = el("button", { class: "secondary pm-header-btn", type: "button" }) as HTMLButtonElement;
  // Right of the status button (owner, 2026-11-25); works in Draft and Live.
  const uploadButton = el("button", { class: "secondary pm-header-btn", type: "button" }, "Upload…") as HTMLButtonElement;
  const reorderButton = el("button", { class: "secondary pm-toggle", type: "button", "aria-pressed": "false" }, "Reorder") as HTMLButtonElement;
  const refreshButton = el("button", { class: "secondary", type: "button", title: "Check the pack folder for files changed outside the app" }, icon("refresh"), "Refresh") as HTMLButtonElement;
  const addButton = el("button", { class: "secondary", type: "button", title: "Add sticker files at the end of the pack (or drop them onto the pack)" }, "Add images…") as HTMLButtonElement;
  // Fixed width so nothing after it moves (why that width: .pm-sticker-count in pack-manager.css).
  // The warn state (tone + glyph + reasons) lives inside that width (owner decisions 2026-11-25).
  const countText = el("span", { class: "pm-count-text" });
  const countReasons = el("span", { class: "sr-only" });
  const stickerCount = el("span", { class: "muted pm-sticker-count" }, countText, icon("warning"), countReasons);
  const revealButton = el("button", { class: "secondary", type: "button", title: "Open this pack's folder in Explorer" }, ...explorerLabel()) as HTMLButtonElement;
  const banners = el("div", { class: "pm-banners" });
  // The reserved notification area (pack-manager.css .pm-notices): the message line and ONE info notice, above the grid.
  const notices = el("div", { class: "pm-notices" }, message, banners);
  // Single-line with an ellipsis, so the full text is the tooltip (the text itself stays complete for screen readers).
  new MutationObserver(() => (message.title = message.textContent ?? "")).observe(message, { childList: true, characterData: true, subtree: true });
  const grid = el("ol", { class: "pm-grid", "aria-label": "Stickers in pack order" });
  const panel = el("aside", { class: "pm-panel", "aria-label": "Selection" });
  // The panel's one React root, on the real `aside` in place (plan.md binding
  // contract #2's in-view case), created before anything renders into it: the
  // first `render()` below replaces this EmptyPanel with the chosen panel, and
  // destroy() unmounts the root — its one discard point. `panelPaint` keys each
  // renderPanel call, so a call rebuilds the panel as today's `replaceChildren`
  // did; the panel's own nodes never leave this container.
  const panelRoot = bridgeInPlace(panel, createElement(EmptyPanel, { reorder: false }));
  let panelPaint = 0;
  const dropZone = el("div", { class: "pm-body" }, grid, panel);

  const header = el(
    "div",
    { class: "pm-header" },
    el("label", { class: "pm-header-field" }, el("span", { class: "field-label" }, "Title"), titleInput),
    el("label", { class: "pm-header-field pm-short-field" }, el("span", { class: "pm-field-head" }, el("span", { class: "field-label" }, "Short Name"), shortNote), shortInput),
    el("div", { class: "pm-header-status" }, badgeHost, statusButton, uploadButton),
  );
  // Reorder last: its label changes ("Done reordering"), so nothing may come after it (owner, 2026-11-22).
  const toolbar = el("div", { class: "pm-toolbar", role: "toolbar" }, refreshButton, addButton, stickerCount, revealButton, reorderButton);
  const root = el("section", { class: "view pm-pack" }, header, toolbar, notices, dropZone);

  /** Run one Library action at a time, routing errors into the message line. */
  async function run(action: () => Promise<void>): Promise<void> {
    if (busy) return;
    busy = true;
    root.classList.add("busy");
    host.report(view.pack.title, true);
    try {
      await withMessage(message, action);
    } finally {
      busy = false;
      root.classList.remove("busy");
      render();
    }
  }

  function setView(next: PackView): void {
    view = next;
    selection = pruneSelection(selection, order());
  }

  function order(): number[] {
    return view.stickers.map((s) => s.id);
  }

  function selected(): StickerView[] {
    return view.stickers.filter((s) => selection.ids.includes(s.id));
  }

  // ---- Header ----

  // No `maxlength`: it counts UTF-16 units; the limit counts characters like the core.
  const markField = (input: HTMLInputElement, problem: string | null): void => {
    input.setAttribute("aria-invalid", String(problem !== null));
  };
  const checkField = (input: HTMLInputElement, problem: string | null): void => {
    markField(input, problem);
    message.textContent = problem ?? "";
  };
  titleInput.addEventListener("input", () => checkField(titleInput, titleProblem(titleInput.value)));
  shortInput.addEventListener("input", () => checkField(shortInput, shortNameProblem(shortInput.value, { allowEmpty: false })));

  titleInput.addEventListener("change", () =>
    void run(async () => {
      try {
        const why = titleProblem(titleInput.value);
        if (why) throw new Error(why); // blocked, reason shown in the message line
        view = { ...view, pack: await setPackTitle(packId, titleInput.value) };
      } finally {
        titleInput.value = view.pack.title;
        markField(titleInput, null);
      }
    }),
  );
  shortInput.addEventListener("change", () =>
    void run(async () => {
      try {
        const why = shortNameProblem(shortInput.value, { allowEmpty: false });
        if (why) throw new Error(why);
        view = { ...view, pack: await setPackShortName(packId, rustTrim(shortInput.value)) };
        previews.clear(); // the folder moved
        if (view.pack.folderRenameFrom) {
          setNotice("The Short Name changed, but the folder could not be renamed yet (it may be open in Explorer). Close it and press Refresh.");
        }
      } finally {
        shortInput.value = view.pack.shortName;
        markField(shortInput, null);
      }
    }),
  );
  for (const input of [titleInput, shortInput]) {
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") input.blur();
    });
  }
  statusButton.addEventListener("click", () =>
    void run(async () => {
      const toLive = view.pack.status === "draft";
      const ok = toLive
        ? await confirmGoLive()
        : await confirmRevertToDraft();
      if (!ok) return;
      view = { ...view, pack: await setPackStatus(packId, toLive ? "live" : "draft") };
    }),
  );
  uploadButton.addEventListener("click", () => {
    // Someone done reordering may click it at once: it ends Reorder first (owner, 2026-11-25).
    if (mode === "reorder") setMode("normal");
    void openUploadList(view, previews, { saveEmoji: persistEmoji });
  });
  revealButton.addEventListener("click", () => void run(() => revealPack(packId)));

  // ---- Toolbar ----

  function setMode(next: Mode): void {
    mode = next;
    // Selection belongs to Normal mode; Reorder starts from a clean slate.
    if (mode === "reorder") selection = NO_SELECTION;
    render();
  }
  reorderButton.addEventListener("click", () => setMode(toggleMode(mode)));
  refreshButton.addEventListener("click", () =>
    void run(async () => {
      previews.clear();
      setView(await openPack(packId));
      const missing = view.stickers.filter((s) => s.missing).length;
      setNotice(missing ? `Checked the pack folder: ${missing} Missing.` : "Checked the pack folder: every file is in place.");
    }),
  );
  addButton.addEventListener("click", () =>
    void run(async () => {
      const paths = await pickStickerFiles(true, "Add stickers to this pack");
      if (paths.length) await importPaths(paths);
    }),
  );

  // ---- Bulk import (SPEC §5) ----

  /** Import in natural filename order, whatever order the files came in (owner decision 2026-11-21). */
  async function importPaths(paths: string[]): Promise<void> {
    const result = await importStickers(packId, importOrder(paths));
    setView(result.view);
    setNotice(importSummary(result.addedIds.length, result.rejected.length), result.rejected);
  }

  let unlistenDrop: (() => void) | null = null;
  getCurrentWebview()
    .onDragDropEvent((event) => {
      if (!root.isConnected || dialogOpen()) return;
      const payload = event.payload;
      if (payload.type === "over" || payload.type === "enter") dropZone.classList.add("drop-target");
      else if (payload.type === "leave") dropZone.classList.remove("drop-target");
      else if (payload.type === "drop") {
        dropZone.classList.remove("drop-target");
        if (payload.paths.length) void run(() => importPaths(payload.paths));
      }
    })
    .then((unlisten) => (unlistenDrop = unlisten))
    .catch(() => {});

  // ---- Panel actions ----

  /**
   * Native picker for one image to make the thumbnail from. Local twin of
   * the Editor's pickImageFile (editor/api.ts): it cannot be imported here
   * without crossing the view/tool boundary, but the import formats match.
   * Returns null when cancelled.
   */
  async function pickImageFile(title: string): Promise<string | null> {
    const selected = await open({
      directory: false,
      multiple: false,
      title,
      filters: [{ name: "Images", extensions: IMPORT_EXTENSIONS }],
    });
    return typeof selected === "string" ? selected : null;
  }

  /** Make or replace the thumbnail (SPM-12): a new image, or a copy of a pack sticker, in the Editor's Thumbnail mode. */
  async function editThumbnail(): Promise<void> {
    const choice = await thumbnailSourceDialog(!!view.pack.thumbnail, view.stickers.length > 0);
    const origin: ThumbnailOrigin = { packId, packTitle: view.pack.title };
    if (choice === "new") {
      const path = await pickImageFile("Choose an image for the thumbnail");
      if (path) host.openThumbnailInEditor(path, origin);
    } else if (choice === "sticker") {
      const sticker = await stickerChoiceDialog(view.stickers, previews);
      if (sticker) host.openThumbnailInEditor(await stickerFilePath(sticker.id), origin);
    }
  }

  async function replace(sticker: StickerView): Promise<void> {
    const [path] = await pickStickerFiles(false, `Replace sticker #${sticker.position}`);
    if (!path) return;
    try {
      await checkStickerFile(path);
    } catch (err) {
      // Opened with the slot's origin, so saving offers to replace this sticker (SPEC §5).
      if (await invalidFileDialog(path, errorMessage(err))) host.openInEditor(path, stickerOrigin(sticker, view.pack.title));
      return;
    }
    const next = await replaceSticker(sticker.id, path);
    previews.forget(sticker.id);
    setView(next);
    setNotice(`Sticker #${sticker.position} replaced.`);
  }

  async function remove(stickers: StickerView[]): Promise<void> {
    if (!(await confirmStickerDelete(stickers, previews))) return;
    setView(await deleteStickers(packId, stickers.map((s) => s.id)));
    setNotice(`Deleted ${stickerCountText(stickers.length)}.`);
  }

  /** Delete the thumbnail and its file, after the confirmation (SPM-12). */
  async function removeThumbnail(): Promise<void> {
    if (!(await confirmThumbnailDelete(view, previews))) return;
    previews.forgetThumbnail();
    setView(await deleteThumbnail(packId));
    setNotice("Thumbnail deleted.");
  }

  /**
   * Save a sticker's Emoji String into the Library and the view; resolves with
   * the stored string (the core strips everything that is not an emoji),
   * rejects with the reason. Shared by the detail panel and the Upload list.
   */
  async function persistEmoji(sticker: StickerView, emojiString: string): Promise<string> {
    const saved = await setEmojiString(sticker.id, emojiString);
    view = {
      ...view,
      stickers: view.stickers.map((x) =>
        x.id === saved.id ? { ...x, emojiString: saved.emojiString, emojiWarning: emojiCountWarning(saved.emojiString) } : x,
      ),
    };
    render(); // the tiles' flags and the detail panel follow the edit
    return saved.emojiString;
  }

  const actions: PanelActions = {
    // Edit first asks Edit / Replace / Cancel (owner decision 2026-11-21).
    edit: (s) =>
      void run(async () => {
        const choice = await editChoiceDialog(s.position);
        if (choice === "edit") {
          // Saving the session then offers to replace this sticker (owner decision 2026-11-22).
          host.openInEditor(await stickerFilePath(s.id), stickerOrigin(s, view.pack.title));
        }
        else if (choice === "replace") await replace(s);
      }),
    replace: (s) => void run(() => replace(s)),
    send: (stickers) =>
      void run(async () => {
        const sent = await sendDialog(packId, stickers);
        if (!sent) return;
        if (sent.report.originalsDeleted) {
          // Moved stickers left this pack: reload the rows, no Missing scan.
          previews.clear();
          setView(await loadPackView(packId));
        }
        setNotice(sent.text);
      }),
    reveal: (s) => void run(() => revealSticker(s.id)),
    remove: (stickers) => void run(() => remove(stickers)),
    // Not behind the busy guard: the change event fires on blur, often from
    // the very click that starts another action, and must never be dropped.
    // The Rust LibraryLock serializes it with that action.
    saveEmoji: async (s, emojiString) => {
      try {
        await persistEmoji(s, emojiString);
      } catch (err) {
        message.textContent = errorMessage(err);
        render();
      }
    },
    revealThumbnail: () => void run(() => revealThumbnail(packId)),
    editThumbnail: () => void run(() => editThumbnail()),
    removeThumbnail: () => void run(() => removeThumbnail()),
  };

  // ---- Grid ----

  function tile(sticker: StickerView): HTMLElement {
    const isSelected = selection.ids.includes(sticker.id);
    const art = sticker.missing
      ? el("div", { class: "pm-missing-art" }, "Missing")
      : previewImage(previews.sticker(sticker.id, sticker.format), `Sticker ${sticker.position}`, "pm-tile-img");
    // One flag per tile, Missing first: two don't fit on a tile (owner, 2026-11-22).
    const flags: HTMLElement[] = [];
    if (sticker.missing) flags.push(el("span", { class: "pm-flag pm-flag-missing", title: "The file is not in the pack folder" }, "⚠ Missing"));
    else if (sticker.emojiWarning) {
      flags.push(
        el(
          "span",
          { class: "pm-flag pm-flag-emoji", title: emojiWarning(sticker.emojiString) ?? "" },
          sticker.emojiString === "" ? "No emoji" : "Emoji",
        ),
      );
    }
    const item = el(
      "li",
      {
        class: ["pm-tile", isSelected ? "selected" : "", sticker.missing ? "missing" : ""].join(" ").trim(),
        "data-id": String(sticker.id),
        "aria-selected": String(isSelected),
        "aria-label": `Sticker ${sticker.position}${sticker.missing ? ", Missing" : ""}`,
      },
      el("span", { class: "pm-pos" }, String(sticker.position)),
      art,
      el("span", { class: "pm-flags" }, ...flags),
    );
    item.addEventListener("click", (e) => {
      if (!selectionActive(mode)) return;
      selection = clickSticker(selection, order(), sticker.id, modifiersOf(e));
      render();
    });
    item.addEventListener("pointerdown", (e) => startReorderDrag(e, sticker.id, reorderHost));
    return item;
  }

  function thumbnailTile(): HTMLElement {
    const name = view.pack.thumbnail;
    const format = thumbnailFormat(name);
    const art =
      name && view.thumbnailFile
        ? previewImage(previews.thumbnailOf(packId, format), "Thumbnail", "pm-tile-img")
        : el("div", { class: "pm-thumb-empty" }, name ? "Missing" : "No thumbnail");
    const item = el(
      "li",
      {
        class: ["pm-tile", "pm-thumb-slot", selection.thumbnail ? "selected" : "", view.thumbnailMissing ? "missing" : ""].join(" ").trim(),
        "aria-selected": String(selection.thumbnail),
        "aria-label": "Thumbnail",
      },
      el("span", { class: "pm-thumb-label" }, "Thumbnail"),
      art,
      ...(view.thumbnailMissing ? [el("span", { class: "pm-flags" }, el("span", { class: "pm-flag pm-flag-missing" }, "⚠ Missing"))] : []),
    );
    const choose = () => {
      if (!selectionActive(mode)) return;
      selection = clickThumbnail();
      render();
    };
    item.addEventListener("click", choose);
    return item;
  }

  // ---- Reorder drag (pointer events, see ./reorder-drag) ----

  const reorderHost: ReorderDragHost = {
    grid,
    enabled: () => mode === "reorder" && !busy,
    indexOf: (id: number) => view.stickers.findIndex((s) => s.id === id),
    drop: (id: number, from: number, position: number) =>
      void run(async () => {
        setView(await reorderSticker(id, position));
        setNotice(`Moved sticker #${from + 1} to #${position}; files renamed to match.`);
      }),
  };

  // ---- Keyboard: Esc and Delete (SPEC §5) ----

  const onKey = (e: KeyboardEvent) => {
    if (!root.isConnected || dialogOpen() || busy) return;
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) return;
    if (e.key === "Escape") {
      if (escapeAction(mode) === "exit-reorder") setMode("normal");
      else {
        selection = NO_SELECTION;
        render();
      }
    } else if (e.key === "Delete" && selectionActive(mode) && (selection.ids.length > 0 || (selection.thumbnail && view.pack.thumbnail))) {
      // The thumbnail slot deletes through its own confirmation (SPM-12); an
      // empty slot has nothing to delete, so its Delete key does nothing.
      if (selection.thumbnail) actions.removeThumbnail();
      else actions.remove(selected());
    } else return;
    e.preventDefault();
  };
  document.addEventListener("keydown", onKey);

  // ---- Render ----

  /**
   * The ONE info notice, strictly single-line: an X on the left (owner,
   * 2026-11-22: the Dismiss link alone sits far away on the right), the text
   * (an ellipsis when it does not fit, the full text in its title), an
   * optional extra control kept visible beside it, then Dismiss. Either close
   * control clears the notice (and the rejected files tied to it).
   * The live-region role sits on the text only, so a screen reader announces
   * the text, not the controls.
   */
  function noticeBanner(text: string, extra: HTMLElement | null): HTMLElement {
    const dismiss = () => {
      setNotice("");
      render();
    };
    const close = el("button", { class: "pm-banner-close", type: "button", title: "Dismiss", "aria-label": "Dismiss this message" }, icon("close"));
    const link = el("button", { class: "pm-link", type: "button" }, "Dismiss");
    close.addEventListener("click", dismiss);
    link.addEventListener("click", dismiss);
    const body = el("span", { class: "pm-banner-body", role: "status", title: text }, text);
    return el("div", { class: "pm-banner pm-banner-info" }, close, el("div", { class: "pm-banner-main" }, body, ...(extra ? [extra] : [])), link);
  }

  /** The files an import rejected, each with its reason, in the shared dialog (SPEC §5). */
  function showRejected(): void {
    const files = rejected;
    const dlg = openDialog(
      "Not added",
      [
        el(
          "ul",
          { class: "pm-rejected-list" },
          ...files.map((r) => {
            const row = el("li", {}, el("span", { class: "pm-mono" }, fileNameOf(r.path)), ` ${r.reason}. `);
            // Only files the Editor can import get the button.
            if (editorCanImport(r.path)) {
              const openButton = el("button", { class: "pm-link", type: "button" }, "Open in editor");
              openButton.addEventListener("click", () => {
                dlg.close("close");
                host.openInEditor(r.path);
              });
              row.append(openButton);
            }
            return row;
          }),
        ),
      ],
      [{ label: "Close", value: "close", variant: "primary" }],
      "close",
      { defaultChoice: "close" },
    );
  }

  function renderBanners(): void {
    let show: HTMLElement | null = null;
    if (rejected.length) {
      show = el("button", { class: "pm-link", type: "button", title: "Show… — List the files that were not added, with the reasons" }, "Show…");
      show.addEventListener("click", showRejected);
    }
    banners.replaceChildren(...(notice ? [noticeBanner(notice, show)] : []));
  }

  function renderPanel(): void {
    const kind = mode === "reorder" ? "none" : panelFor(selection);
    // A fresh key per call: each renderPanel rebuilds the panel, as the el()
    // `replaceChildren` did (the emoji box's and the copy button's state start
    // over with it). `flushSync` finishes the render before `render()`'s next
    // line, and nothing here runs inside a React render or commit: the pack
    // view is el() and every caller is an event or an awaited continuation.
    const paint = ++panelPaint;
    const panelElement =
      kind === "detail"
        ? createElement(DetailPanel, { key: paint, sticker: selected()[0], previews, actions })
        : kind === "aggregate"
          ? createElement(AggregatePanel, { key: paint, stickers: selected(), actions })
          : kind === "thumbnail"
            ? createElement(ThumbnailPanel, { key: paint, view, previews, actions })
            : createElement(EmptyPanel, { key: paint, reorder: mode === "reorder" });
    flushSync(() => panelRoot.render(panelElement));
  }

  function render(): void {
    const pack = view.pack;
    const live = pack.status === "live";
    if (document.activeElement !== titleInput) titleInput.value = pack.title;
    if (document.activeElement !== shortInput) shortInput.value = pack.shortName;
    shortInput.disabled = live;
    shortInput.title = live ? SHORT_NAME_LOCKED : "Editable while Draft; renames the pack folder";
    shortNote.textContent = live ? "🔒 Locked" : ""; // short label (owner, 2026-11-22); the tooltip has the reason
    shortNote.title = live ? SHORT_NAME_LOCKED : ""; // the full reason, even if the note is ever cut off
    badgeHost.replaceChildren(statusBadge(pack.status, true));
    // Labels match the dialogs they open ("Go Live?" / "Revert to Draft?"); each reserves the other's width.
    statusButton.replaceChildren(live ? reservedLabel("Revert to Draft", "Go Live") : reservedLabel("Go Live", "Revert to Draft"));
    statusButton.title = live
      ? "The pack does not exist on Telegram (unlocks the Short Name)"
      : "The pack now exists on Telegram (locks the Short Name)";
    const reorder = mode === "reorder";
    reorderButton.textContent = reorder ? "Done reordering" : "Reorder";
    reorderButton.setAttribute("aria-pressed", String(reorder));
    reorderButton.disabled = view.stickers.length < 2 && !reorder;
    reorderButton.title = reorderButton.disabled ? "Reordering needs at least two stickers" : "Drag stickers into a new order (Esc to finish)";
    countText.textContent = stickerCountText(view.stickers.length);
    const countWarning = countWarningText(warningText(view.packSizeWarning), view.stickers.filter((x) => x.missing).length);
    stickerCount.classList.toggle("warn", countWarning !== null);
    stickerCount.title = countWarning ?? "";
    countReasons.textContent = countWarning ? `. ${countWarning}` : "";
    root.classList.toggle("reorder", reorder);
    for (const b of [refreshButton, addButton, revealButton, statusButton]) b.disabled = busy;
    const uploadBlocker = uploadListBlocker(view.stickers.length);
    uploadButton.disabled = busy || uploadBlocker !== null;
    // The success tone (green fill, border and text; no size change) only while enabled and ready to go live.
    const ready = !uploadButton.disabled && readyToGoLive(packFactsOfView(view));
    uploadButton.classList.toggle("tone-success", ready);
    uploadButton.title = uploadBlocker ?? (ready ? UPLOAD_READY_TITLE : UPLOAD_LIST_TITLE);
    titleInput.disabled = busy;
    if (busy) shortInput.disabled = true;

    // The grid takes no keyboard focus (SPM-26): tiles are not focusable, so there is nothing to restore.
    grid.replaceChildren(...view.stickers.map(tile), thumbnailTile());
    renderBanners();
    // Rebuilding the panel would drop a half-typed Emoji String: keep it while editing.
    const editing = document.activeElement instanceof HTMLInputElement || document.activeElement instanceof HTMLTextAreaElement;
    if (!panel.contains(document.activeElement) || !editing) renderPanel();
    host.report(pack.title, busy);
  }

  /** Re-read the pack (no Missing scan); the Editor may have replaced a file, whose cached preview is stale. */
  async function reread(): Promise<void> {
    for (const id of takeChangedStickers()) previews.forget(id);
    // A thumbnail the Editor replaced (SPM-12) is stale the same way.
    if (takeChangedThumbnails().includes(packId)) previews.forgetThumbnail();
    setView(await loadPackView(packId));
  }

  render();
  return {
    element: root,
    reload: () => void run(reread),
    reveal: (id, fresh) => {
      // run() would skip it silently while another action works: say so instead.
      if (busy) {
        message.textContent = REVEAL_BUSY;
        return;
      }
      void run(async () => {
        if (!fresh) await reread();
        // Design decision 2026-11-22: the link leaves Reorder mode and replaces the selection.
        mode = "normal";
        if (id === null) {
          // The thumbnail slot (SPM-12): selected on its own, its panel shown.
          selection = clickThumbnail();
        } else {
          if (!view.stickers.some((s) => s.id === id)) throw new Error(REVEAL_GONE);
          selection = { ids: [id], thumbnail: false, anchor: id };
        }
        render();
        const tile =
          id === null
            ? grid.querySelector<HTMLElement>(".pm-thumb-slot")
            : grid.querySelector<HTMLElement>(`.pm-tile[data-id="${id}"]`);
        tile?.scrollIntoView({ block: "nearest" });
      });
    },
    destroy() {
      document.removeEventListener("keydown", onKey);
      unlistenDrop?.();
      cancelReorderDrag();
      panelRoot.unmount();
      previews.clear();
    },
  };
}
