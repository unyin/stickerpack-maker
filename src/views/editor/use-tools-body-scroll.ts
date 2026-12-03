// The panel bodies' scroll mode (SPEC §6 Layout; owner rule 2026-12-02,
// SPM-95): a shrunken window may not clip a panel's contents — whatever would
// spill becomes reachable by scrolling. Both panels' bodies share
// `.editor-tools-body`, and that body is NOT a scroll container while its
// contents fit: a permanent scroll container would add a gutter and a scroll
// range to every window size. (The Text tab's 300px font popup overlays the
// canvas past the 192px edge by design and is never clipped by the mode: its
// containing block lies outside this body, see Picker, which closes the list
// when this body scrolls, as the list cannot follow it.) So the scroll is a
// conditional mode: the hook writes `data-scroll="1"` exactly while ANY of the
// body's sections is taller than its clientHeight (SPM-102: the whole panel is
// in the mode or out of it, whichever tab is shown, so a scrollbar never
// narrows one tab against another), and editor.css turns that attribute into
// `overflow-y: auto` with a stable scrollbar gutter.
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

/** The tab that labels a section (aria-labelledby), or null when it has none in the document. */
function tabOf(section: HTMLElement): HTMLElement | null {
  const id = section.getAttribute("aria-labelledby");
  return id ? section.ownerDocument.getElementById(id) : null;
}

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
    // One decision for the whole panel (SPM-102): the mode is on when ANY of
    // the body's sections would spill, not just the shown one. A scrollbar
    // takes its width from the content (15-17px on Windows), so a mode that
    // followed the shown tab would narrow the Select and Text tabs against
    // Paint and Effects and the panel's contents would jump sideways on every
    // switch. The hidden sections are measured by showing each one alone for
    // the length of one synchronous read — never painted — and putting the
    // `hidden` flags back; the shown one is the plain scrollHeight read. The
    // measurement is idempotent: it also runs from the observer below, which
    // fires again when the mode itself changes the body's box.
    //
    // The flags it toggles are React-owned (the panels render `hidden` from
    // their tab state), so the whole show-one/restore pass happens inside this
    // one synchronous read: React must never re-render in the middle of it, and
    // no await or callback may sit between the first flag set and the restore.
    //
    // A section whose own tab cannot be shown (the right panel's Emoji tab in
    // Thumbnail mode) is skipped: content nobody can reach must not turn the
    // scroll mode on for the tabs that can be shown.
    const reachable = (c: HTMLElement): boolean => {
      const tab = tabOf(c);
      return tab === null || !tab.hidden;
    };
    const spills = (): boolean => {
      const limit = el.clientHeight + SLACK;
      const sections = [...el.children].filter((c): c is HTMLElement => c instanceof HTMLElement);
      const hiddenBefore = sections.map((c) => c.hidden);
      const top = el.scrollTop; // hiding the shown section clamps it to 0
      let spill = false;
      for (const only of sections) {
        if (!reachable(only)) continue;
        for (const c of sections) c.hidden = c !== only;
        if (el.scrollHeight > limit) {
          spill = true;
          break;
        }
      }
      sections.forEach((c, i) => (c.hidden = hiddenBefore[i]!));
      el.scrollTop = top;
      return spill;
    };
    const measure = (): void => {
      if (spills()) {
        if (el.dataset.scroll !== "1") el.dataset.scroll = "1";
      } else if (el.dataset.scroll !== undefined) {
        delete el.dataset.scroll;
      }
    };
    measure();
    const sizes = new ResizeObserver(measure);
    sizes.observe(el);
    const watched = new Set<Element>();
    // A tab appearing or disappearing changes which sections count, and it does
    // not resize the body: watch each section's tab for its `hidden` flag. Only
    // the tabs are observed, never the sections, whose flags measure() toggles.
    const tabFlags = new MutationObserver(measure);
    const watchChildren = (): void => {
      for (const child of el.children) {
        if (watched.has(child)) continue;
        watched.add(child);
        sizes.observe(child);
        const tab = child instanceof HTMLElement ? tabOf(child) : null;
        if (tab) tabFlags.observe(tab, { attributes: true, attributeFilter: ["hidden"] });
      }
      measure();
    };
    watchChildren();
    const structure = new MutationObserver(watchChildren);
    structure.observe(el, { childList: true });
    return () => {
      sizes.disconnect();
      structure.disconnect();
      tabFlags.disconnect();
    };
  }, []);

  return body;
}
