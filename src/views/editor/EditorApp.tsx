// The Editor as a React root (S08, SPM-48): the view the mount registry mounts
// for the Editor tab. It renders, in today's DOM order, the toolbar, the
// message row, the empty state, the workspace (tools panel, canvas, right
// panel) and the status strip. The canvas half is React's (CanvasPanel), and
// since S09 and S10 so are the toolbar, the tools panel, the right panel and
// the status strip; S11 ported the Text section (TextControls inside ToolsPanel)
// and the saved-note links, and SPM-56 the effect settings, so no interim
// driver and no message-row embed is left. The only islands still embedded are
// the ones SPEC §2 names: the font picker and the eyedroppers (TextControls and
// the effect panel each mount theirs), plus the imperative dialog bodies.
//
// The document-level keyboard ladder and the drag-drop registration live here
// as mount effects: they exist exactly while the Editor is mounted, so the old
// `view.isConnected` checks are gone and nothing else about the ladder changed.
import { useLayoutEffect, useEffect, useState } from "react";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { dialogOpen } from "../../react/app-dialog";
import { Tip } from "../../components/Tip";
import { Button } from "../../components/ui/button";
import { IMPORT_MAX_SIDE } from "../../editor/api";
import { editorController as controller, type SavedLink } from "../../editor/app/editor-controller";
import { dropPlan } from "../../editor/model/drop";
import { escDiscardsEffect } from "../../editor/model/effects";
import { shortcutOf } from "../../editor/model/shortcuts";
import { saveRefusal, showStickerLink, showThumbnailLink } from "../../editor/save";
import { cutBlocker, escapeTarget, isCutShortcut } from "../../editor/view/geometry";
import { isSaveShortcut, renderEditor } from "../editor";
import { CanvasPanel } from "./CanvasPanel";
import { RightPanel } from "./RightPanel";
import { useControllerVersion } from "./store";
import { StatusStrip } from "./StatusStrip";
import { Toolbar } from "./Toolbar";
import { ToolsPanel } from "./ToolsPanel";

/** Where a file dragged over the window would land: the empty state, or the canvas of the open session. */
type DropTarget = "empty" | "canvas" | null;

/**
 * True when keys and paste belong to a form control or the text overlay,
 * never to the layers: text fields, the font picker's field, editable content.
 */
