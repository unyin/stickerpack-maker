// A tooltip is ignored for scrolling (owner, 2026-12-10, SPM-118): a wheel
// over its popup acts as if the popup were not there. The popup stays
// hit-testable (a click on it dismisses it, owner rule), so it cannot be
// pointer-events:none; instead its wheel is forwarded to whatever lies under
// the pointer.
//
// The original event is cancelled and a copy is dispatched at the element
// beneath (the popup's own subtree skipped). A handler there (a slider row, a
// number field) sees an ordinary wheel and steps. If nobody cancels the copy,
// the page default is done by hand, as a real wheel there would: the nearest
// scrollable ancestor scrolls by the delta.

import { panDelta } from "./wheel-units";

const POPUP = "[data-slot=tooltip-content], [data-slot=tooltip-positioner]";

/** Whether `el` is a tooltip popup or inside one (its positioner counts). */
export function insideTooltip(el: Element | null): boolean {
  return el !== null && el.closest(POPUP) !== null;
}

function scrollableAncestor(from: Element | null): Element | null {
  for (let el = from; el; el = el.parentElement) {
    const overflowY = getComputedStyle(el).overflowY;
    if ((overflowY === "auto" || overflowY === "scroll") && el.scrollHeight > el.clientHeight) return el;
  }
  return null;
}

/** The copies this module dispatched. */
const forwarded = new WeakSet<Event>();

/** Forward `event` (a wheel over a tooltip popup) to the element beneath it. */
export function forwardWheelBeneath(event: WheelEvent): void {
  // A copy this module dispatched is never forwarded again (a loop guard; not
  // isTrusted, as the e2e's synthetic wheels must still be forwarded once).
  if (forwarded.has(event)) return;
  // Skip every tooltip popup (and its positioner), not just this one: two
  // stacked popups (one animating out) would forward to each other forever.
  const beneath = document
    .elementsFromPoint(event.clientX, event.clientY)
    .find((el) => !insideTooltip(el));
  if (!beneath) return;
  event.preventDefault();
  const copy = new WheelEvent("wheel", {
    bubbles: true,
    cancelable: true,
    composed: true,
    clientX: event.clientX,
    clientY: event.clientY,
    screenX: event.screenX,
    screenY: event.screenY,
    deltaX: event.deltaX,
    deltaY: event.deltaY,
    deltaZ: event.deltaZ,
    deltaMode: event.deltaMode,
    ctrlKey: event.ctrlKey,
    shiftKey: event.shiftKey,
    altKey: event.altKey,
    metaKey: event.metaKey,
  });
  forwarded.add(copy);
  if (beneath.dispatchEvent(copy)) {
    const d = panDelta(event); // the canvas's own units for lines and pages
    scrollableAncestor(beneath)?.scrollBy(d.x, d.y);
  }
}

/** Ref callback for a tooltip popup: attaches the forwarding wheel listener, detaches on unmount. */
export function forwardWheelRef(popup: HTMLElement | null): (() => void) | void {
  if (!popup) return;
  const listener = (event: WheelEvent): void => forwardWheelBeneath(event);
  popup.addEventListener("wheel", listener, { passive: false });
  return () => popup.removeEventListener("wheel", listener);
}
