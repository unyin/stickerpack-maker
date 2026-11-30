// Image previews for the pack view: the file bytes come from Rust (raw IPC,
// no asset protocol or file-system permission) and become blob URLs, cached
// by sticker id. A sticker keeps its bytes through reorders (its file is only
// renamed), so the cache is cleared on open/refresh and per sticker on
// Replace.
import { useEffect, useState } from "react";
import type { StickerFormat } from "../api";
import { stickerImage, thumbnailImage } from "../api";

const MIME: Record<StickerFormat, string> = { png: "image/png", webp: "image/webp" };

export class Previews {
  private stickers = new Map<number, Promise<string | null>>();
  private thumbnail: Promise<string | null> | null = null;

  /** A blob URL for the sticker's image, or null when it cannot be read. */
  sticker(id: number, format: StickerFormat): Promise<string | null> {
    let url = this.stickers.get(id);
    if (!url) {
      url = toUrl(stickerImage(id), MIME[format]);
      this.stickers.set(id, url);
    }
    return url;
  }

  thumbnailOf(packId: number, format: StickerFormat): Promise<string | null> {
    this.thumbnail ??= toUrl(thumbnailImage(packId), MIME[format]);
    return this.thumbnail;
  }

  forget(id: number): void {
    revoke(this.stickers.get(id));
    this.stickers.delete(id);
  }

  /** Forget the cached thumbnail bytes (they were replaced or deleted). */
  forgetThumbnail(): void {
    revoke(this.thumbnail);
    this.thumbnail = null;
  }

  clear(): void {
    for (const url of this.stickers.values()) revoke(url);
    this.stickers.clear();
    revoke(this.thumbnail);
    this.thumbnail = null;
  }
}

async function toUrl(bytes: Promise<ArrayBuffer>, type: string): Promise<string | null> {
  try {
    return URL.createObjectURL(new Blob([await bytes], { type }));
  } catch {
    return null;
  }
}

function revoke(url: Promise<string | null> | null | undefined): void {
  void url?.then((u) => u && URL.revokeObjectURL(u));
}

/**
 * What the preview promises settled with, by promise: a React tile reads a
 * settled URL at render instead of through an effect, so a remount over a
 * cached promise paints its image in the first frame, as today's `.then`
 * microtask does before paint. Filled as each promise settles, by whichever
 * tile watched it first — an el() tile's own `.then` (below), or
 * `PreviewImage`'s effect. The `Previews` caches themselves stay as they were.
 */
const settled = new WeakMap<Promise<string | null>, string | null>();

/** The URL a preview promise settled with, or `undefined` while it is still pending. */
export function settledPreview(url: Promise<string | null>): string | null | undefined {
  return settled.get(url);
}

/** An <img> that fills in once its preview resolves (empty when unreadable). */
export function previewImage(url: Promise<string | null>, alt: string, className: string): HTMLImageElement {
  const img = document.createElement("img");
  img.className = className;
  img.alt = alt;
  img.draggable = false;
  void url.then((u) => {
    settled.set(url, u);
    if (u) img.src = u;
    else img.classList.add("unreadable");
  });
  return img;
}

/**
 * React twin of `previewImage`: the same <img>, `unreadable` on null. A promise
 * that has already settled is read synchronously at render, so a remount never
 * paints a blank tile; only a pending one goes through the effect + setState.
 * A changed `promise` on the same node is derived state, reset during render —
 * the settled URL if the map has it, else today's placeholder (no src, no
 * `unreadable`) while the new one settles, and a superseded promise's late
 * resolution is ignored. So no consumer needs to re-key a tile: a cache drop
 * that hands it a new promise shows the new image, never the old revoked one.
 */
export function PreviewImage({
  promise,
  alt,
  className,
}: {
  promise: Promise<string | null>;
  alt: string;
  className: string;
}) {
  // `url`: the settled URL, null when the file cannot be read, undefined while pending.
  const [shown, setShown] = useState<{ promise: Promise<string | null>; url: string | null | undefined }>(() => ({
    promise,
    url: settledPreview(promise),
  }));
  let url = shown.url;
  if (shown.promise !== promise) {
    url = settledPreview(promise);
    setShown({ promise, url });
  }
  useEffect(() => {
    if (url !== undefined) return; // settled already: the render above shows it
    let live = true;
    void promise.then((u) => {
      settled.set(promise, u);
      if (live) setShown({ promise, url: u });
    });
    return () => {
      live = false;
    };
  }, [promise, url]);
  return <img className={url === null ? `${className} unreadable` : className} alt={alt} draggable={false} src={url ?? undefined} />;
}
