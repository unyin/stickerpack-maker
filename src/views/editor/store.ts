// The Editor's controller store as React hooks, shared by every component that
// re-renders from controller state. The mutable-snapshot pattern (contract
// #4): the version number is the snapshot, and the controller's fields are
// read directly when the component renders.
import { useSyncExternalStore } from "react";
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
