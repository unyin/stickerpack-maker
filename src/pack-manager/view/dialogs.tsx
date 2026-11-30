// The Pack Manager's dialogs (SPEC §5): create pack, sticker delete
// confirmations with previews, Send to pack, and the hard block for files
// that are not valid stickers.
import { createRef, useEffect, useImperativeHandle, useRef, type Ref } from "react";
import { el, errorMessage } from "../../ui";
import { Combobox } from "../../combobox";
import { defaultPackId, initialFocus, packMemory } from "../model/pack-memory";
import {
  createPack,
  isSendFailure,
  listPacks,
  sendToPack,
  suggestShortName,
  type FileInfo,
  type Pack,
  type PackSummary,
  type PackView,
  type SendReport,
  type StickerView,
} from "../api";
import { rustTrim, shortNameProblem, titleProblem } from "../model/names";
import {
  fileNameOf,
  GO_LIVE_CONFIRMATION,
  matchPacks,
  packsAlphabetical,
  REVERT_TO_DRAFT_WARNING,
  sendReportText,
  statusLabel,
  STICKER_RULE,
  stickerCountText,
  thumbnailFormat,
} from "../model/messages";
import { confirmChoice, openDialog, type DialogHandle } from "../../dialog";
import { bridgeDialog } from "../../react/bridge";
import { previewImage, type Previews } from "./previews";

/** `reserve`: keep the width of the other status's label too (the pack header; see reservedLabel). */
export function statusBadge(status: Pack["status"], reserve = false): HTMLElement {
  const label = statusLabel(status);
  return el("span", { class: `pm-badge pm-badge-${status}` }, reserve ? reservedLabel(label, statusLabel(status === "live" ? "draft" : "live")) : label);
}

/**
 * React twin of `statusBadge`, without `reserve`: the plain label. The Pack
 * list's status cell has no neighbour to hold still; the pack header's React
 * badge takes the reserved variant when that view ports.
 */
export function StatusBadge({ status }: { status: Pack["status"] }) {
  return <span className={`pm-badge pm-badge-${status}`}>{statusLabel(status)}</span>;
}

/**
 * A label that keeps the width of the longer of two (owner, 2026-11-25: the
 * Draft/Live badge and its button never move what follows them in the pack
 * header). The other label is laid over the shown one in the same grid cell,
 * invisible and hidden from assistive technology, so the element is as wide as
 * the longer of the two in whatever font the system draws, with no magic pixel
 * width to break on Windows.
 */
export function reservedLabel(shown: string, other: string): HTMLElement {
  return el("span", { class: "pm-reserve" }, el("span", {}, shown), el("span", { class: "pm-reserve-twin", "aria-hidden": "true" }, other));
}

/**
 * Title and Short Name fields for a new pack: the Short Name previews the
 * auto-derived one until the user edits it (SPEC §5). `read()` gives the
 * Title and the Short Name to send (null = auto-derive). `problem()` is why
 * the form cannot be submitted (null = fine); `onChange` fires on every edit.
 */
export function newPackFields(onEnter: () => void, onChange: () => void = () => {}): {
  fields: HTMLElement;
  title: HTMLInputElement;
  problem(): string | null;
  read(): { title: string; shortName: string | null };
} {
  const title = el("input", { class: "pm-input", type: "text", "aria-label": "Title" }) as HTMLInputElement;
  const shortName = el("input", {
    class: "pm-input pm-mono",
    type: "text",
    spellcheck: "false",
    "aria-label": "Short Name",
  }) as HTMLInputElement;
  const hint = el("p", { class: "muted pm-hint" }, "Derived from the Title; you can edit it while the pack is Draft.");
  let edited = false;
  let request = 0;
  const preview = () => {
    if (edited) return;
    const mine = ++request;
    suggestShortName(title.value)
      .then((name) => {
        if (mine === request && !edited) shortName.value = name;
      })
      .catch(() => {});
  };
  title.addEventListener("input", preview);
  title.addEventListener("input", onChange);
  shortName.addEventListener("input", onChange);
  shortName.addEventListener("input", () => {
    edited = rustTrim(shortName.value) !== "";
    hint.textContent = edited
      ? "Your Short Name: letters, digits and single underscores, starting with a letter. Clear it to derive it from the Title again."
      : "Derived from the Title; you can edit it while the pack is Draft.";
    if (!edited) preview();
  });
  for (const input of [title, shortName]) {
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") onEnter();
    });
  }
  preview();
  const fields = el(
    "div",
    { class: "pm-fields" },
    el("label", { class: "field-label" }, "Title", title),
    el("label", { class: "field-label" }, "Short Name", shortName),
    hint,
  );
  const problem = () => titleProblem(title.value) ?? shortNameProblem(shortName.value);
  return { fields, title, problem, read: () => ({ title: title.value, shortName: edited ? rustTrim(shortName.value) : null }) };
}

