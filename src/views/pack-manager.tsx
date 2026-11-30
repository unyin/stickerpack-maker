// The Pack Manager (SPEC §5): the pack list, or one open pack. Built once
// per Library and reused, so an open pack survives switching tabs; showing
// the tab again re-reads the pack list, or the open pack (the Editor may have
// saved into it), but never re-scans an open pack for Missing files (desync
// checks run on pack open, Refresh and each show of the Pack list, SPEC §4).
//
// The controller below is headless — the list's store, the open pack's store
// and the shell-facing reports, all holding state no component owns. The one
// React view mounts from the shell's `mountScreen`, through the phase-2 mount
// registry, so which of list / open pack shows is controller state here, never
// a mount. Its commands run from event handlers and `await` continuations —
// `packManagerShown()` from the navigation handler, after the mount — never
// from an effect.
import "../pack-manager/pack-manager.css";
import { useSyncExternalStore, type ReactElement } from "react";
import { errorMessage } from "../ui";
import { packMemory } from "../pack-manager/model/pack-memory";
import type { StickerOrigin } from "../shared/sticker-origin";
import type { ThumbnailOrigin } from "../shared/thumbnail-origin";
import { buildPackView, PackViewScreen, type PackViewStore } from "../pack-manager/view/pack-view";
import { PackList } from "../pack-manager/view/pack-list";
import { PackListStore } from "../pack-manager/view/pack-list-store";
import { changed, NO_PACK_MANAGER, type PackManagerState } from "../pack-manager/model/shell-state";

export interface PackManagerNav {
  /** Show the Editor with this image open; `origin` when it is a pack's sticker (Edit). */
  openInEditor(path: string, origin?: StickerOrigin): void;
  /** Show the Editor's Thumbnail mode with this image open; the pack's thumbnail session. */
  openThumbnailInEditor(path: string, origin: ThumbnailOrigin): void;
}

let cached: PackManagerController | null = null;

/**
 * Which pack is open and whether it is busy, for the top bar (SPM-26): the
 * Pack Manager reports every change here and the shell listens, so the shell
 * never reaches into the Pack Manager's internals. `forgetPackManager` reports
 * "no pack" like closing the pack does.
 */
let state: PackManagerState = NO_PACK_MANAGER;
let listener: ((state: PackManagerState) => void) | null = null;

/** Publish on change only: a report that repeats the state is dropped. */
function publish(next: PackManagerState): void {
  if (!changed(state, next)) return;
  state = next;
  listener?.(state);
}

/** Sets the one listener; a new one replaces the previous (the shell sets it on each render, so a rebuilt shell never leaves a stale one). */
export function setPackManagerListener(next: (state: PackManagerState) => void): void {
  listener = next;
}

/** The current state, for a subscriber that starts after the Pack Manager did. */
export function packManagerState(): PackManagerState {
  return state;
}

/** The top bar's back button and the Pack Manager tab: show the Pack list. */
export function showPackList(): void {
  cached?.showList();
}

/**
 * What the Pack Manager shows the next time it is shown (the Editor's
 * saved-note links): a sticker, or `stickerId` null for the thumbnail slot.
 */
let pendingReveal: { packId: number; stickerId: number | null } | null = null;

/**
 * Show sticker `stickerId` of pack `packId` when the Pack Manager is next
 * shown (SPM-10): the shell sets this, then shows the Pack Manager, which
 * opens the pack (unless open) and selects the sticker instead of only
 * re-reading what is open.
 */
export function revealStickerOnShow(packId: number, stickerId: number): void {
  pendingReveal = { packId, stickerId };
}

/** Show the pack's thumbnail slot when the Pack Manager is next shown (SPM-12). */
export function revealThumbnailOnShow(packId: number): void {
  pendingReveal = { packId, stickerId: null };
}

/** The Pack Manager's one view, for `mountScreen` to mount into the content leaf. */
export function renderPackManager(library: string | null, nav: PackManagerNav): ReactElement {
  if (cached?.library !== library) forgetPackManager();
  cached ??= new PackManagerController(library, nav);
  return <PackManager controller={cached} />;
}

/**
 * Run the controller's one show step. The navigation handler calls this after
 * the mount's render flushed, outside React: from a mount effect it would be a
 * command driven by an effect, inside a commit (plan.md contracts #1, #4).
 */
export function packManagerShown(): void {
  cached?.shown();
}

/**
 * Drop the cached Pack Manager. Settings calls this whenever it creates or
 * re-points a Library: a new Library in the SAME folder keeps the path, so
 * the path alone cannot tell the cache it is stale (an open pack or an error
 * from the old Library would otherwise stay on screen).
 */
