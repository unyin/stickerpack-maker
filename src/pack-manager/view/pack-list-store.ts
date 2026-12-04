// The Pack list's state and commands (SPEC §5), owned by the controller in
// views/pack-manager.tsx and rendered by pack-list.tsx through
// useSyncExternalStore. Nothing the owner sees lives in a component, so the
// list keeps its state while its host section is moved out of `.pm` and back,
// and a later session lifts nothing when the list's root goes.
import { createElement, Fragment } from "react";
import { confirmChoice } from "../../react/app-dialog";
import { errorMessage } from "../../ui";
import { deletePack, listPackFacts, reorderPack, type PackListEntry } from "../api";
import { packDeleteMessage } from "../model/messages";
import { searchView } from "../model/pack-search";
import { cancelRowDrag } from "./pack-list-drag";
import { Previews } from "./previews";

export class PackListStore {
  /** The Library's packs as last loaded, in stored order; null until a load paints. */
  packs: PackListEntry[] | null = null;
  /** The search box's text: it decides the filter the list renders, and `reorderAllowed`. */
  search = "";
  /** The message line: its text, and whether a failed LOAD wrote it (`say`'s rule). */
  message = { text: "", loadFailed: false };
  /** The notice under the message line (`Deleted “…”`, a folder that could not be removed). */
  notice = "";
  /** Loads that painted, so far: the rows key on it, so a reload mounts fresh rows. */
  paints = 0;
  /** One preview cache per row, keyed by pack id: each pack has its own thumbnail and first sticker. */
  previews = new Map<number, Previews>();

  /** The snapshot `useSyncExternalStore` compares. The fields above are read off this object. */
  private version = 0;
  private listeners = new Set<() => void>();
  // Reloads can overlap (a drop right after the list was shown): only the latest one paints, failures included.
  private loads = 0;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  readonly getSnapshot = (): number => this.version;

  /**
   * Publish this command's changes: bump the version, then notify once, at the
   * end of the synchronous run (plan.md binding contract #4). Nothing is
   * batched across an `await` — every continuation is its own command and
   * calls this again, so a command's message clear or notice lands when today's
   * DOM write did. The snapshot is the counter, never this object: returning
   * the same mutated object would make `useSyncExternalStore` bail out of
   * every re-render.
   */
  private commit(): void {
    this.version++;
    for (const listener of this.listeners) listener();
  }

  // The ONE writer of the message line. Rule: a successful reload clears the
  // line only when a failed LOAD wrote it, so a delete/reorder/reveal error
  // or a showError message survives the reload that follows; each show of the
  // list starts clear (clearMessage, before reload).
  private say(text: string, fromLoad = false): void {
    this.message = { text, loadFailed: fromLoad && text !== "" };
  }

  /** Show an error in the list's message line. */
  showError(text: string): void {
    this.say(text);
    this.commit();
  }

  /** Empty the message line; the show path calls it before reload(). */
  clearMessage(): void {
    this.say("");
    this.commit();
  }

  /** Filter the list as you type (SPEC §5): the rows are already drawn, so typing hides some, never rebuilds them. */
  setSearch(text: string): void {
    this.search = text;
    if (searchView(this.packs ?? [], text).filtering) cancelRowDrag();
    this.commit();
  }

  /** Delete a pack after its confirmation: its folder and its files go, the list then reloads. */
  async deletePack(pack: PackListEntry): Promise<void> {
    const live = pack.status === "live";
    // The body is two paragraphs (a fragment, so the dialog body has no wrapper):
    // what goes, and — for a Live pack — that Telegram keeps its copy.
    const ok = await confirmChoice(
      live ? "Delete this Live pack locally?" : "Delete this pack?",
      createElement(
        Fragment,
        null,
        createElement("p", null, packDeleteMessage(pack.title, pack.status, pack.stickerCount)),
        ...(live ? [createElement("p", { className: "pm-warning-text tone-warning tone-text" }, "This does not delete the pack on Telegram.")] : []),
      ),
      { actionLabel: live ? "Delete locally" : "Delete pack", keepLabel: "Cancel", danger: true },
    );
    if (!ok) return;
    this.say("");
    this.commit();
    try {
      // The api call: this command's own name is not a binding here.
      const leftover = await deletePack(pack.id);
      this.notice = leftover
        ? `“${pack.title}” is gone from the Library, but its folder could not be removed (${leftover.reason}). Delete ${leftover.path} yourself.`
        : `Deleted “${pack.title}”.`;
    } catch (err) {
      this.say(errorMessage(err));
    }
    this.commit();
    await this.reload();
  }

  /** A row was dropped on a new place: store the order, then show the list again. */
  async reorder(packId: number, position: number): Promise<void> {
    this.say("");
    this.commit();
    try {
      await reorderPack(packId, position);
    } catch (err) {
      this.say(errorMessage(err));
      this.commit();
    }
    await this.reload();
  }

  /** Read the Library and draw it. A failed load leaves the packs as they were (null on a first load). */
  async reload(): Promise<void> {
    const load = ++this.loads;
    try {
      const loaded = await listPackFacts();
      if (load !== this.loads) return;
      if (this.message.loadFailed) this.say(""); // a successful load clears an earlier load failure only
      this.paint(loaded);
      this.commit();
    } catch (err) {
      if (load !== this.loads) return;
      this.say(errorMessage(err), true);
      this.commit();
    }
  }

  /**
   * Draw the loaded packs from scratch (their data changed): abandon a drag in
   * progress, drop the old caches, and count the paint so every row — and the
   * PreviewImage over its fresh cache's promise — mounts anew, as `paint()`'s
   * `replaceChildren` rebuild did.
   */
  private paint(packs: PackListEntry[]): void {
    cancelRowDrag();
    for (const cache of this.previews.values()) cache.clear();
    this.previews = new Map<number, Previews>(packs.map((pack) => [pack.id, new Previews()]));
    this.packs = packs;
    this.paints++;
  }
}
