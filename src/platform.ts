// The platform seam (SPM-78): the ONE place that decides Mac versus Windows
// for keyboard modifiers and for the words the UI uses about them and about the
// file manager. Everything else asks here, so a platform rule never turns into
// scattered isMac checks. Every function takes the platform as an explicit last
// argument (defaulting to the running webview) so the rules unit-test without a DOM.
//
// Owner decision 2026-12-11: on macOS only Cmd is the shortcut modifier and the
// multi-select click modifier (Ctrl+click is the Mac's right-click); Windows keeps
// accepting Ctrl (and Cmd, as before). The one exception stays outside this seam:
// wheel events with ctrlKey are how WebKit reports a trackpad pinch, so
// src/editor/view/scroll.ts keeps accepting Ctrl+scroll everywhere.

/**
 * Whether the webview runs on macOS (SPM-79). WKWebView's user agent always
 * says "Macintosh" (even on Apple Silicon); WebView2 on Windows never does.
 * `navigator.platform` is deprecated, so the user agent is the signal.
 */
export function isMacPlatform(): boolean {
  return typeof navigator !== "undefined" && /Macintosh|Mac OS X/.test(navigator.userAgent);
}

/**
 * Whether a key or click event carries the platform's primary modifier: Cmd on
 * a Mac (Ctrl is not accepted there), Ctrl or Cmd elsewhere (what Windows has
 * always accepted).
 */
export function isPrimaryModifier(e: { ctrlKey: boolean; metaKey: boolean }, mac: boolean = isMacPlatform()): boolean {
  return mac ? e.metaKey : e.ctrlKey || e.metaKey;
}

/** The shortcuts whose text the UI shows. */
export type ShortcutName = "save" | "undo" | "redo" | "cut" | "paste";

/** A shortcut as shown in tooltips and messages: "Ctrl+S" on Windows, "⌘S" on a Mac (redo "Ctrl+Y" / "⇧⌘Z"). */
export function primaryShortcutLabel(name: ShortcutName, mac: boolean = isMacPlatform()): string {
  if (!mac) return { save: "Ctrl+S", undo: "Ctrl+Z", redo: "Ctrl+Y", cut: "Ctrl+X", paste: "Ctrl+V" }[name];
  return { save: "⌘S", undo: "⌘Z", redo: "⇧⌘Z", cut: "⌘X", paste: "⌘V" }[name];
}

/** The primary modifier plus a click, as prose: "Ctrl+click" / "Ctrl-click" on Windows (`join`), "⌘-click" on a Mac. */
export function modifierClickLabel(join: "+" | "-", mac: boolean = isMacPlatform()): string {
  return mac ? "⌘-click" : `Ctrl${join}click`;
}

/** The words the UI uses about the OS file manager, and what its buttons reveal. */
export interface FileManagerText {
  /** The button text (an icon follows it). */
  button: string;
  /** The tooltip of a sticker's or the thumbnail's button in the Upload list (the §2 "Name — Description" form). */
  fileTitle: string;
  /** The tooltip of the pack view's folder button. */
  packFolderTip: string;
  /** The tooltip of the detail panel's button for a sticker / the thumbnail. */
  panelFileTitle: string;
  panelThumbnailTitle: string;
  /** The detail panel's hint naming the button among the one-sticker actions. */
  oneStickerHint: string;
  /** The Upload list button's accessible name for sticker #position / the thumbnail. */
  stickerLabel: (position: number) => string;
  thumbnailLabel: string;
  /** The accessible name of a pack's folder button in the pack list. */
  packFolderLabel: (title: string) => string;
  /** The notice when a Short Name change could not rename the folder yet. */
  folderRenameNotice: string;
}

/** Windows wording (Explorer) or Mac wording (Finder) for everything that reveals a file in the file manager. */
export function fileManagerText(mac: boolean = isMacPlatform()): FileManagerText {
  if (!mac) {
    return {
      button: "Open in explorer",
      fileTitle: "Open in explorer — Show this file in File Explorer, selected",
      packFolderTip: "Open this pack's folder in Explorer",
      panelFileTitle: "Open the pack folder in Explorer with this file selected",
      panelThumbnailTitle: "Open the pack folder in Explorer with the thumbnail selected",
      oneStickerHint: "Edit, Replace and Open in explorer work on one sticker: click a single sticker.",
      stickerLabel: (position) => `Open #${position} in explorer`,
      thumbnailLabel: "Open thumbnail in explorer",
      packFolderLabel: (title) => `Open the folder of “${title}” in Explorer`,
      folderRenameNotice: "The Short Name changed, but the folder could not be renamed yet (it may be open in Explorer). Close it and press Refresh.",
    };
  }
  return {
    button: "Show in Finder",
    fileTitle: "Show in Finder — Show this file in Finder, selected",
    packFolderTip: "Show this pack's folder in Finder",
    panelFileTitle: "Show the pack folder in Finder with this file selected",
    panelThumbnailTitle: "Show the pack folder in Finder with the thumbnail selected",
    oneStickerHint: "Edit, Replace and Show in Finder work on one sticker: click a single sticker.",
    stickerLabel: (position) => `Show #${position} in Finder`,
    thumbnailLabel: "Show thumbnail in Finder",
    packFolderLabel: (title) => `Show the folder of “${title}” in Finder`,
    folderRenameNotice: "The Short Name changed, but the folder could not be renamed yet (it may be open in Finder). Close it and press Refresh.",
  };
}