/** What a React `NewPackFields` exposes its orchestrator: the el() twin's `title`, `problem()` and `read()`. */
export interface NewPackFieldsHandle {
  /** The Title field, which the create dialog focuses once the body has rendered. */
  readonly title: HTMLInputElement;
  /** Why the form cannot be submitted (null = fine). */
  problem(): string | null;
  /** The Title and the Short Name to send (null = auto-derive). */
  read(): { title: string; shortName: string | null };
}

/**
 * React twin of `newPackFields` above, for the create dialog's bridged body:
 * the same fields, hint and rules. `problem()` and `read()` read the inputs'
 * current values through their refs, never React state, so the orchestrator's
 * `onChange` (which gates the Create button) never sees a value one keystroke
 * stale. The derivation's request-counter race guard and the hint flip are the
 * el() twin's, verbatim.
 */
export function NewPackFields({
  ref,
  onEnter,
  onChange,
}: {
  ref?: Ref<NewPackFieldsHandle>;
  onEnter: () => void;
  onChange: () => void;
}) {
  const titleRef = useRef<HTMLInputElement>(null);
  const shortNameRef = useRef<HTMLInputElement>(null);
  const hintRef = useRef<HTMLParagraphElement>(null);
  // `edited`: the Short Name is the user's now, so it is never derived again
  // until they clear it. `request`: only the latest suggestion writes the field
  // (every keystroke asks, and the answers can arrive out of order).
  const edited = useRef(false);
  const request = useRef(0);
  const preview = (): void => {
    if (edited.current) return;
    const mine = ++request.current;
    suggestShortName(titleRef.current!.value)
      .then((name) => {
        if (mine === request.current && !edited.current) shortNameRef.current!.value = name;
      })
      .catch(() => {});
  };
  // The derived Short Name shows before the first keystroke, as the el() twin's
  // own `preview()` call did; one mount-time ask, so a re-render never asks again.
  useEffect(() => {
    preview();
  }, []);
  useImperativeHandle(
    ref,
    () => ({
      get title(): HTMLInputElement {
        return titleRef.current!;
      },
      problem: () => titleProblem(titleRef.current!.value) ?? shortNameProblem(shortNameRef.current!.value),
      read: () => ({
        title: titleRef.current!.value,
        shortName: edited.current ? rustTrim(shortNameRef.current!.value) : null,
      }),
    }),
    [],
  );
  /** A Short Name edit: the value becomes the user's (freezing derivation) or, cleared, derived again. */
  const onShortNameInput = (): void => {
    const input = shortNameRef.current!;
    onChange();
    edited.current = rustTrim(input.value) !== "";
    hintRef.current!.textContent = edited.current
      ? "Your Short Name: letters, digits and single underscores, starting with a letter. Clear it to derive it from the Title again."
      : "Derived from the Title; you can edit it while the pack is Draft.";
    if (!edited.current) preview();
  };
  const onKeyDown = (e: { key: string }): void => {
    if (e.key === "Enter") onEnter();
  };
  // The hint's text is the twin's to flip, exactly as the el() version writes
  // `hint.textContent`: React renders this node once, and this component has no
  // state and no changing prop, so no re-render ever writes its text back.
  return (
    <div className="pm-fields">
      <label className="field-label">
        Title
        <input
          ref={titleRef}
          className="pm-input"
          type="text"
          aria-label="Title"
          onInput={() => {
            preview();
            onChange();
          }}
          onKeyDown={onKeyDown}
        />
      </label>
      <label className="field-label">
        Short Name
        <input
          ref={shortNameRef}
          className="pm-input pm-mono"
          type="text"
          spellCheck={false}
          aria-label="Short Name"
          onInput={onShortNameInput}
          onKeyDown={onKeyDown}
        />
      </label>
      <p className="muted pm-hint" ref={hintRef}>
        Derived from the Title; you can edit it while the pack is Draft.
      </p>
    </div>
  );
}

