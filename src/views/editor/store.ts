// The Editor's controller store as React hooks, shared by every component that
// re-renders from controller state. The mutable-snapshot pattern (contract
// #4): the version number is the snapshot, and the controller's fields are
// read directly when the component renders. It also holds the number fields'
// commit helpers (useNativeChange, enteredOf).
import { useLayoutEffect, useSyncExternalStore, type RefObject } from "react";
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

/**
 * A number or colour field's commit is the native `change` event (Enter or
 * leaving the field), which React's `onChange` is not (that fires on every
 * keystroke): the listener is attached to the element itself, once.
 */
export function useNativeChange(ref: RefObject<HTMLInputElement | null>, handler: (input: HTMLInputElement) => void): void {
  useLayoutEffect(() => {
    const input = ref.current!;
    const listener = (): void => handler(input);
    input.addEventListener("change", listener);
    return () => input.removeEventListener("change", listener);
    // handlers only read the controller (and refs), so the first closure is the only one needed
  }, []);
}