export function forgetPackManager(): void {
  cached?.dispose();
  cached = null;
}

/**
 * The Pack Manager's headless controller: the list's store, the open pack's
 * store, and the reports the shell listens to. The one React view subscribes
 * here, so a list <-> pack switch is a render, not a root swap.
 */
class PackManagerController {
  /** The list's state and commands, owned here (S04), so they work whether or not a component is subscribed. */
  readonly list = new PackListStore();
  /** The open pack's state and commands, or null while the list shows. */
  pack: PackViewStore | null = null;
  private packId: number | null = null;
  private disposed = false;
  // Whatever the user asked for last (another pack, the list, a reveal in the open pack) supersedes an open still loading.
  private opening = 0;
  private version = 0;
  private readonly listeners = new Set<() => void>();

  constructor(
    readonly library: string | null,
    private readonly nav: PackManagerNav,
  ) {}

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  readonly getSnapshot = (): number => this.version;

  /** Publish the switch between the list and an open pack; each pack's own changes publish through its store. */
  private commit(): void {
    this.version++;
    for (const listener of this.listeners) listener();
  }

  showList(): void {
    this.opening++;
    this.pack?.destroy();
    this.pack = null;
    this.packId = null;
    packMemory.openPackId = null;
    publish(NO_PACK_MANAGER);
    this.commit();
    this.list.clearMessage(); // each show starts clear; openPack's showError comes after
    void this.list.reload();
  }

  async openPack(packId: number): Promise<boolean> {
    const mine = ++this.opening;
    try {
      let handleRef: PackViewStore | null = null;
      let latest = { title: "", busy: false }; // the view's reports, including its first, made before it has a handle
      const store = await buildPackView(packId, {
        report: (title, busy) => {
          latest = { title, busy };
          // A report counts only from the store that is the open pack: never one still opening, a destroyed one, or none open.
          if (handleRef !== null && handleRef === this.pack) publish({ open: { id: packId, title }, busy });
        },
        openInEditor: this.nav.openInEditor,
        openThumbnailInEditor: this.nav.openThumbnailInEditor,
      });
      if (this.disposed || mine !== this.opening) {
        // This open no longer counts: the Library changed (publishing would put the old Library's pack on the rebuilt shell),
        // or a later click superseded it (the last pack asked for wins).
        store.destroy();
        return false;
      }
      this.pack?.destroy();
      this.pack = store;
      handleRef = store;
      this.packId = packId;
      packMemory.openPackId = packId; // pack pickers start on it
      publish({ open: { id: packId, title: latest.title }, busy: latest.busy });
      this.commit();
      return true;
    } catch (err) {
      if (this.disposed || mine !== this.opening) return false; // same reason: a failure nobody waits for stays silent
      this.showList();
      this.list.showError(`Cannot open the pack: ${errorMessage(err)}`);
      return false;
    }
  }

  /** Open pack `packId` unless it is open, then select sticker `stickerId` there (null: the thumbnail slot). */
  private async showSticker(packId: number, stickerId: number | null): Promise<void> {
    if (this.packId === packId && this.pack) {
      this.opening++;
      this.pack.reveal(stickerId, false);
    } else if (await this.openPack(packId)) this.pack?.reveal(stickerId, true);
  }

  /** The one show step: consume the pending reveal, else re-read what shows. */
  shown(): void {
    const reveal = pendingReveal;
    pendingReveal = null;
    if (reveal) void this.showSticker(reveal.packId, reveal.stickerId);
    // The Editor may have saved into a pack meanwhile (SPM-10).
    else if (this.pack) this.pack.reload();
    else {
      this.list.clearMessage();
      void this.list.reload();
    }
  }

  dispose(): void {
    this.disposed = true;
    this.pack?.destroy();
    this.pack = null;
    this.packId = null;
    packMemory.openPackId = null;
    publish(NO_PACK_MANAGER);
  }
}

/**
 * The Pack Manager's one view: the pack list, or the open pack. Both are plain
 * JSX children now, in the same `.pm` element the el() view built; `PackList`
 * keeps its store prop and renders as before, so no list state moved.
 */
function PackManager({ controller }: { controller: PackManagerController }) {
  // Re-render on every controller change; the snapshot is only the version
  // counter, so the open pack is read from the controller itself.
  useSyncExternalStore(controller.subscribe, controller.getSnapshot);
  const pack = controller.pack;
  return (
    <div className="pm">
      {pack === null ? (
        <section className="view pm-list">
          <PackList store={controller.list} onOpen={(id) => void controller.openPack(id)} />
        </section>
      ) : (
        <PackViewScreen store={pack} />
      )}
    </div>
  );
}
