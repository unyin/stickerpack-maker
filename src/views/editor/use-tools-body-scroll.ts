// The panel bodies' scroll mode (SPEC §6 Layout; owner rule 2026-12-02,
// SPM-95): a shrunken window may not clip a panel's contents — whatever would
// spill becomes reachable by scrolling. Both panels' bodies share
// `.editor-tools-body`, and that body is NOT a scroll container while its
// contents fit: the Text tab's font picker is a 300px-wide absolute popup that
// overlays the canvas past the 192px panel edge by design, and a permanent
// overflow container would clip it at every window size. So the scroll is a
// conditional mode: the hook writes `data-scroll="1"` exactly while the body's
// scrollHeight exceeds its clientHeight, and editor.css turns that attribute
// into `overflow-y: auto`.
//
// Nothing polls: a ResizeObserver watches the body and its element children
// (the category sections / the right panel's tabpanels), so a tab switch that
// changes which section is displayed, and any content change that changes a
// section's height, re-runs the measurement; a MutationObserver picks up
// children that appear after mount (the tab lists themselves never change,
// but the panels do rebuild their bodies).
import { useLayoutEffect, useRef, type RefObject } from "react";

/** Half a pixel of slack: sub-pixel layout rounding is not a spill. */
const SLACK = 0.5;

export function useToolsBodyScroll(activeTab?: string): RefObject<HTMLDivElement | null> {
  const body = useRef<HTMLDivElement>(null);

  // A tab switch starts its content at the top: the body is one scroller shared
  // by the tab's contents (the right panel's three tabs, the left panel's four
  // categories), so a leftover offset would cut the freshly shown tab's top off.
  useLayoutEffect(() => {
    if (body.current) body.current.scrollTop = 0;
  }, [activeTab]);

  useLayoutEffect(() => {
    const el = body.current;
    if (!el) return;
    // Read-only measurement, idempotent: it also runs from the observer below,
    // which fires again when the mode itself changes the body's box.
    const measure = (): void => {
      if (el.scrollHeight > el.clientHeight + SLACK) {
        if (el.dataset.scroll !== "1") el.dataset.scroll = "1";
      } else if (el.dataset.scroll !== undefined) {
        delete el.dataset.scroll;
      }
    };
    measure();
    const sizes = new ResizeObserver(measure);
    sizes.observe(el);
    const watched = new Set<Element>();
    const watchChildren = (): void => {
      for (const child of el.children) {
        if (watched.has(child)) continue;
        watched.add(child);
        sizes.observe(child);
      }
      measure();
    };
    watchChildren();
    const structure = new MutationObserver(watchChildren);
    structure.observe(el, { childList: true });
    return () => {
      sizes.disconnect();
      structure.disconnect();
    };
  }, []);

  return body;
}
