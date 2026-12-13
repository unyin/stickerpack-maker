// The platform seam (SPM-78): which modifier counts as the primary one, and the
// Mac versus Windows wording for shortcuts and the file manager. Every function
// takes the platform explicitly, so these run the same on any host.
import { historyShortcutOf } from "../src/editor/model/shortcuts";
import { isCutShortcut, selectModeFor } from "../src/editor/view/geometry";
import { modifiersOf } from "../src/pack-manager/model/selection";
import { uploadEntries } from "../src/pack-manager/model/upload-list";
import { fileManagerText, isPrimaryModifier, modifierClickLabel, primaryShortcutLabel } from "../src/platform";
import { isSaveShortcut } from "../src/views/editor";
import type { PackView } from "../src/pack-manager/api";

const CTRL = { ctrlKey: true, metaKey: false };
const CMD = { ctrlKey: false, metaKey: true };
const NONE = { ctrlKey: false, metaKey: false };

describe("isPrimaryModifier", () => {
  test("on a Mac only Cmd counts: Ctrl is the right-click, not a shortcut key", () => {
    expect(isPrimaryModifier(CMD, true)).toBe(true);
    expect(isPrimaryModifier(CTRL, true)).toBe(false);
    expect(isPrimaryModifier(NONE, true)).toBe(false);
    expect(isPrimaryModifier({ ctrlKey: true, metaKey: true }, true)).toBe(true);
  });

  test("off a Mac Ctrl and Cmd both count, as Windows always accepted", () => {
    expect(isPrimaryModifier(CTRL, false)).toBe(true);
    expect(isPrimaryModifier(CMD, false)).toBe(true);
    expect(isPrimaryModifier(NONE, false)).toBe(false);
  });
});

describe("the call sites follow the seam", () => {
  const ev = (key: string, mods: { ctrlKey: boolean; metaKey: boolean }, shift = false) =>
    ({ key, shiftKey: shift, altKey: false, ...mods }) as KeyboardEvent;

  test("Save", () => {
    expect(isSaveShortcut(ev("s", CMD), true)).toBe(true);
    expect(isSaveShortcut(ev("s", CTRL), true)).toBe(false);
    expect(isSaveShortcut(ev("s", CTRL), false)).toBe(true);
  });

  test("Cut", () => {
    expect(isCutShortcut(ev("x", CMD), true)).toBe(true);
    expect(isCutShortcut(ev("x", CTRL), true)).toBe(false);
    expect(isCutShortcut(ev("x", CTRL), false)).toBe(true);
  });

  test("Undo and Redo: Shift+Cmd+Z and Cmd+Y redo on a Mac, Ctrl+Z, Ctrl+Y and Ctrl+Shift+Z elsewhere", () => {
    expect(historyShortcutOf(ev("z", CMD), true)).toBe("undo");
    expect(historyShortcutOf(ev("Z", CMD, true), true)).toBe("redo");
    expect(historyShortcutOf(ev("y", CMD), true)).toBe("redo");
    expect(historyShortcutOf(ev("z", CTRL), true)).toBeNull();
    expect(historyShortcutOf(ev("y", CTRL), true)).toBeNull();
    expect(historyShortcutOf(ev("z", CTRL), false)).toBe("undo");
    expect(historyShortcutOf(ev("z", CTRL, true), false)).toBe("redo");
    expect(historyShortcutOf(ev("y", CTRL), false)).toBe("redo");
    expect(historyShortcutOf(ev("y", CMD), false)).toBe("redo");
    expect(historyShortcutOf(ev("a", CMD), true)).toBeNull();
    expect(historyShortcutOf(ev("z", NONE), false)).toBeNull();
  });

  test("a layer click toggles on Cmd or Shift on a Mac, Ctrl too elsewhere", () => {
    expect(selectModeFor({ ...CMD, shiftKey: false }, true)).toBe("toggle");
    expect(selectModeFor({ ...CTRL, shiftKey: false }, true)).toBe("replace");
    expect(selectModeFor({ ...NONE, shiftKey: true }, true)).toBe("toggle");
    expect(selectModeFor({ ...CTRL, shiftKey: false }, false)).toBe("toggle");
  });

  test("a Pack Manager click's toggle modifier is the primary one", () => {
    expect(modifiersOf({ ...CMD, shiftKey: false }, true)).toEqual({ toggle: true, shift: false });
    expect(modifiersOf({ ...CTRL, shiftKey: true }, true)).toEqual({ toggle: false, shift: true });
    expect(modifiersOf({ ...CTRL, shiftKey: false }, false)).toEqual({ toggle: true, shift: false });
  });
});