/** Create a Draft pack (SPEC §5). Resolves with it, or null when cancelled. */
export async function createPackDialog(): Promise<Pack | null> {
  const form = createRef<NewPackFieldsHandle>();
  const message = createRef<HTMLParagraphElement>();
  let created: Pack | null = null;
  let handle: DialogHandle<"create" | "cancel"> | null = null;
  const syncCreate = () => {
    const create = handle?.buttons.get("create");
    if (!create || !form.current) return;
    const why = form.current.problem();
    create.disabled = why !== null;
    create.title = why ?? "";
    message.current!.textContent = rustTrim(form.current.title.value) === "" ? "" : (why ?? "");
  };
  handle = openDialog<"create" | "cancel">(
    "New pack",
    [],
    [
      {
        label: "Create",
        value: "create",
        variant: "primary",
        action: async () => {
          try {
            const { title, shortName } = form.current!.read();
            created = await createPack(title, shortName);
            return true;
          } catch (err) {
            message.current!.textContent = errorMessage(err);
            return false;
          }
        },
      },
      { label: "Cancel", value: "cancel" },
    ],
    "cancel",
  );
  // The body renders inside `flushSync` (bridgeDialog), so its fields and its
  // message line exist on the next line. The message is React's node with no
  // React children: the orchestrator writes its text, React never does, and the
  // body keeps today's three children — no wrapper element.
  bridgeDialog(
    handle,
    <>
      <NewPackFields ref={form} onEnter={() => handle?.buttons.get("create")?.click()} onChange={syncCreate} />
      <p className="muted">New packs start as Draft.</p>
      <p className="message" role="alert" ref={message} />
    </>,
  );
  syncCreate();
  form.current!.title.focus();
  return (await handle.result) === "create" ? created : null;
}

function stickerCard(sticker: StickerView, previews: Previews, large: boolean): HTMLElement {
  const image = sticker.missing
    ? el("div", { class: "pm-missing-art" }, "Missing")
    : previewImage(previews.sticker(sticker.id, sticker.format), `Sticker ${sticker.position}`, "pm-confirm-img");
  return el(
    "figure",
    { class: large ? "pm-confirm-card large" : "pm-confirm-card" },
    image,
    el(
      "figcaption",
      {},
      el("span", { class: "pm-pos" }, `#${sticker.position}`),
      " ",
      sticker.emojiString === "" ? el("span", { class: "muted" }, "no emoji") : el("span", { class: "pm-emoji" }, sticker.emojiString),
    ),
  );
}

/** Confirm a permanent sticker delete, showing the affected stickers (SPEC §5). */
export function confirmStickerDelete(stickers: readonly StickerView[], previews: Previews): Promise<boolean> {
  const single = stickers.length === 1;
  return confirmChoice(
    single ? `Delete sticker #${stickers[0].position}?` : `Delete ${stickers.length} stickers?`,
    [
      el("div", { class: single ? "pm-confirm-one" : "pm-confirm-grid" }, ...stickers.map((s) => stickerCard(s, previews, single))),
      el(
        "p",
        {},
        single
          ? "The sticker and its file are deleted permanently; the stickers after it move up."
          : "These stickers and their files are deleted permanently; the pack is renumbered to fill the gaps.",
      ),
    ],
    { actionLabel: single ? "Delete sticker" : `Delete ${stickers.length} stickers`, keepLabel: "Cancel", danger: true },
  );
}

/** Draft→Live confirmation: "Go Live?" with Go Live / Keep Draft (default). */
export function confirmGoLive(): Promise<boolean> {
  return confirmChoice("Go Live?", [el("p", {}, GO_LIVE_CONFIRMATION)], { actionLabel: "Go Live", keepLabel: "Keep Draft" });
}

/** Live→Draft warning: "Revert to Draft?" with Make Draft / Keep Live (default). */
export function confirmRevertToDraft(): Promise<boolean> {
  return confirmChoice("Revert to Draft?", [el("p", {}, REVERT_TO_DRAFT_WARNING)], { actionLabel: "Make Draft", keepLabel: "Keep Live" });
}

/** What a sticker's Edit button does next (owner decision 2026-11-21). */
export type EditChoice = "edit" | "replace" | "cancel";

