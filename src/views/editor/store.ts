// The Editor's controller store as React hooks, shared by every component that
// re-renders from controller state. The mutable-snapshot pattern (contract
// #4): the version number is the snapshot, and the controller's fields are
// read directly when the component renders. It also holds the number fields'
// commit helpers (useNativeChange, enteredOf).
import { useLayoutEffect, useRef, useSyncExternalStore, type RefObject } from "react";
import { editorController as controller } from "../../editor/app/editor-controller";

// Bound once at module level: useSyncExternalStore needs a stable subscribe.
const subscribe = (listener: () => void): (() => void) => controller.subscribe(listener);
const snapshot = (): number => controller.version;
const subscribeView = (listener: () => void): (() => void) => controller.subscribeView(listener);
const zoomSnapshot = (): number => controller.zoom;

/**
 * Re-render on every controller notify; returns the version. The snapshot
 * doubles as the server snapshot, which exists only for the server-render tests.
 */
export function useControllerVersion(): number {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

/** The canvas zoom, on the controller's view channel: pan and zoom frames re-render only the caller. */
export function useControllerZoom(): number {
  return useSyncExternalStore(subscribeView, zoomSnapshot, zoomSnapshot);
}

/** A number field's text as a number; NaN when empty, so the *Problem validators refuse it (an empty entry never means 0). */
export function enteredOf(text: string): number {
  return text.trim() === "" ? NaN : Number(text);
}

/** What a scrolled step's `change` event carries (SPM-118): the burst its steps share in History. */
export interface ScrollStepDetail {
  readonly scrollBurst: string;
}

/** The scroll step a `change` event is, or null for a typed commit (Enter or blur). */
export function scrollStepOf(event: Event): ScrollStepDetail | null {
  const detail = (event as CustomEvent<ScrollStepDetail | undefined>).detail;
  return detail && typeof detail.scrollBurst === "string" ? detail : null;
}

/**
 * A number or colour field's commit is the native `change` event (Enter or
 * leaving the field), which React's `onChange` is not (that fires on every
 * keystroke): the listener is attached to the element itself, and moved to
 * the new element whenever the one behind the ref changes (a remount).
 */
export function useNativeChange(ref: RefObject<HTMLInputElement | null>, handler: (input: HTMLInputElement, event: Event) => void): void {
  const latest = useRef(handler);
  latest.current = handler;
  const attached = useRef<{ input: HTMLInputElement; detach: () => void } | null>(null);
  // No dependency list: the ref is checked after every render, but the
  // listener is only re-attached when the element differs from the last one.
  useLayoutEffect(() => {
    const input = ref.current;
    if (attached.current?.input === input) return;
    attached.current?.detach();
    attached.current = null;
    if (input === null) return;
    const listener = (event: Event): void => latest.current(input, event);
    input.addEventListener("change", listener);
    attached.current = { input, detach: () => input.removeEventListener("change", listener) };
  });
  useLayoutEffect(() => () => {
    attached.current?.detach();
    attached.current = null;
  }, []);
}
