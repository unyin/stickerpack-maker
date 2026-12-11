// Inline SVG icons for buttons (24×24 outline style, drawn in currentColor so
// they follow the button's text colour in both themes). One exception: the
// eyedropper is filled line art (see its entry). Decorative: the button's
// label or aria-label carries the meaning.

import { fileManagerText } from "./platform";

const SVG_NS = "http://www.w3.org/2000/svg";

export const PATHS = {
  /** Opens in another program: a box with an arrow leaving it. */
  external: ["M14 4h6v6", "M20 4l-9 9", "M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"],
  /** Refresh: a circular arrow. */
  refresh: ["M20 11a8 8 0 1 0-2.3 5.7", "M20 4v7h-7"],
  /** Copy to clipboard: two overlapping sheets. */
  copy: ["M9 9h10a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V10a1 1 0 0 1 1-1z", "M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1"],
  /** Done: a check mark. */
  check: ["M5 12l5 5L20 7"],
  /** Warning: a triangle with an exclamation mark (the sticker count's warn state).
   * Stem and dot spaced by rendering, not by viewBox arithmetic: at the count's
   * 16px, in Chromium at 100/125/150% scaling, the dot separates from both the
   * stem and the base (centre-column ink dips to <=0.25 on each side). */
  warning: ["M12 4L3 20h18z", "M12 10v2.5", "M12 16v.01"],
  /** Drag handle: six dots in two columns (the Pack list's row grip, SPM-25),
   * zero-length round-capped strokes like the warning icon's dot. Drawn for a
   * 24px icon (one viewBox unit per CSS px), where the 2-unit dots land on whole
   * pixels at 100%, 150% and 200% scaling; measured in Chromium, grip A of the
   * owner's mockup choice. */
  grip: ["M9 6v.01", "M15 6v.01", "M9 12v.01", "M15 12v.01", "M9 18v.01", "M15 18v.01"],
  /** Close: an X. */
  close: ["M6 6l12 12", "M18 6L6 18"],
  /** Editor tab (SPM-26): scissors - two open rings and two blades crossing. Owner-chosen
   * from a sheet rendered and measured at the tab's real size (18px, 100%): the
   * rings stay open and the blades read apart. */
  scissors: ["M9 6a3 3 0 1 1-6 0a3 3 0 1 1 6 0z", "M9 18a3 3 0 1 1-6 0a3 3 0 1 1 6 0z", "M8.5 8l11.5 11", "M8.5 16L20 5"],
  /** Settings tab (SPM-26): a cog - eight straight-sided teeth round a hub, drawn as
   * one polygon (not arcs) so the teeth stay separable at the tab's 18px, where the
   * measurement showed all eight apart at 100%. */
  cog: ["M10.31 5.21 L10.72 2.49 L13.28 2.49 L13.69 5.21 L15.61 6.00 L17.82 4.37 L19.63 6.18 L18.00 8.39 L18.79 10.31 L21.51 10.72 L21.51 13.28 L18.79 13.69 L18.00 15.61 L19.63 17.82 L17.82 19.63 L15.61 18.00 L13.69 18.79 L13.28 21.51 L10.72 21.51 L10.31 18.79 L8.39 18.00 L6.18 19.63 L4.37 17.82 L6.00 15.61 L5.21 13.69 L2.49 13.28 L2.49 10.72 L5.21 10.31 L6.00 8.39 L4.37 6.18 L6.18 4.37 L8.39 6.00Z", "M15 12a3 3 0 1 1-6 0a3 3 0 1 1 6 0z"],
  /** Pack Manager tab (SPM-26): layers - a diamond over two chevrons, three strokes
   * that stay separate at the tab's 18px (measured at 100%). */
  layers: ["M12 3L21 7.5L12 12L3 7.5Z", "M3 12L12 16.5L21 12", "M3 16.5L12 21L21 16.5"],
  /** Eyedropper: the native colour picker's own glyph, traced from the owner's
   * reference screenshot (2026-11-23, CMT-301) via potrace of its cleaned
   * coverage - three subpaths (the outline and the tube's two hollows), drawn
   * FILLED in currentColor because thin double-outline line art cannot survive
   * the set's stroke rendering; styles.css carries the exception rule. Verified
   * pixel-identical to the reference (IoU 1.0). */
  eyedropper: ["M 16.38 3.8 C 16.38 4.16 16.19 4.34 15.83 4.34 C 15.46 4.34 15.28 4.53 15.28 4.89 C 15.28 5.38 15.1 5.44 13.64 5.44 C 12.18 5.44 12 5.5 12 5.98 C 12 6.35 11.82 6.53 11.45 6.53 C 10.97 6.53 10.91 6.71 10.91 8.17 C 10.91 9.63 10.85 9.81 10.36 9.81 C 9.99 9.81 9.81 9.99 9.81 10.36 C 9.81 10.72 9.63 10.91 9.27 10.91 C 8.9 10.91 8.72 11.09 8.72 11.45 C 8.72 11.82 8.54 12 8.17 12 C 7.81 12 7.63 12.18 7.63 12.55 C 7.63 12.91 7.44 13.09 7.08 13.09 C 6.71 13.09 6.53 13.28 6.53 13.64 C 6.53 14.01 6.35 14.19 5.98 14.19 C 5.62 14.19 5.44 14.37 5.44 14.73 C 5.44 15.1 5.26 15.28 4.89 15.28 C 4.43 15.28 4.34 15.46 4.34 16.38 C 4.34 17.29 4.25 17.47 3.8 17.47 C 3.31 17.47 3.25 17.65 3.25 19.11 L 3.25 20.75 4.89 20.75 C 6.35 20.75 6.53 20.69 6.53 20.2 C 6.53 19.75 6.71 19.66 7.63 19.66 C 8.54 19.66 8.72 19.57 8.72 19.11 C 8.72 18.74 8.9 18.56 9.27 18.56 C 9.63 18.56 9.81 18.38 9.81 18.02 C 9.81 17.65 9.99 17.47 10.36 17.47 C 10.72 17.47 10.91 17.29 10.91 16.92 C 10.91 16.56 11.09 16.38 11.45 16.38 C 11.82 16.38 12 16.19 12 15.83 C 12 15.46 12.18 15.28 12.55 15.28 C 12.91 15.28 13.09 15.1 13.09 14.73 C 13.09 14.37 13.28 14.19 13.64 14.19 C 14.01 14.19 14.19 14.01 14.19 13.64 C 14.19 13.15 14.37 13.09 15.83 13.09 C 17.29 13.09 17.47 13.03 17.47 12.55 C 17.47 12.18 17.65 12 18.02 12 C 18.5 12 18.56 11.82 18.56 10.36 C 18.56 8.9 18.62 8.72 19.11 8.72 C 19.47 8.72 19.66 8.54 19.66 8.17 C 19.66 7.81 19.84 7.63 20.2 7.63 C 20.69 7.63 20.75 7.44 20.75 5.98 C 20.75 4.53 20.69 4.34 20.2 4.34 C 19.84 4.34 19.66 4.16 19.66 3.8 C 19.66 3.31 19.47 3.25 18.02 3.25 C 16.56 3.25 16.38 3.31 16.38 3.8 M 17.47 4.89 C 17.47 5.26 17.29 5.44 16.92 5.44 C 16.56 5.44 16.38 5.62 16.38 5.98 C 16.38 6.35 16.19 6.53 15.83 6.53 C 15.46 6.53 15.28 6.71 15.28 7.08 C 15.28 7.44 15.1 7.63 14.73 7.63 C 14.37 7.63 14.19 7.44 14.19 7.08 C 14.19 6.62 14.01 6.53 13.09 6.53 C 12.18 6.53 12 6.62 12 7.08 C 12 7.44 12.18 7.63 12.55 7.63 C 12.91 7.63 13.09 7.81 13.09 8.17 C 13.09 8.54 13.28 8.72 13.64 8.72 C 14.01 8.72 14.19 8.9 14.19 9.27 C 14.19 9.63 14.37 9.81 14.73 9.81 C 15.1 9.81 15.28 9.99 15.28 10.36 C 15.28 10.72 15.46 10.91 15.83 10.91 C 16.19 10.91 16.38 11.09 16.38 11.45 C 16.38 11.82 16.56 12 16.92 12 C 17.38 12 17.47 11.82 17.47 10.91 C 17.47 9.99 17.38 9.81 16.92 9.81 C 16.56 9.81 16.38 9.63 16.38 9.27 C 16.38 8.9 16.56 8.72 16.92 8.72 C 17.29 8.72 17.47 8.54 17.47 8.17 C 17.47 7.81 17.65 7.63 18.02 7.63 C 18.38 7.63 18.56 7.44 18.56 7.08 C 18.56 6.71 18.74 6.53 19.11 6.53 C 19.47 6.53 19.66 6.35 19.66 5.98 C 19.66 5.62 19.47 5.44 19.11 5.44 C 18.74 5.44 18.56 5.26 18.56 4.89 C 18.56 4.53 18.38 4.34 18.02 4.34 C 17.65 4.34 17.47 4.53 17.47 4.89 M 12 10.36 C 12 10.72 11.82 10.91 11.45 10.91 C 11.09 10.91 10.91 11.09 10.91 11.45 C 10.91 11.82 10.72 12 10.36 12 C 9.99 12 9.81 12.18 9.81 12.55 C 9.81 12.91 9.63 13.09 9.27 13.09 C 8.9 13.09 8.72 13.28 8.72 13.64 C 8.72 14.01 8.54 14.19 8.17 14.19 C 7.81 14.19 7.63 14.37 7.63 14.73 C 7.63 15.1 7.44 15.28 7.08 15.28 C 6.71 15.28 6.53 15.46 6.53 15.83 C 6.53 16.19 6.35 16.38 5.98 16.38 C 5.53 16.38 5.44 16.56 5.44 17.47 C 5.44 18.38 5.35 18.56 4.89 18.56 C 4.53 18.56 4.34 18.74 4.34 19.11 C 4.34 19.47 4.53 19.66 4.89 19.66 C 5.26 19.66 5.44 19.47 5.44 19.11 C 5.44 18.65 5.62 18.56 6.53 18.56 C 7.44 18.56 7.63 18.47 7.63 18.02 C 7.63 17.65 7.81 17.47 8.17 17.47 C 8.54 17.47 8.72 17.29 8.72 16.92 C 8.72 16.56 8.9 16.38 9.27 16.38 C 9.63 16.38 9.81 16.19 9.81 15.83 C 9.81 15.46 9.99 15.28 10.36 15.28 C 10.72 15.28 10.91 15.1 10.91 14.73 C 10.91 14.37 11.09 14.19 11.45 14.19 C 11.82 14.19 12 14.01 12 13.64 C 12 13.28 12.18 13.09 12.55 13.09 C 12.91 13.09 13.09 12.91 13.09 12.55 C 13.09 12.18 13.28 12 13.64 12 C 14.01 12 14.19 11.82 14.19 11.45 C 14.19 11.09 14.01 10.91 13.64 10.91 C 13.28 10.91 13.09 10.72 13.09 10.36 C 13.09 9.99 12.91 9.81 12.55 9.81 C 12.18 9.81 12 9.99 12 10.36"],
} as const;

/** "Open in explorer" ("Show in Finder" on a Mac) with the opens-another-program icon at the end (owner, 2026-11-21); used by every such button. */
export function explorerLabel(): Array<Node | string> {
  return [fileManagerText().button, icon("external")];
}

export type IconName = keyof typeof PATHS;

export function icon(name: IconName): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("class", `icon icon-${name}`);
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  for (const d of PATHS[name]) {
    const path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("d", d);
    svg.append(path);
  }
  return svg;
}
