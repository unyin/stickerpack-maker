// React content inside a still-imperative island (plan.md binding contract #2):
// `dialog.ts` and `combobox.ts` stay untouched through the whole adoption, so
// React enters a dialog body, or an el()-built view, through a root created
// here on the real host element. The second and last `createRoot` site, beside
// mount.ts. Never move a React-rendered node out of its root's container:
// React delegates events at the container, so a moved node loses its handlers.
import type { ReactNode } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import type { DialogHandle } from "../dialog";

/**
 * Render `body` as an open dialog's body: a root on the dialog's own
 * `.app-dialog-body` (dialog.ts's, found through the handle) and no wrapper
 * element, so the body's DOM stays node-for-node the el() tree's. The render
 * runs inside `flushSync`, so the children exist before the orchestrator's
 * next line (its focus call, width fit, scrollTop). The root is unmounted when
 * the dialog's result settles, which is after `close()` has detached it.
 */
export function bridgeDialog<T>(handle: DialogHandle<T>, body: ReactNode): void {
  const host = handle.dialog.querySelector(".app-dialog-body")!;
  const root = createRoot(host);
  flushSync(() => root.render(body));
  void handle.result.then(() => root.unmount());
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
