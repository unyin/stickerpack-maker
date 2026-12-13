// The pack list (SPEC §5): create, open, reorder, and delete packs. Each time
// it is shown, every pack gets the full open check (recovery, then desync
// detection; SPEC §4, ADR-0004), and each row reports what it found: a
// thumbnail, the Title and Short Name, a status badge that carries the pack's
// issues (model/pack-issues.ts, the same rule as the Pack view's Upload…
// button), the Draft/Live badge, Open in explorer, and Delete. The row's grip
// drags it to a new place in the stored display order (pack-list-drag.ts).
//
// The state and the commands live in PackListStore, which the controller owns
// (views/pack-manager.tsx): this screen renders from it and holds no state of
// its own, so the list keeps everything while its host section is moved in and
// out of `.pm`.
import { useEffect, useRef, useSyncExternalStore, type RefObject } from "react";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Icon } from "../../react/Icon";
import { Tip } from "../../components/Tip";
import { errorMessage } from "../../ui";
import { fileManagerText } from "../../platform";
import { revealPack, type PackListEntry } from "../api";
import { noPackMatchText, packCountText, statusLabel, statusVariant, thumbnailFormat } from "../model/messages";
import { statusBadgeOf } from "../model/pack-issues";
import { reorderAllowed, searchView } from "../model/pack-search";
import { rowClickOpens, rowThumbnail } from "../model/pack-row";
import { createPackDialog } from "./dialogs";
import { rowClickSuppressed, startRowDrag, type RowDragHost } from "./pack-list-drag";
import type { PackListStore } from "./pack-list-store";
import { PreviewImage } from "./previews";

/**
 * The list screen: the head with Search and New pack…, the intro line, the
 * message and notice lines, and the rows. The controller builds its host
 * `<section class="view pm-list">` and moves that whole section in and out of
 * `.pm`, so this root's container is the real host element and never moves
 * out of it (plan.md binding contract #2's in-place case).
 */
export function PackList({ store, onOpen }: { store: PackListStore; onOpen: (packId: number) => void }) {
  // Re-render on every store change; the snapshot is only the version counter,
  // so every field below is read from the store object itself.
  useSyncExternalStore(store.subscribe, store.getSnapshot);
  const listRef = useRef<HTMLUListElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  // The drag host, rebuilt each render so `drop` reads the store's current
  // state. `list` resolves off the ref: the one mounted `<ul>`, the node the
  // ghost measures and the drag re-queries the rows in.
  const hostRef = useRef<RowDragHost>(null!);
  hostRef.current = {
    get list(): HTMLElement {
      return listRef.current!;
    },
    drop: (packId, position) => void store.reorder(packId, position),
  };

  // `input` covers typing and the clear button; `search` covers Esc-to-clear,
  // which fires only the native event, with the field already empty — the
  // controlled value comes from the store, so the handler syncs it from the
  // element.
  useEffect(() => {
    const input = searchRef.current!;
    const cleared = (): void => store.setSearch(input.value);
    input.addEventListener("search", cleared);
    return () => input.removeEventListener("search", cleared);
  }, [store]);

  const packs = store.packs;
  const view = searchView(packs ?? [], store.search);

  async function newPack(): Promise<void> {
    const pack = await createPackDialog();
    if (pack) onOpen(pack.id);
  }

  return (
    <>
      <div className="pm-list-head">
        <div className="pm-list-title">
          <h1>Pack Manager</h1>
          {/* Blank until the first load paints: a first open never flashes "0 packs". */}
          <span className="pm-pack-count">
            {packs === null ? "" : packCountText(packs.length, view.filtering ? view.shownIds.size : null)}
          </span>
        </div>
        <div className="pm-list-actions">
          <Input
            ref={searchRef}
            type="search"
            className="pm-search"
            placeholder="Search packs"
            aria-label="Search packs by Title or Short Name"
            value={store.search}
            onChange={(e) => store.setSearch(e.target.value)}
          />
          <Button type="button" onClick={() => void newPack()}>
            New pack…
          </Button>
        </div>
      </div>
      <p className="muted">Organise stickers into packs. Files are named in pack order, ready to drag into @Stickers.</p>
      <p className="message pm-list-message" role="alert">
        {store.message.text}
      </p>
      <p className="pm-notice" role="status">
        {store.notice}
      </p>
      <ul className={view.filtering ? "pm-pack-list filtering" : "pm-pack-list"} ref={listRef}>
        {/* Childless until the first load paints (no empty item, no match item,
            no counts), so a steady first open never flashes "No packs yet". The
            search hides rows through `hidden`: typing rebuilds no row and drops
            no Previews cache. */}
        {packs !== null && (
          <>
            {packs.map((pack) => (
              <PackRow
                key={`${store.paints}:${pack.id}`}
                pack={pack}
                store={store}
                onOpen={onOpen}
                host={hostRef}
                hidden={!view.shownIds.has(pack.id)}
              />
            ))}
            <li className="pm-empty-item muted" hidden={packs.length > 0}>
              No packs yet. Create one to start.
            </li>
            <li className="pm-empty-item muted" hidden={!view.noMatch}>
              {noPackMatchText(store.search)}
            </li>
          </>
        )}
      </ul>
    </>
  );
}

