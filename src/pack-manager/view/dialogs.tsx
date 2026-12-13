// The Pack Manager's dialogs (SPEC §5): create pack, sticker delete
// confirmations with previews, Send to pack, and the hard block for files
// that are not valid stickers. Every body here is React, rendered by the
// shared dialog (src/react/app-dialog.tsx); each orchestrator below stays a
// plain async function that opens the dialog and awaits its result.
import { createRef, useEffect, useImperativeHandle, useRef, useState, type ReactNode, type Ref } from "react";
import { Picker } from "../../components/picker";
import { Tip } from "../../components/Tip";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import { Input } from "../../components/ui/input";
import { errorMessage } from "../../ui";
import { defaultPackId, packMemory } from "../model/pack-memory";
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
  statusVariant,
  STICKER_RULE,
  stickerCountText,
  thumbnailFormat,
} from "../model/messages";
import { confirmChoice, openDialog, type DialogHandle } from "../../react/app-dialog";
import { PreviewImage, type Previews } from "./previews";

/**
 * A pack's status badge: the plain label, or — in the pack header, where a
 * neighbour holds still — the reserved variant. The Pack list's status cell has
 * no neighbour, so it takes the plain one.
 */
export function StatusBadge({ status, reserve = false }: { status: Pack["status"]; reserve?: boolean }) {
  const label = statusLabel(status);
  return (
    <Badge variant={statusVariant(status)} className="pm-status-badge w-14 justify-center text-center">
      {reserve ? <ReservedLabel shown={label} other={statusLabel(status === "live" ? "draft" : "live")} /> : label}
    </Badge>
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

/** What a `NewPackFields` exposes its orchestrator: the `title`, `problem()` and `read()` it reads live. */
export interface NewPackFieldsHandle {
  /** The Title field, which the create dialog focuses once the body has rendered. */
  readonly title: HTMLInputElement;
  /** Why the form cannot be submitted (null = fine). */
  problem(): string | null;
  /** The Title and the Short Name to send (null = auto-derive). */
  read(): { title: string; shortName: string | null };
}

/**
 * Title and Short Name fields for a new pack (SPEC §5), for the create dialog
 * and the pack picker's inline form: the Short Name previews the auto-derived
 * one until the user edits it. `problem()` and `read()` read the inputs'
 * current values through their refs, never React state, so the orchestrator's
 * `onChange` (which gates the Create button) never sees a value one keystroke
 * stale. `request` is the derivation's race guard: only the latest suggestion
 * writes the field, since every keystroke asks and answers can arrive out of
 * order.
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
  // Preview the derived Short Name and report the live field values before
  // the first keystroke, once the form handle is available.
  useEffect(() => {
    preview();
    onChange();
  }, []);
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
  // The hint's text is this component's to flip, exactly as it writes
  // `hint.textContent`: React renders the node with the initial text only, and
  // a re-render whose JSX text is unchanged leaves the DOM alone.
  return (
    <div className="pm-fields">
      <label className="field-label">
        Title
        <Input
          ref={titleRef}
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
        <Input
          ref={shortNameRef}
          className="pm-mono"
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
  const body = createRef<NewPackFieldsHandle>();
  /** The message line's text: the reason a full Title cannot be submitted, or a failure. */
  const line = { write: (_: string) => {} };
  let created: Pack | null = null;
  let handle: DialogHandle<"create" | "cancel"> | null = null;
  // The Create button is the dialog's, not the body's, so its disabled state and
  // its reason (SPEC §2: a disabled control shows why) are synced through the
  // handle, as before. The message line is the body's state.
  const syncCreate = (): void => {
    const create = handle?.buttons.get("create");
    if (!create || !body.current) return;
    const why = body.current.problem();
    create.disabled = why !== null;
    create.title = why ?? "";
    line.write(rustTrim(body.current.title.value) === "" ? "" : (why ?? ""));
  };
  handle = openDialog<"create" | "cancel">(
    "New pack",
    (opened) => (
      <CreatePackBody
        handle={opened}
        body={body}
        onLine={(write) => {
          line.write = write;
        }}
        onChange={syncCreate}
      />
    ),
    [
      {
        label: "Create",
        value: "create",
        variant: "primary",
        action: async () => {
          try {
            const { title, shortName } = body.current!.read();
            created = await createPack(title, shortName);
            return true;
          } catch (err) {
            line.write(errorMessage(err));
            return false;
          }
        },
      },
      { label: "Cancel", value: "cancel" },
    ],
    "cancel",
    { initialFocus: () => body.current?.title ?? null },
  );
  syncCreate();
  return (await handle.result) === "create" ? created : null;
}

/**
 * The New pack dialog's body: the fields, the Draft note and the message line.
 * Its message line is this component's state; the dialog's Create button is
 * synced by the orchestrator, which owns the handle.
 */
function CreatePackBody({
  handle,
  body,
  onLine,
  onChange,
}: {
  handle: DialogHandle<"create" | "cancel">;
  body: Ref<NewPackFieldsHandle>;
  /** Hand the orchestrator this body's message-line writer. */
  onLine: (write: (text: string) => void) => void;
  onChange: () => void;
}) {
  const [message, setMessage] = useState("");
  useEffect(() => {
    onLine(setMessage);
  }, []);
  return (
    <>
      <NewPackFields ref={body} onEnter={() => handle.buttons.get("create")?.click()} onChange={onChange} />
      <p className="muted">New packs start as Draft.</p>
      <p className="message" role="alert">
        {message}
      </p>
    </>
  );
}

/**
 * One sticker as a confirmation card: its preview (or the Missing art) and its
 * position; no Emoji String (owner revision 2026-12-04, SPM-112). `large` is the single-sticker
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
        <span className="pm-pos">{`#${sticker.position}`}</span>
      </figcaption>
    </figure>
  );
}

/** Confirm a permanent sticker delete, showing the affected stickers (SPEC §5). */
export function confirmStickerDelete(stickers: readonly StickerView[], previews: Previews): Promise<boolean> {
  const single = stickers.length === 1;
  return confirmChoice(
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
  return confirmChoice(
    "Go Live?",
    <p>{GO_LIVE_CONFIRMATION}</p>,
    { actionLabel: "Go Live", keepLabel: "Keep Draft" },
  );
}

/** Live→Draft warning: "Revert to Draft?" with Make Draft / Keep Live (default). */
export function confirmRevertToDraft(): Promise<boolean> {
  return confirmChoice(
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
  return openDialog<EditChoice>(
    `Edit sticker #${position}?`,
    <>
      <p>Edit opens this sticker in the Editor.</p>
      <p>Replace puts another image file in this slot, keeping its position and emoji.</p>
    </>,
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
    <>
      <p className="selectable">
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
    <>
      <p>A thumbnail is a 100×100 PNG or WEBP image, made in the Editor.</p>
      <p>Start from a new image, or copy one of this pack's stickers and adjust it.</p>
    </>,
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
 * A Missing sticker renders disabled with its reason and cannot be picked.
 */
function ChoiceCard({ sticker, previews, onPick }: { sticker: StickerView; previews: Previews; onPick: () => void }) {
  const missing = sticker.missing;
  return (
    <Tip text={missing ? "The file is not in the pack folder" : undefined}>
      <figure
        className={missing ? "pm-confirm-card missing" : "pm-confirm-card"}
        aria-disabled={missing ? "true" : undefined}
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
    </Tip>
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
    (opened) => (
      <StickerChoiceBody handle={opened} stickers={stickers} previews={previews} onPick={(sticker) => (chosen = sticker)} />
    ),
    [{ label: "Cancel", value: "cancel", variant: "primary" }],
    "cancel",
    { defaultChoice: "cancel" },
  );
  return handle.result.then((value) => (value === "pick" ? chosen : null));
}

/** Confirm a permanent thumbnail delete, showing the thumbnail (SPM-12). */
export function confirmThumbnailDelete(view: PackView, previews: Previews): Promise<boolean> {
  const name = view.pack.thumbnail;
  return confirmChoice(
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

/** What a `PackPickerField` exposes its orchestrator. */
export interface PackPickerHandle {
  /** The chosen pack, or null. */
  selected(): PackSummary | null;
  /** Resolves once the pack list has loaded (and a remembered pack chosen). */
  loaded(): Promise<void>;
  /** Put focus in the pack field, which opens its list (SPEC §5's Send-to-pack rule). */
  focus(): void;
}

/** One pack in the picker's list: title, Short Name, sticker count and badge, in the old option's four columns. */
function PackOption({ pack }: { pack: PackSummary }) {
  return (
    <span className="pack-combo-option">
      <span className="pm-target-title">{pack.title}</span>
      <span className="muted pm-mono">{pack.shortName}</span>
      <span className="muted">{stickerCountText(pack.stickerCount)}</span>
      <StatusBadge status={pack.status} />
    </span>
  );
}

/**
 * The target-pack picker of Send to pack and the Editor's save dialog
 * (SPEC §5-6): the app's one search field (src/components/picker.tsx) over the
 * packs — Title, Short Name, sticker count and Draft/Live badge per option,
 * typed text filtering by Title then Short Name (matchPacks). **New pack…**
 * beside it creates a Draft pack inline (Title → auto Short Name) and chooses
 * it. It starts on the pack open in the Pack Manager, else the last pack saved
 * into this session, else none (pack-memory.ts). `excludeId` leaves out the
 * pack Send to pack sends from; `onChange` fires whenever the choice changes.
 */
export function PackPickerField({
  ref,
  excludeId,
  onChange,
  onError,
}: {
  ref?: Ref<PackPickerHandle>;
  /** A pack the field must not offer (Send to pack's own). */
  excludeId?: number;
  /** The choice changed, a default included. */
  onChange: () => void;
  /** Why the list could not load, or a new pack could not be created. */
  onError: (text: string) => void;
}) {
  const [packs, setPacks] = useState<PackSummary[]>([]);
  const [value, setValue] = useState<PackSummary | null>(null);
  const [loaded, setLoaded] = useState(false);
  // The inline New pack… form: open, and why its Create button is gated.
  const [creating, setCreating] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const form = useRef<NewPackFieldsHandle>(null);
  const field = useRef<HTMLInputElement>(null);
  /** The choice, read synchronously: the orchestrator's submit asks before a re-render lands. */
  const chosen = useRef<PackSummary | null>(null);
  const settle = useRef<() => void>(() => {});
  const ready = useRef<Promise<void> | null>(null);
  ready.current ??= new Promise<void>((resolve) => (settle.current = resolve));
  const offered = packsAlphabetical(packs.filter((p) => p.id !== excludeId));

  const choose = (pack: PackSummary | null): void => {
    chosen.current = pack;
    setValue(pack);
    onChange();
  };

  // The packs, once per dialog: the errors go to the dialog's message line.
  useEffect(() => {
    let live = true;
    listPacks().then(
      (listed) => {
        if (!live) return;
        setPacks(listed);
        setLoaded(true);
      },
      (err) => {
        if (!live) return;
        onError(errorMessage(err));
        setLoaded(true);
      },
    );
    return () => {
      live = false;
    };
  }, []);
  useEffect(() => {
    if (loaded) settle.current();
  }, [loaded]);
  // The remembered pack, once the list is there. `choose` reports it like a pick.
  useEffect(() => {
    if (!loaded || chosen.current !== null) return;
    const id = defaultPackId(offered.map((p) => p.id), packMemory);
    const preselected = offered.find((p) => p.id === id);
    if (preselected) choose(preselected);
  }, [loaded]);
  // The inline form takes the focus when it opens, as New pack… did.
  useEffect(() => {
    if (creating) form.current?.title.focus();
  }, [creating]);

  useImperativeHandle(
    ref,
    () => ({
      selected: () => chosen.current,
      loaded: () => ready.current!,
      focus: () => field.current?.focus(),
    }),
    [],
  );

  const empty = loaded && offered.length === 0;
  /** Create the inline pack and choose it; a failure stays in the message line. */
  const createInline = async (): Promise<void> => {
    if (!form.current || form.current.problem()) return;
    try {
      const { title, shortName } = form.current.read();
      const pack: PackSummary = { ...(await createPack(title, shortName)), stickerCount: 0 };
      setPacks((now) => [...now, pack]);
      setCreating(false);
      setProblem(null);
      choose(pack);
    } catch (err) {
      onError(errorMessage(err));
    }
  };

  return (
    <>
      <div className="pack-combo-row">
        <Picker<PackSummary>
          kind="pack"
          label="Target pack"
          placeholder={empty ? (excludeId === undefined ? "No packs yet: create one." : "No other packs yet: create one.") : "Choose a pack…"}
          emptyText="No pack matches."
          items={offered}
          value={value}
          itemKey={(pack) => String(pack.id)}
          itemText={(pack) => pack.title}
          match={matchPacks}
          renderItem={(pack) => <PackOption pack={pack} />}
          inputRef={field}
          onPick={choose}
        />
        <Tip text={creating ? "Create the pack below first" : undefined}>
          <Button variant="outline" type="button" disabled={creating} onClick={() => setCreating(true)}>
            New pack…
          </Button>
        </Tip>
      </div>
      <div className="pm-new-pack">
        {creating ? (
          <>
            <NewPackFields ref={form} onEnter={() => void createInline()} onChange={() => setProblem(form.current?.problem() ?? null)} />
            <div className="actions">
              <Tip text={problem ?? undefined}>
                <Button type="button" disabled={problem !== null} onClick={() => void createInline()}>
                  Create and select
                </Button>
              </Tip>
            </div>
          </>
        ) : null}
      </div>
    </>
  );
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
  const picker = createRef<PackPickerHandle>();
  /** The body's message line, which the picker's and send()'s failures write. */
  const line = { write: (_: ReactNode) => {} };
  /** "Delete originals after sending": read by send(), which runs on a press. */
  const move = { on: false };
  let handle: DialogHandle<"send" | "cancel"> | null = null;
  // Disabled controls show their reason (SPEC §2). The Send button is the
  // dialog's, so it is synced through the handle whenever the choice changes.
  function syncSend(): void {
    const send = handle?.buttons.get("send");
    if (!send) return;
    send.disabled = (picker.current?.selected() ?? null) === null;
    send.title = send.disabled ? "Choose a pack to send to" : "";
  }

  let sent: { report: SendReport; text: string } | null = null;
  const send = async (): Promise<boolean> => {
    const chosen = picker.current?.selected() ?? null;
    if (!chosen) return false;
    try {
      const report = await sendToPack(stickers.map((s) => s.id), chosen.id, move.on);
      sent = { report, text: sendReportText(report, chosen.title) };
      return true;
    } catch (err) {
      // A send can fail after Esc closed the dialog: the body is gone then and
      // its state setter writes nothing.
      if (isSendFailure(err)) {
        line.write(
          <>
            <p>{err.message}</p>
            {err.fileErrors.length > 0 ? (
              <ul>
                {err.fileErrors.map((file, index) => (
                  <li key={index}>{`${fileNameOf(file.path)}: ${file.reason}`}</li>
                ))}
              </ul>
            ) : null}
          </>,
        );
      } else line.write(errorMessage(err));
      return false;
    }
  };
  handle = openDialog<"send" | "cancel">(
    stickers.length === 1 ? `Send sticker #${stickers[0].position} to pack` : `Send ${stickers.length} stickers to pack`,
    (
      <SendBody
        picker={picker}
        excludeId={currentPackId}
        move={move}
        onLine={(write) => {
          line.write = write;
        }}
        onChange={syncSend}
      />
    ),
    [
      { label: "Send", value: "send", variant: "primary", action: send },
      { label: "Cancel", value: "cancel" },
    ],
    "cancel",
  );
  syncSend();
  await picker.current!.loaded();
  // Send to pack always starts in the pack field, even on a remembered pack, so
  // Enter never sends before the user has looked (owner decision 2026-11-22):
  // the field is focused and its list closed again by the default's choice, so
  // Enter opens the list rather than pressing a button. Unconditional, because
  // initialFocus only ever names Save's submit button, never Send's (SPEC §5).
  picker.current!.focus();
  return (await handle.result) === "send" ? sent : null;
}

/** The Send to pack body: the pack picker, the Move checkbox, its hint and the message line. */
function SendBody({
  picker,
  excludeId,
  move,
  onLine,
  onChange,
}: {
  picker: Ref<PackPickerHandle>;
  excludeId: number;
  /** Written by the checkbox, read by send(). */
  move: { on: boolean };
  /** Hand the orchestrator this body's message-line writer. */
  onLine: (write: (line: ReactNode) => void) => void;
  /** The pack choice changed: the Send button's state follows. */
  onChange: () => void;
}) {
  const [error, setError] = useState<ReactNode>(null);
  useEffect(() => {
    onLine(setError);
  }, []);
  return (
    <>
      <PackPickerField ref={picker} excludeId={excludeId} onChange={onChange} onError={setError} />
      <label className="pm-check">
        <Checkbox
          onCheckedChange={(checked) => {
            move.on = checked;
          }}
        />{" "}
        Delete originals after sending
      </label>
      <p className="muted pm-hint">
        Off: independent copies (Duplicate). On: the originals are deleted after every copy succeeded, and this pack is
        renumbered (Move). Copies go to the end of the target pack with their emoji.
      </p>
      <div className="message" role="alert">
        {error}
      </div>
    </>
  );
}
