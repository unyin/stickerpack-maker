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
import { openDialog, type DialogHandle } from "../../dialog";
import { bridgeDialog, bridgedConfirm } from "../../react/bridge";
import { PreviewImage, type Previews } from "./previews";

/** `reserve`: keep the width of the other status's label too (the pack header; see reservedLabel). */
export function statusBadge(status: Pack["status"], reserve = false): HTMLElement {
  const label = statusLabel(status);
  return el("span", { class: `pm-badge pm-badge-${status}` }, reserve ? reservedLabel(label, statusLabel(status === "live" ? "draft" : "live")) : label);
}

/**
 * React twin of `statusBadge`: the plain label, or — in the pack header, where
 * a neighbour holds still — the reserved variant. The Pack list's status cell
 * has no neighbour, so it takes the plain one.
 */
export function StatusBadge({ status, reserve = false }: { status: Pack["status"]; reserve?: boolean }) {
  const label = statusLabel(status);
  return (
    <span className={`pm-badge pm-badge-${status}`}>
      {reserve ? <ReservedLabel shown={label} other={statusLabel(status === "live" ? "draft" : "live")} /> : label}
    </span>
  );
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

/** React twin of `reservedLabel`: the same markup, for the pack header's badge and status button. */
export function ReservedLabel({ shown, other }: { shown: string; other: string }) {
  return (
    <span className="pm-reserve">
      <span>{shown}</span>
      <span className="pm-reserve-twin" aria-hidden="true">
        {other}
      </span>
    </span>
  );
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

/**
 * One sticker as a confirmation card: its preview (or the Missing art), its
 * position and its Emoji String, or "no emoji". `large` is the single-sticker
 * confirmation, which shows it bigger (`pm-confirm-card large`).
 */
function StickerCard({ sticker, previews, large }: { sticker: StickerView; previews: Previews; large: boolean }) {
  return (
    <figure className={large ? "pm-confirm-card large" : "pm-confirm-card"}>
      {sticker.missing ? (
        <div className="pm-missing-art">Missing</div>
      ) : (
        <PreviewImage promise={previews.sticker(sticker.id, sticker.format)} alt={`Sticker ${sticker.position}`} className="pm-confirm-img" />
      )}
      <figcaption>
        <span className="pm-pos">{`#${sticker.position}`}</span>{" "}
        {sticker.emojiString === "" ? <span className="muted">no emoji</span> : <span className="pm-emoji">{sticker.emojiString}</span>}
      </figcaption>
    </figure>
  );
}

/** Confirm a permanent sticker delete, showing the affected stickers (SPEC §5). */
export function confirmStickerDelete(stickers: readonly StickerView[], previews: Previews): Promise<boolean> {
  const single = stickers.length === 1;
  return bridgedConfirm(
    single ? `Delete sticker #${stickers[0].position}?` : `Delete ${stickers.length} stickers?`,
    <>
      <div className={single ? "pm-confirm-one" : "pm-confirm-grid"}>
        {stickers.map((sticker) => (
          <StickerCard key={sticker.id} sticker={sticker} previews={previews} large={single} />
        ))}
      </div>
      <p>
        {single
          ? "The sticker and its file are deleted permanently; the stickers after it move up."
          : "These stickers and their files are deleted permanently; the pack is renumbered to fill the gaps."}
      </p>
    </>,
    { actionLabel: single ? "Delete sticker" : `Delete ${stickers.length} stickers`, keepLabel: "Cancel", danger: true },
  );
}

/** Draft→Live confirmation: "Go Live?" with Go Live / Keep Draft (default). */
export function confirmGoLive(): Promise<boolean> {
  return bridgedConfirm(
    "Go Live?",
    <p>{GO_LIVE_CONFIRMATION}</p>,
    { actionLabel: "Go Live", keepLabel: "Keep Draft" },
  );
}

/** Live→Draft warning: "Revert to Draft?" with Make Draft / Keep Live (default). */
export function confirmRevertToDraft(): Promise<boolean> {
  return bridgedConfirm(
    "Revert to Draft?",
    <p>{REVERT_TO_DRAFT_WARNING}</p>,
    { actionLabel: "Make Draft", keepLabel: "Keep Live" },
  );
}

/** What a sticker's Edit button does next (owner decision 2026-11-21). */
export type EditChoice = "edit" | "replace" | "cancel";

/**
 * Edit asks first: open the sticker in the Editor, run the Replace flow
 * (pick a file for this slot, no Editor), or cancel. Cancel is the safe
 * choice: focused and primary, and what Esc chooses (SPEC §2 conventions).
 */
export function editChoiceDialog(position: number): Promise<EditChoice> {
  const handle = openDialog<EditChoice>(
    `Edit sticker #${position}?`,
    [],
    [
      { label: "Edit", value: "edit" },
      { label: "Replace…", value: "replace" },
      { label: "Cancel", value: "cancel", variant: "primary" },
    ],
    "cancel",
    { defaultChoice: "cancel" },
  );
  bridgeDialog(
    handle,
    <>
      <p>Edit opens this sticker in the Editor.</p>
      <p>Replace puts another image file in this slot, keeping its position and emoji.</p>
    </>,
  );
  return handle.result;
}

/** Hard block for a file that is not a valid sticker (SPEC §5 replacement rules). Resolves true to open it in the Editor. */
export function invalidFileDialog(path: string, reason: string): Promise<boolean> {
  return bridgedConfirm(
    "Not a valid sticker",
    <>
      <p>
        <strong>{fileNameOf(path)}</strong> {reason}.
      </p>
      <p className="muted">{`A sticker must be ${STICKER_RULE}. Open it in the Editor to make it one.`}</p>
    </>,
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
    [],
    [
      { label: "From a new image…", value: "new" },
      { label: "From a copy of a sticker…", value: "sticker" },
      { label: "Cancel", value: "cancel", variant: "primary" },
    ],
    "cancel",
    { defaultChoice: "cancel" },
  );
  bridgeDialog(
    handle,
    <>
      <p>A thumbnail is a 100×100 PNG or WEBP image, made in the Editor.</p>
      <p>Start from a new image, or copy one of this pack's stickers and adjust it.</p>
    </>,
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
 * A Missing sticker renders disabled with its reason and cannot be picked.
 */
function ChoiceCard({ sticker, previews, onPick }: { sticker: StickerView; previews: Previews; onPick: () => void }) {
  const missing = sticker.missing;
  return (
    <figure
      className={missing ? "pm-confirm-card missing" : "pm-confirm-card"}
      aria-disabled={missing ? "true" : undefined}
      title={missing ? "The file is not in the pack folder" : undefined}
      onClick={missing ? undefined : onPick}
    >
      {missing ? (
        <div className="pm-missing-art">Missing</div>
      ) : (
        <PreviewImage promise={previews.sticker(sticker.id, sticker.format)} alt={`Sticker ${sticker.position}`} className="pm-confirm-img" />
      )}
      <figcaption>
        <span className="pm-pos">{`#${sticker.position}`}</span>{" "}
        <span className="pm-card-dims">{pickerDimensions(sticker.file)}</span>
      </figcaption>
    </figure>
  );
}

/** The picker's body: the intro line and the clickable cards; a card picks its sticker and closes the dialog. */
function StickerChoiceBody({
  handle,
  stickers,
  previews,
  onPick,
}: {
  /** The dialog's handle: a picked card closes it as a pick. */
  handle: DialogHandle<"pick" | "cancel">;
  stickers: readonly StickerView[];
  previews: Previews;
  /** Remember the picked sticker, for the orchestrator's result. */
  onPick: (sticker: StickerView) => void;
}) {
  return (
    <>
      <p>The sticker's image opens in the Editor's Thumbnail mode; saving makes it this pack's thumbnail.</p>
      <div className="pm-confirm-grid pm-thumb-picker">
        {stickers.map((sticker) => (
          <ChoiceCard
            key={sticker.id}
            sticker={sticker}
            previews={previews}
            onPick={() => {
              onPick(sticker);
              handle.close("pick");
            }}
          />
        ))}
      </div>
    </>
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
    [],
    [{ label: "Cancel", value: "cancel", variant: "primary" }],
    "cancel",
    { defaultChoice: "cancel" },
  );
  bridgeDialog(handle, <StickerChoiceBody handle={handle} stickers={stickers} previews={previews} onPick={(sticker) => (chosen = sticker)} />);
  return handle.result.then((value) => (value === "pick" ? chosen : null));
}

/** Confirm a permanent thumbnail delete, showing the thumbnail (SPM-12). */
export function confirmThumbnailDelete(view: PackView, previews: Previews): Promise<boolean> {
  const name = view.pack.thumbnail;
  return bridgedConfirm(
    "Delete thumbnail?",
    <>
      <div className="pm-confirm-one">
        {name && view.thumbnailFile && !view.thumbnailMissing ? (
          <PreviewImage promise={previews.thumbnailOf(view.pack.id, thumbnailFormat(name))} alt="Thumbnail" className="pm-detail-img" />
        ) : (
          <div className="pm-missing-art large">File Missing</div>
        )}
      </div>
      <p>The thumbnail and its file are deleted permanently. The pack's stickers are kept.</p>
    </>,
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
  // The body's message line and Move checkbox are React's nodes, read and
  // written through their refs: React renders the line with no children, so the
  // picker's and send()'s own text writes below own it.
  const message = createRef<HTMLDivElement>();
  const moveBox = createRef<HTMLInputElement>();
  let handle: DialogHandle<"send" | "cancel"> | null = null;
  // Built below, once the body's message line exists; every read here happens
  // after that assignment (a click, or picker.load's choose).
  let picker: PackPicker;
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
      const report = await sendToPack(stickers.map((s) => s.id), chosen.id, moveBox.current!.checked);
      sent = { report, text: sendReportText(report, chosen.title) };
      return true;
    } catch (err) {
      // A send can fail after Esc closed the dialog: React nulls the ref then,
      // and the line it named is gone with the dialog.
      const line = message.current;
      if (line) {
        if (isSendFailure(err)) {
          line.replaceChildren(
            el("p", {}, err.message),
            ...(err.fileErrors.length
              ? [el("ul", {}, ...err.fileErrors.map((f) => el("li", {}, `${fileNameOf(f.path)}: ${f.reason}`)))]
              : []),
          );
        } else {
          line.textContent = errorMessage(err);
        }
      }
      return false;
    }
  };
  handle = openDialog<"send" | "cancel">(
    stickers.length === 1 ? `Send sticker #${stickers[0].position} to pack` : `Send ${stickers.length} stickers to pack`,
    [],
    [
      { label: "Send", value: "send", variant: "primary", action: send },
      { label: "Cancel", value: "cancel" },
    ],
    "cancel",
  );
  // The body is React's fragment of its three nodes — the Move label, the hint
  // and the message line — rendered in the order they had. The picker's two
  // el() elements are prepended right after, so they still lead the body:
  // React's fragment never inserts at the container after its first commit.
  bridgeDialog(
    handle,
    <>
      <label className="pm-check">
        <input ref={moveBox} type="checkbox" /> Delete originals after sending
      </label>
      <p className="muted pm-hint">
        Off: independent copies (Duplicate). On: the originals are deleted after every copy succeeded, and this pack is
        renumbered (Move). Copies go to the end of the target pack with their emoji.
      </p>
      <div className="message" role="alert" ref={message} />
    </>,
  );
  picker = packPicker({ message: message.current!, excludeId: currentPackId, onChange: () => syncSend() });
  handle.dialog.querySelector<HTMLElement>(".app-dialog-body")!.prepend(...picker.elements);
  // The picker's field is the body's first focusable, so `showModal()` used to
  // land on it — opening its list — when those elements were part of the el()
  // body. The bridge renders them after the dialog is shown, so the field is
  // focused here first: the list opens and the default pack closes it again in
  // `load()`, exactly as before, and the initial-focus rule below finds it
  // focused already (a second `focus()` fires no event).
  picker.focus();
  syncSend();
  await picker.load();
  if (initialFocus("send", picker.selected() !== null) === "submit") handle.buttons.get("send")?.focus();
  else picker.focus();
  return (await handle.result) === "send" ? sent : null;
}
