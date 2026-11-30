// React content inside a still-imperative island (plan.md binding contract #2):
// `dialog.ts` and `combobox.ts` stay untouched through the whole adoption, so
// React enters a dialog body, or an el()-built view, through a root created
// here on the real host element. The second and last `createRoot` site, beside
// mount.ts. Never move a React-rendered node out of its root's container:
// React delegates events at the container, so a moved node loses its handlers.
import type { ReactNode } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { openDialog, type DialogHandle } from "../dialog";
import { confirmButtons, SAFE_CHOICE, type ConfirmSpec } from "../shared/dialog-model";

/**
 * Render `body` as an open dialog's body: a root on the dialog's own
 * `.app-dialog-body` (dialog.ts's, found through the handle) and no wrapper
 * element, so the body's DOM stays node-for-node the el() tree's. The render
 * runs inside `flushSync`, so the children exist before the orchestrator's
 * next line (its focus call, width fit, scrollTop). The root is unmounted when
 * the dialog's result settles, which is after `close()` has detached it; a
 * render that throws never reaches that point, so it discards the root there
 * and rethrows, before the dialog is anyone's to close.
 */
export function bridgeDialog<T>(handle: DialogHandle<T>, body: ReactNode): void {
  const host = handle.dialog.querySelector(".app-dialog-body")!;
  const root = createRoot(host);
  try {
    flushSync(() => root.render(body));
  } catch (err) {
    // Nothing is listening for the settle line below, so this root is the
    // throw's to discard: an unmounted root leaves no tree, timer or listener
    // behind on a host the dialog keeps in the DOM.
    root.unmount();
    throw err;
  }
  void handle.result.then(() => root.unmount());
}

/**
 * The two-option confirmation with a React body: exactly `confirmChoice`'s
 * dialog (dialog.ts's, untouched) opened on an empty body, the body bridged
 * into it, and `action` as the only true. The safe choice is the default and
 * what Esc resolves, as for every confirmation; the body's DOM is
 * node-for-node the el() tree's, and the root's discard point is the settle.
 */
export function bridgedConfirm(title: string, body: ReactNode, spec: ConfirmSpec): Promise<boolean> {
  const handle = openDialog(title, [], confirmButtons(spec), SAFE_CHOICE, { defaultChoice: SAFE_CHOICE });
  bridgeDialog(handle, body);
  return handle.result.then((chosen) => chosen === "action");
}

/**
 * Render `node` into `host` in place: a React subtree inside a still-el()
 * view. `host` is the real host element (in the document, or one the caller
 * moves whole into it), and the caller names its discard point and unmounts
 * the returned root there. `flushSync` completes the first render on return,
 * so the caller can read and measure the result on its next line.
 */
export function bridgeInPlace(host: HTMLElement, node: ReactNode): Root {
  const root = createRoot(host);
  flushSync(() => root.render(node));
  return root;
}