function isTextTarget(target: EventTarget | null): boolean {
  const t = target as HTMLElement | null;
  return !!t && (["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName) || t.isContentEditable);
}

/**
 * A saved note's link (SPM-10, SPM-12): the same `button.editor-link` the
 * controller used to build. Its Library generation travelled with it from the
 * save, so the click never re-reads it at render.
 */
function SavedNoteLink({ link }: { link: SavedLink }) {
  const { text, label } = link.kind === "sticker" ? showStickerLink(link.sticker, link.packTitle) : showThumbnailLink(link.packTitle);
  return (
    <Tip text={label}>
      <Button
        type="button"
        variant="link"
        // A link inside running text: it takes the note's size and sits inline
        // (`editor-link` stays as the hook the tests find it by). `size="inline"`
        // is the Button's inline-link size; the `inline` class is `display: inline`.
        size="inline"
        className="editor-link inline whitespace-normal"
        aria-label={label}
        onClick={() => void controller.followSavedLink(link)}
      >
        {text}
      </Button>
    </Tip>
  );
}

export function EditorApp() {
  // The lazy build of the Editor-level island: the effect settings store, built
  // once and cached for the page's life (it also registers the effects port and
  // loads the fonts). Pure of mounting, so rendering it here is stable.
  const parts = renderEditor();
  // Mutable-snapshot pattern (contract #4): the version is the snapshot, the
  // controller's fields are read below when this renders.
  const version = useControllerVersion();
  const [dropTarget, setDropTarget] = useState<DropTarget>(null);

  const session = controller.session;
  const said = controller.message;

  // The keyboard ladder (SPEC §6 shortcuts), registered on mount and removed
  // in the cleanup of the commit that unmounts the Editor, so a listener
  // exists exactly while it is on screen. The order of every guard below is
  // the order of today's keydown: do not "improve" it, the Windows Alt rulings
  // and the shortcut contracts rest on it.
  useLayoutEffect(() => {
    const keydown = (e: KeyboardEvent): void => {
      // An Esc another handler has already consumed is not this ladder's
      // (SPM-115 review r8): a dialog dismisses itself with the Esc it takes,
      // and that Esc must not also clear the selection, a cut region or an
      // effect tool behind the question. Esc only — a blanket check is not
      // safe: Base UI prevents every key it keeps inert on a disabled but
      // focusable button (a Redo that just became disabled still holds focus),
      // and Ctrl+S must keep saving under a question (owner 2026-12-09).
      // This is a floor, not the mechanism: a Base UI dialog stops its own Esc
      // below `document`, and with focus outside the popup the dialog gate
      // below returns first. It holds for a handler that consumes an Esc and
      // lets it bubble.
      if (e.defaultPrevented && e.key === "Escape") return;
      const current = controller.session;
      // Ctrl+S never reaches the webview's own "save page", even while busy.
      if (isSaveShortcut(e)) e.preventDefault();
      if (!current) return;
      // A bare Alt is marked handled while a session is open (owner re-test
      // ruling 2026-11-24, SPM-23): on Windows it is the system menu's toggle,
      // and while the menu holds the input the wheel never reaches the canvas,
      // so each Alt press flipped zoom on and off. Only the default is
      // suppressed; no behaviour is attached. AltGr is safe: its events carry
      // the character as their key, not "Alt", and a text field keeps the
      // default (AltGr types there).
      if (e.key === "Alt" && !isTextTarget(e.target)) e.preventDefault();
      // While any app dialog is open nothing below runs (owner 2026-12-09): the
      // question on screen — the Editor's own Unsaved changes or "Sticker no
      // longer exists", a save, Settings — must never be answered about a
      // session that changed under it, so undo, redo, the tool keys, Cut,
      // Delete and Esc all do nothing here. Ctrl+S is the one exception (a save
      // under the question is allowed, SPEC §6), and a key typed into a field
      // inside the dialog is left alone: nothing is suppressed for it.
      if (dialogOpen() && !isSaveShortcut(e)) return;
      // While the typing overlay is open its own keydown handler owns the
      // keyboard, with two exceptions (SPM-87): a canvas colour pick begun from
      // the text eyedroppers takes Esc, as it does with the overlay closed (the
      // pick would otherwise trap the crosshair), and a PARKED edit — the
      // overlay open but unfocused after a style control — takes Esc, which
      // cancels it exactly as it does while typing.
      const overlay = controller.textOverlay;
      if (overlay?.isOpen) {
        if (controller.stage?.handlePickKey(e.key)) e.preventDefault();
        else if (e.key === "Escape" && overlay.isParked) {
          e.preventDefault();
          overlay.cancelOpen(); // the overlay's own cancel, so the box goes too
        }
        return;
      }
      // While the toolbar is busy, the keys wait — Ctrl+S excepted under a
      // question (SPEC §6): the Editor's own Close (and the Open and Pack
      // Manager paths) run as busy commands that are waiting on that very
      // question, so gating the save on `busy` made Cmd+S dead under a Close's
      // question while it worked under a quit's, which holds no busy (owner
      // 2026-12-09, SPM-115 Mac check row 10). The save runs through its own
      // one-at-a-time command instead; every other key stays blocked, and a
      // save typed into a field inside the dialog is left alone.
      if (controller.busy) {
        if (!isSaveShortcut(e)) return;
        // The model download is the one wait long enough to say why (SPEC §6).
        if (controller.downloadNote) {
          controller.say(controller.downloadNote, "note");
          return;
        }
        if (!dialogOpen() || isTextTarget(e.target)) return;
        void controller.saveUnderDialog();
        return;
      }
      if (isTextTarget(e.target)) return;
      // A colour pick in progress takes Esc first (SPM-8, CMT-296), then a
      // lasso in progress takes Enter, Esc and Backspace (SPM-9) - the most
      // recent mode cancels first - and only then the Editor's own Esc runs.
      if (controller.stage?.handlePickKey(e.key) || controller.stage?.handleLassoKey(e.key, { shift: e.shiftKey, alt: e.altKey })) {
        e.preventDefault();
        return;
      }
      // The single-key tool shortcuts (SPEC §6 Layout): the table and matcher
      // are src/editor/model/shortcuts.ts; this caller owns the guards above
      // (no session, overlay open, busy, a text field has focus). Every tool
      // shortcut surfaces its category, and the hotkey is the ONE Move path that
      // surfaces Select (owner decision 2026-11-30, SPM-88); T is the Text
      // category's switch, not a tool.
      const shortcut = shortcutOf(e);
      if (shortcut) {
        if (shortcut === "text-tab") controller.surfaceLeftTab("text");
        else controller.setToolByShortcut(shortcut);
        e.preventDefault();
        return;
      }
      const key = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && key === "z" && !e.shiftKey) {
        controller.clearNote();
        current.undoSelectionFirst();
      }
      else if ((e.ctrlKey || e.metaKey) && (key === "y" || (key === "z" && e.shiftKey))) {
        controller.clearNote();
        current.redoSelectionFirst();
      }
      // Ctrl+S saves; a blocked save says why (SPEC §6: hard-blocked), and a
      // mid-press brush stroke is refused before the dialog can open.
      else if (isSaveShortcut(e)) {
        const reason = saveRefusal(controller.stage?.strokeInProgress() ?? false, current.doc, controller.constraints);
        if (reason) controller.say(reason);
        else void controller.run(() => controller.saveSession());
      }
      // Ctrl+X is the Cut tool, not the clipboard; a blocked cut says why.
      else if (isCutShortcut(e)) {
        const reason = cutBlocker(current.doc, current.selection, current.region);
        if (reason) controller.say(reason);
        else void controller.run(() => controller.cutSelection());
      }
      // Esc drops the cut selection first, then an effect preview, then the
      // layer selection. In Outline and Glow the Esc is a discard only (SPM-92,
      // owner 2026-12-02): back to Move, the layer selection stays, and the
      // next Esc deselects. Warp/Erase/Restore keep today's Esc.
      else if (e.key === "Escape") {
        if (escapeTarget(current.region) === "region") current.clearRegion();
        else if (escDiscardsEffect(controller.tool)) controller.setTool("move");
        else current.clearSelection();
      }
      else if (e.key === "Delete") controller.deletePressed();
      else return;
      e.preventDefault();
    };

    // The Windows system menu triggers on Alt's RELEASE, so the keyup is
    // marked handled too (owner re-test ruling 2026-11-24, SPM-23). With no
    // session open the Editor leaves Alt alone, as it leaves every shortcut.
    const keyup = (e: KeyboardEvent): void => {
      if (!controller.session) return;
      if (e.key === "Alt" && !isTextTarget(e.target)) e.preventDefault();
    };

    // Ctrl+V with an image on the clipboard adds it as a layer (SPM-9).
    const paste = (e: ClipboardEvent): void => {
      // A dialog blocks the paste too (SPM-115 review r8): the same rule as
      // the ladder's gate above — the session must not change under a question
      // being answered about it, and a pasted layer under the question is one.
      // A paste into a field inside the dialog still returns here without
      // `preventDefault`, so it types as it always did.
      if (!controller.session || controller.busy || controller.textOverlay?.isOpen || isTextTarget(e.target) || dialogOpen()) return;
      const item = [...(e.clipboardData?.items ?? [])].find((i) => i.kind === "file" && i.type.startsWith("image/"));
      const file = item?.getAsFile();
      e.preventDefault();
      if (!file) {
        controller.say("The clipboard holds no image to paste.");
        return;
      }
      void controller.run(async () => controller.pasteImage(new Uint8Array(await file.arrayBuffer())));
    };

    document.addEventListener("keydown", keydown);
    document.addEventListener("keyup", keyup);
    document.addEventListener("paste", paste);
    return () => {
      document.removeEventListener("keydown", keydown);
      document.removeEventListener("keyup", keyup);
      document.removeEventListener("paste", paste);
    };
  }, []);

  // Dropping an image file on the Editor (SPM-27). The registration lives
  // exactly as long as the Editor is mounted, so the Pack view's bulk import
  // (its own listener, the mirror check) never sees an Editor drop. The drop
  // outline is state here; the plan's handling is the controller's.
  useEffect(() => {
    let active = true;
    const unlisten = getCurrentWebview().onDragDropEvent((event) => {
      if (!active) return; // unmounted, or an event before the registration resolved
      const payload = event.payload;
      // The outline goes on whichever part of the work area is showing.
      const target = (on: boolean): DropTarget => (on ? (controller.session ? "canvas" : "empty") : null);
      if (payload.type === "over" || payload.type === "enter") setDropTarget(target(!dialogOpen()));
      else if (payload.type === "leave") setDropTarget(null);
      else if (payload.type === "drop") {
        setDropTarget(null);
        const kind = !controller.session ? "none" : controller.thumbnailOrigin ? "thumbnail" : "sticker";
        const plan = dropPlan(payload.paths, kind, controller.busy, dialogOpen());
        void controller.handleDrop(plan);
      }
    });
    unlisten.catch(() => {});
    return () => {
      active = false;
      void unlisten.then((f) => f()).catch(() => {});
    };
  }, []);

  return (
    <section className="view editor">
      <Toolbar />
      {/* The reserved message row sits directly under the top row (SPEC §6). Its
          red is the shared danger tone (SPEC §2), a neutral note takes the text
          colour instead. */}
      <p className={said.tone === "note" ? "editor-message is-note" : "editor-message tone-danger tone-text"} role="alert">
        {said.text}
        {said.links.map((link, i) => (typeof link === "string" ? link : <SavedNoteLink key={i} link={link} />))}
      </p>
      <div className={dropTarget === "empty" ? "editor-empty drop-target" : "editor-empty"} hidden={session !== null}>
        <p>Open an image to start editing.</p>
        <p className="muted">
          {`JPG, JPEG, JFIF, PNG or WEBP. Images larger than ${IMPORT_MAX_SIDE}×${IMPORT_MAX_SIDE} can be scaled to fit.`}
        </p>
        <Button
          disabled={controller.busy}
          onClick={() => void controller.run(async () => { await controller.openImage(); })}
        >
          Open image
        </Button>
      </div>
      <div className="editor-workspace" hidden={session === null}>
        <ToolsPanel effectControls={parts.effectControls} />
        <CanvasPanel session={session} version={version} dropTarget={dropTarget === "canvas"} />
        <RightPanel />
      </div>
      <StatusStrip />
    </section>
  );
}
