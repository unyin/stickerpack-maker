// The wording the app shows depends on the webview's platform (SPM-78,
// src/platform.ts: a user agent with "Macintosh" means Mac wording). The harness
// runs the host's own headless Chromium, so its user agent says Macintosh on a
// Mac and not elsewhere; `process.platform` is the same fact, read independently of
// the code under test. The strings below are spelled out here on purpose (not
// imported from src/): a typo in the app's text has to fail a test.
export const MAC = process.platform === "darwin";

/** The shortcut text in tooltips and messages: Ctrl+... on Windows and Linux, glyphs on a Mac (redo is Shift+Cmd+Z there). */
export const KEYS = MAC
  ? { save: "⌘S", undo: "⌘Z", redo: "⇧⌘Z", cut: "⌘X", paste: "⌘V" }
  : { save: "Ctrl+S", undo: "Ctrl+Z", redo: "Ctrl+Y", cut: "Ctrl+X", paste: "Ctrl+V" };

/** The Pack Manager's multi-select hint (the empty panel). */
export const CLICK_HINT = MAC
  ? "⌘-click adds or removes one, Shift+click selects a range, Esc clears"
  : "Ctrl+click adds or removes one, Shift+click selects a range, Esc clears";

/** What the file-manager buttons say and promise. */
export const FILES = MAC
  ? {
      button: "Show in Finder",
      fileTitle: "Show in Finder — Show this file in Finder, selected",
      oneStickerHint: "Edit, Replace and Show in Finder work on one sticker",
      sticker: (n: number) => `Show #${n} in Finder`,
      thumbnail: "Show thumbnail in Finder",
      renameNotice: "The Short Name changed, but the folder could not be renamed yet (it may be open in Finder). Close it and press Refresh.",
    }
  : {
      button: "Open in explorer",
      fileTitle: "Open in explorer — Show this file in File Explorer, selected",
      oneStickerHint: "Edit, Replace and Open in explorer work on one sticker",
      sticker: (n: number) => `Open #${n} in explorer`,
      thumbnail: "Open thumbnail in explorer",
      renameNotice: "The Short Name changed, but the folder could not be renamed yet (it may be open in Explorer). Close it and press Refresh.",
    };
