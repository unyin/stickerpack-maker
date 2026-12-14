import "./styles.css";
import "./shadcn.css";
import { createElement } from "react";
import { getAppState } from "./api";
import { applyEmojiStyle } from "./emoji-style";
import { installQuitGuard } from "./quit-guard";
import { applyScrollMode } from "./scroll-mode";
import { renderShell } from "./shell";
import type { ViewId } from "./shell-model";
import { initTheme } from "./theme";
import { mountView, unmountShell, unmountViews } from "./react/mount";
import { confirmCloseOriginFileMissing, confirmCloseOriginGone, confirmDiscard } from "./views/editor";
import { FirstRun } from "./views/first-run";
import { el, errorMessage } from "./ui";

const rootElement = document.getElementById("app");
if (!rootElement) throw new Error("missing #app root element");
const root: HTMLElement = rootElement;

/**
 * Boot / re-boot the app from the current Rust-side state:
 * - unconfigured -> first-run Library chooser
 * - ready        -> app shell (Editor / Pack Manager / Settings)
 * - invalid      -> app shell with a banner, starting on Settings
 *
 * The re-boot callback may name a starting screen: a Library change made from
 * Settings re-boots onto Settings, so the new path shows at once. First-run
 * Library creation and app start pass none and keep today's starting screen.
 */
async function boot(preferred?: ViewId): Promise<void> {
  try {
    const state = await getAppState();
    if (state.libraryStatus === "unconfigured") {
      unmountShell();
      mountView(
        root,
        "first-run",
        createElement(FirstRun, { onReady: () => void boot() }),
      );
    } else {
      // The persisted emoji style (SPM-17), before any view can render
      // emoji; a broken custom file falls back to Android with a problem
      // shown in Settings (applyEmojiStyle never throws).
      await applyEmojiStyle(state.emojiStyle, state.customEmojiFontPath);
      applyScrollMode(state.scrollMode); // SPM-114: what a canvas scroll does
      unmountViews();
      renderShell(root, state, (preferred) => void boot(preferred), preferred);
    }
  } catch (err) {
    unmountViews();
    unmountShell();
    root.replaceChildren(
      el(
        "div",
        { class: "fatal" },
        el("h1", {}, "Stickerpack Maker could not start"),
        el("p", {}, errorMessage(err)),
      ),
    );
  }
}

initTheme();
// The unsaved-changes guard on close and quit (SPM-115, SPEC §6): installed
// before the shell renders, so the flag Rust holds is current from the first
// edit. The questions it asks are the Editor's own.
installQuitGuard({ confirmDiscard, confirmCloseOriginGone, confirmCloseOriginFileMissing });
void boot();