/**
 * Edit asks first: open the sticker in the Editor, run the Replace flow
 * (pick a file for this slot, no Editor), or cancel. Cancel is the safe
 * choice: focused and primary, and what Esc chooses (SPEC §2 conventions).
 */
export function editChoiceDialog(position: number): Promise<EditChoice> {
  return openDialog<EditChoice>(
    `Edit sticker #${position}?`,
    [
      el("p", {}, "Edit opens this sticker in the Editor."),
      el("p", {}, "Replace puts another image file in this slot, keeping its position and emoji."),
    ],
    [
      { label: "Edit", value: "edit" },
      { label: "Replace…", value: "replace" },
      { label: "Cancel", value: "cancel", variant: "primary" },
    ],
    "cancel",
    { defaultChoice: "cancel" },
  ).result;
}

/** Hard block for a file that is not a valid sticker (SPEC §5 replacement rules). Resolves true to open it in the Editor. */
export function invalidFileDialog(path: string, reason: string): Promise<boolean> {
  return confirmChoice(
    "Not a valid sticker",
    [
      el("p", {}, el("strong", {}, fileNameOf(path)), ` ${reason}.`),
      el("p", { class: "muted" }, `A sticker must be ${STICKER_RULE}. Open it in the Editor to make it one.`),
    ],
    { actionLabel: "Open in editor", keepLabel: "Cancel" },
  );
}

/** Where a thumbnail's Create/Replace starts from (SPM-12, SPEC §5). */
export type ThumbnailSource = "new" | "sticker" | "cancel";

/**
 * The thumbnail slot's Create/Replace asks first (SPM-12, SPEC §5): a new
 * image, or a copy of one of the pack's stickers — both are made in the
 * Editor's Thumbnail mode. Cancel is the safe choice: focused, primary, and
 * what Esc chooses (SPEC §2 conventions).
 */
export function thumbnailSourceDialog(hasThumbnail: boolean, canCopySticker: boolean): Promise<ThumbnailSource> {
  const handle = openDialog<ThumbnailSource>(
    hasThumbnail ? "Replace the thumbnail?" : "Create a thumbnail?",
    [
      el("p", {}, "A thumbnail is a 100×100 PNG or WEBP image, made in the Editor."),
      el("p", {}, "Start from a new image, or copy one of this pack's stickers and adjust it."),
    ],
    [
      { label: "From a new image…", value: "new" },
      { label: "From a copy of a sticker…", value: "sticker" },
      { label: "Cancel", value: "cancel", variant: "primary" },
    ],
    "cancel",
    { defaultChoice: "cancel" },
  );
  if (!canCopySticker) {
    // The dialog's button spec has no disabled flag, so the button is
    // reached through the handle; a disabled control shows its reason (SPEC §2).
    const sticker = handle.buttons.get("sticker");
    if (sticker) {
      sticker.disabled = true;
      sticker.title = "This pack has no stickers yet";
    }
  }
  return handle.result;
}

/**
 * The picker card's dimensions (owner re-test 2026-11-23): the plain numbers,
 * no unit - "512×512" - or the em dash when the file cannot be read. The panel
 * meta rows keep dimensionsText's " px" ending; the card is denser.
 */
function pickerDimensions(file: FileInfo | null): string {
  if (!file) return "—";
  return file.width !== null && file.height !== null ? `${file.width}×${file.height}` : "unreadable";
}

/**
 * One sticker as the thumbnail picker shows it (owner re-test 2026-11-23):
 * its preview, position number and dimensions (the plain numbers, no unit),
 * no emoji; the sticker's own detail panel is where its Emoji String belongs.
 */
function choiceCard(sticker: StickerView, previews: Previews): HTMLElement {
  const image = sticker.missing
    ? el("div", { class: "pm-missing-art" }, "Missing")
    : previewImage(previews.sticker(sticker.id, sticker.format), `Sticker ${sticker.position}`, "pm-confirm-img");
  return el(
    "figure",
    { class: "pm-confirm-card" },
    image,
    el("figcaption", {}, el("span", { class: "pm-pos" }, `#${sticker.position}`), " ", el("span", { class: "pm-card-dims" }, pickerDimensions(sticker.file))),
  );
}

/**
 * Copy which sticker (SPM-12): the pack's stickers as clickable cards —
 * preview, position and dimensions, no emoji (owner re-test 2026-11-23).
 * A Missing sticker renders disabled with its reason and cannot be picked.
 * Cancel (the safe choice) and Esc resolve null.
 */