describe("shortcut wording", () => {
  test("Windows keeps the Ctrl text", () => {
    expect((["save", "undo", "redo", "cut", "paste"] as const).map((n) => primaryShortcutLabel(n, false))).toEqual([
      "Ctrl+S",
      "Ctrl+Z",
      "Ctrl+Y",
      "Ctrl+X",
      "Ctrl+V",
    ]);
    expect(modifierClickLabel("+", false)).toBe("Ctrl+click");
    expect(modifierClickLabel("-", false)).toBe("Ctrl-click");
  });

  test("a Mac gets glyphs, and Shift+Cmd+Z for redo", () => {
    expect((["save", "undo", "redo", "cut", "paste"] as const).map((n) => primaryShortcutLabel(n, true))).toEqual([
      "⌘S",
      "⌘Z",
      "⇧⌘Z",
      "⌘X",
      "⌘V",
    ]);
    expect(modifierClickLabel("+", true)).toBe("⌘-click");
    expect(modifierClickLabel("-", true)).toBe("⌘-click");
  });
});

describe("fileManagerText", () => {
  test("Windows says Explorer, byte for byte as before", () => {
    const w = fileManagerText(false);
    expect(w.button).toBe("Open in explorer");
    expect(w.fileTitle).toBe("Open in explorer — Show this file in File Explorer, selected");
    expect(w.packFolderTip).toBe("Open this pack's folder in Explorer");
    expect(w.panelFileTitle).toBe("Open the pack folder in Explorer with this file selected");
    expect(w.panelThumbnailTitle).toBe("Open the pack folder in Explorer with the thumbnail selected");
    expect(w.oneStickerHint).toBe("Edit, Replace and Open in explorer work on one sticker: click a single sticker.");
    expect(w.stickerLabel(3)).toBe("Open #3 in explorer");
    expect(w.thumbnailLabel).toBe("Open thumbnail in explorer");
    expect(w.packFolderLabel("Cats")).toBe("Open the folder of “Cats” in Explorer");
    expect(w.folderRenameNotice).toBe(
      "The Short Name changed, but the folder could not be renamed yet (it may be open in Explorer). Close it and press Refresh.",
    );
  });

  test("a Mac says Finder everywhere", () => {
    const m = fileManagerText(true);
    expect(m.button).toBe("Show in Finder");
    expect(m.fileTitle).toBe("Show in Finder — Show this file in Finder, selected");
    expect(m.packFolderTip).toBe("Show this pack's folder in Finder");
    expect(m.panelFileTitle).toBe("Show the pack folder in Finder with this file selected");
    expect(m.panelThumbnailTitle).toBe("Show the pack folder in Finder with the thumbnail selected");
    expect(m.oneStickerHint).toBe("Edit, Replace and Show in Finder work on one sticker: click a single sticker.");
    expect(m.stickerLabel(3)).toBe("Show #3 in Finder");
    expect(m.thumbnailLabel).toBe("Show thumbnail in Finder");
    expect(m.packFolderLabel("Cats")).toBe("Show the folder of “Cats” in Finder");
    expect(m.folderRenameNotice).toContain("(it may be open in Finder)");
    for (const text of Object.values(m)) {
      if (typeof text === "string") expect(text).not.toMatch(/xplorer/);
    }
  });

  test("the Upload list's accessible names take the platform's wording", () => {
    const view = {
      pack: { id: 1, thumbnail: "t.webp" },
      stickers: [{ id: 7, position: 1, format: "webp", missing: false }],
      thumbnailMissing: false,
      thumbnailFile: "t.webp",
    } as unknown as PackView;
    expect(uploadEntries(view, fileManagerText(true)).map((e) => e.revealLabel)).toEqual(["Show #1 in Finder", "Show thumbnail in Finder"]);
    expect(uploadEntries(view, fileManagerText(false)).map((e) => e.revealLabel)).toEqual(["Open #1 in explorer", "Open thumbnail in explorer"]);
  });
});