/**
 * One row, the el() tree's exact nodes: the grip, the thumbnail cell, the title
 * button, the issues badge, the Draft/Live badge, Open in explorer and Delete.
 * The row is a SUBGRID of the list, so its columns line up across rows.
 */
function PackRow({
  pack,
  store,
  onOpen,
  host,
  hidden,
}: {
  pack: PackListEntry;
  store: PackListStore;
  onOpen: (packId: number) => void;
  host: RefObject<RowDragHost>;
  hidden: boolean;
}) {
  const itemRef = useRef<HTMLLIElement>(null);
  const cache = store.previews.get(pack.id)!;
  const choice = rowThumbnail(pack);
  const badge = statusBadgeOf(pack);
  const files = fileManagerText();
  const folderLabel = files.packFolderLabel(pack.title);
  return (
    <li
      ref={itemRef}
      className="pm-pack-row"
      data-id={String(pack.id)}
      hidden={hidden}
      // The whole row opens the pack, except the grip and the buttons (the
      // title button has its own handler). A handler, not an overlay: an overlay
      // would cover the thumbnail's and badges' tooltips.
      onClick={(e) => {
        const onControl = (e.target as Element).closest("button, .pm-grip") !== null;
        if (rowClickOpens({ onControl, endsDrag: rowClickSuppressed() })) onOpen(pack.id);
      }}
    >
      <Tip text="Drag to reorder">
        <span
          className="pm-grip"
          // Pointer-only (no keyboard route), and no drag while the search filters:
          // a hidden row makes the drop position ambiguous.
          onPointerDown={(e) => {
            if (!reorderAllowed(store.search)) return;
            startRowDrag(e.nativeEvent, itemRef.current!, pack.id, host.current);
          }}
        >
          <Icon name="grip" />
        </span>
      </Tip>
      {/* The thumbnail cell: its own thumbnail, the first sticker standing in, the Missing art, or nothing. */}
      <Tip text={choice.title}>
        <div className={choice.kind === "first" ? "pm-row-thumb fallback" : "pm-row-thumb"}>
          {choice.kind === "own" && (
            <PreviewImage promise={cache.thumbnailOf(pack.id, thumbnailFormat(pack.thumbnail))} alt="" className="pm-row-img" />
          )}
          {choice.kind === "first" && (
            <PreviewImage promise={cache.sticker(choice.stickerId, pack.firstSticker?.format ?? "png")} alt="" className="pm-row-img" />
          )}
          {choice.kind === "missing" && <div className="pm-missing-art tone-warning tone-surface">Missing</div>}
          {choice.kind === "none" && <div className="pm-thumb-empty">None</div>}
        </div>
      </Tip>
      <Tip text={`Open this pack — ${pack.title} (${pack.shortName})`}>
        <button className="pm-pack-open" type="button" onClick={() => onOpen(pack.id)}>
          <span className="pm-pack-title">{pack.title}</span>
          <span className="muted pm-mono">{pack.shortName}</span>
        </button>
      </Tip>
      {/* The status badge: the pack's issues or Ready to upload; a failed check reads as its own issue. */}
      <span className="pm-status-cell">
        {pack.checkError !== null ? (
          <Tip text={pack.checkError}>
            <Badge variant="warning">Check failed</Badge>
          </Tip>
        ) : (
          badge !== null && (
            <Tip text={badge.title}>
              <Badge variant={badge.tone === "ready" ? "success" : "warning"}>{badge.label}</Badge>
            </Tip>
          )
        )}
      </span>
      <Badge variant={statusVariant(pack.status)} className="w-14 justify-center text-center">{statusLabel(pack.status)}</Badge>
      <Tip text={folderLabel}>
        <Button
          variant="outline"
          type="button"
          aria-label={folderLabel}
          onClick={() => {
            store.clearMessage();
            revealPack(pack.id).catch((err) => store.showError(errorMessage(err)));
          }}
        >
          {files.button}
          <Icon name="external" />
        </Button>
      </Tip>
      <Tip text="Delete this pack">
        <Button variant="outline" type="button" onClick={() => void store.deletePack(pack)}>
          Delete
        </Button>
      </Tip>
    </li>
  );
}