export function stickerChoiceDialog(stickers: readonly StickerView[], previews: Previews): Promise<StickerView | null> {
  let chosen: StickerView | null = null;
  const handle = openDialog<"pick" | "cancel">(
    "Copy which sticker?",
    [
      el("p", {}, "The sticker's image opens in the Editor's Thumbnail mode; saving makes it this pack's thumbnail."),
      el(
        "div",
        { class: "pm-confirm-grid pm-thumb-picker" },
        ...stickers.map((sticker) => {
          const card = choiceCard(sticker, previews);
          if (sticker.missing) {
            card.classList.add("missing");
            card.setAttribute("aria-disabled", "true");
            card.title = "The file is not in the pack folder";
          } else {
            card.addEventListener("click", () => {
              chosen = sticker;
              handle.close("pick");
            });
          }
          return card;
        }),
      ),
    ],
    [{ label: "Cancel", value: "cancel", variant: "primary" }],
    "cancel",
    { defaultChoice: "cancel" },
  );
  return handle.result.then((value) => (value === "pick" ? chosen : null));
}

/** Confirm a permanent thumbnail delete, showing the thumbnail (SPM-12). */
export function confirmThumbnailDelete(view: PackView, previews: Previews): Promise<boolean> {
  const name = view.pack.thumbnail;
  const art =
    name && view.thumbnailFile && !view.thumbnailMissing
      ? previewImage(previews.thumbnailOf(view.pack.id, thumbnailFormat(name)), "Thumbnail", "pm-detail-img")
      : el("div", { class: "pm-missing-art large" }, "File Missing");
  return confirmChoice(
    "Delete thumbnail?",
    [
      el("div", { class: "pm-confirm-one" }, art),
      el("p", {}, "The thumbnail and its file are deleted permanently. The pack's stickers are kept."),
    ],
    { actionLabel: "Delete thumbnail", keepLabel: "Cancel", danger: true },
  );
}

export interface PackPicker {
  /** The pack field with New pack… beside it, then the inline New pack form. */
  readonly elements: HTMLElement[];
  /** The chosen pack, or null. */
  selected(): PackSummary | null;
  /** Load the packs (errors go to the message line) and choose the default. */
  load(): Promise<void>;
  focus(): void;
}

/** One pack in the picker's list: title, Short Name, sticker count and badge. */
function packOption(p: PackSummary, li: HTMLLIElement): void {
  li.classList.add("pack-combo-option");
  li.append(
    el("span", { class: "pm-target-title" }, p.title),
    el("span", { class: "muted pm-mono" }, p.shortName),
    el("span", { class: "muted" }, stickerCountText(p.stickerCount)),
    statusBadge(p.status),
  );
}

/**
 * The target-pack picker of Send to pack and the Editor's save dialog
 * (SPEC §5-6; owner decision 2026-11-22: a combobox like the font picker).
 * Typing filters the packs by Title (or Short Name); **New pack…** beside it
 * creates a Draft pack inline (Title → auto Short Name) and chooses it. It
 * starts on the pack open in the Pack Manager, else the last pack saved into
 * this session, else none (pack-memory.ts). `excludeId` hides a pack (Send's
 * own); `onChange` fires whenever the choice changes.
 */
export function packPicker(options: { message: HTMLElement; excludeId?: number; onChange: () => void }): PackPicker {
  const { message, excludeId, onChange } = options;
  let packs: PackSummary[] = [];
  const combo = new Combobox<PackSummary>({
    label: "Target pack",
    className: "pack-combo",
    emptyText: "No pack matches.",
    placeholder: "Choose a pack…",
    key: (p) => String(p.id),
    text: (p) => p.title,
    match: matchPacks,
    renderOption: packOption,
  });
  combo.onChange(onChange);
  const choose = (p: PackSummary) => {
    // The dialog may have focused the field (opening its list) before the packs loaded.
    combo.select(p);
    onChange();
  };
  const listed = () => packsAlphabetical(packs.filter((p) => p.id !== excludeId));

  const newPackArea = el("div", { class: "pm-new-pack" });
  const newPackButton = el("button", { class: "secondary", type: "button" }, "New pack…") as HTMLButtonElement;
  newPackButton.addEventListener("click", () => {
    newPackButton.disabled = true;
    newPackButton.title = "Create the pack below first";
    const sync = () => {
      const why = form.problem();
      create.disabled = why !== null;
      create.title = why ?? "";
    };
    const form = newPackFields(() => void createInline(), sync);
    const create = el("button", { class: "primary", type: "button" }, "Create and select") as HTMLButtonElement;
    const createInline = async () => {
      if (form.problem()) return;
      try {
        const { title, shortName } = form.read();
        const pack: PackSummary = { ...(await createPack(title, shortName)), stickerCount: 0 };
        packs = [...packs, pack];
        combo.setItems(listed());
        newPackArea.replaceChildren();
        newPackButton.disabled = false;
        newPackButton.title = "";
        choose(pack);
      } catch (err) {
        message.textContent = errorMessage(err);
      }
    };
    create.addEventListener("click", () => void createInline());
    newPackArea.replaceChildren(form.fields, el("div", { class: "actions" }, create));
    sync();
    form.title.focus();
  });

  return {
    elements: [el("div", { class: "pack-combo-row" }, combo.element, newPackButton), newPackArea],
    selected: () => combo.value,
    async load() {
      try {
        packs = await listPacks();
      } catch (err) {
        message.textContent = errorMessage(err);
      }
      const offered = listed();
      combo.setItems(offered);
      if (offered.length === 0) combo.placeholder = excludeId === undefined ? "No packs yet: create one." : "No other packs yet: create one.";
      const id = defaultPackId(offered.map((p) => p.id), packMemory);
      const preselected = offered.find((p) => p.id === id);
      if (preselected && combo.value === null) choose(preselected);
    },
    focus: () => combo.focus(),
  };
}

/**
 * Send to pack (SPEC §5): searchable target list with badges, the current
 * pack excluded, inline New pack, and "Delete originals after sending"
 * (off = Duplicate, on = Move). Resolves with the report text, or null when
 * cancelled. Failures stay in the dialog with their per-file errors.
 */
export async function sendDialog(currentPackId: number, stickers: readonly StickerView[]): Promise<{
  report: SendReport;
  text: string;
} | null> {
  const message = el("div", { class: "message", role: "alert" });
  const moveBox = el("input", { type: "checkbox" }) as HTMLInputElement;
  let handle: DialogHandle<"send" | "cancel"> | null = null;
  const picker = packPicker({
    message,
    excludeId: currentPackId,
    onChange: () => syncSend(),
  });
  // Disabled controls show their reason (SPEC §2).
  function syncSend(): void {
    const send = handle?.buttons.get("send");
    if (!send) return;
    send.disabled = picker.selected() === null;
    send.title = send.disabled ? "Choose a pack to send to" : "";
  }

  let sent: { report: SendReport; text: string } | null = null;
  const send = async (): Promise<boolean> => {
    const chosen = picker.selected();
    if (!chosen) return false;
    try {
      const report = await sendToPack(stickers.map((s) => s.id), chosen.id, moveBox.checked);
      sent = { report, text: sendReportText(report, chosen.title) };
      return true;
    } catch (err) {
      if (isSendFailure(err)) {
        message.replaceChildren(
          el("p", {}, err.message),
          ...(err.fileErrors.length
            ? [el("ul", {}, ...err.fileErrors.map((f) => el("li", {}, `${fileNameOf(f.path)}: ${f.reason}`)))]
            : []),
        );
      } else {
        message.textContent = errorMessage(err);
      }
      return false;
    }
  };
  handle = openDialog<"send" | "cancel">(
    stickers.length === 1 ? `Send sticker #${stickers[0].position} to pack` : `Send ${stickers.length} stickers to pack`,
    [
      ...picker.elements,
      el("label", { class: "pm-check" }, moveBox, " Delete originals after sending"),
      el(
        "p",
        { class: "muted pm-hint" },
        "Off: independent copies (Duplicate). On: the originals are deleted after every copy succeeded, and this pack is renumbered (Move). Copies go to the end of the target pack with their emoji.",
      ),
      message,
    ],
    [
      { label: "Send", value: "send", variant: "primary", action: send },
      { label: "Cancel", value: "cancel" },
    ],
    "cancel",
  );
  syncSend();
  await picker.load();
  if (initialFocus("send", picker.selected() !== null) === "submit") handle.buttons.get("send")?.focus();
  else picker.focus();
  return (await handle.result) === "send" ? sent : null;
}
