// Geometry and contrast measurements for the sheet-review tests (the S-xx
// lines): the numbers behind what the owner judges by eye in the screenshot
// sheet — WCAG contrast ratios of text against the background it really paints
// on (alpha backgrounds blended down to the first opaque one), bounds, overlap
// and clipping. All of it reads the rendered page through getComputedStyle and
// getBoundingClientRect; nothing here drives the app.
import type { Locator, Page } from "playwright-core";

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export async function box(loc: Locator): Promise<Box> {
  const r = await loc.boundingBox();
  if (!r) throw new Error(`no box: ${loc}`);
  return r;
}

/** True when every edge of `inner` lies inside `outer` (with `slack` px of grace). */
export function inside(inner: Box, outer: Box, slack = 0): boolean {
  return (
    inner.x >= outer.x - slack &&
    inner.y >= outer.y - slack &&
    inner.x + inner.width <= outer.x + outer.width + slack &&
    inner.y + inner.height <= outer.y + outer.height + slack
  );
}

/** True when the two boxes overlap by more than `slack` px in both axes. */
export function overlaps(a: Box, b: Box, slack = 0): boolean {
  return (
    a.x + slack < b.x + b.width &&
    b.x + slack < a.x + a.width &&
    a.y + slack < b.y + b.height &&
    b.y + slack < a.y + a.height
  );
}

/** WCAG's relative luminance of an sRGB channel triple (0-255). */
function luminance([r, g, b]: number[]): number {
  const lin = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

/** One computed colour number: digits, decimals, a sign and an exponent (`-0.5`, `1e-3`). */
const NUM = String.raw`[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?`;

/**
 * Parses a computed colour: `rgb()`/`rgba()` and the `color(srgb r g b [/ a])`
 * form Chromium computes `color-mix()` down to (e.g. editor.css's format
 * halves). Returns straight (non-premultiplied) [r, g, b, a] on 0-255 / 0-1.
 */
export function parseColor(c: string): [number, number, number, number] {
  const text = c.trim();
  let m = new RegExp(`rgba?\\((${NUM}), (${NUM}), (${NUM})(?:, (${NUM}))?\\)`).exec(text);
  if (m) return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : Number(m[4])];
  m = new RegExp(`color\\(srgb (${NUM}) (${NUM}) (${NUM})(?: / (${NUM}))?\\)`).exec(text);
  if (m) return [Number(m[1]) * 255, Number(m[2]) * 255, Number(m[3]) * 255, m[4] === undefined ? 1 : Number(m[4])];
  throw new Error(`not a computed colour: ${c}`);
}

/** `top` composited over `below` (both straight alpha, sRGB). */
export function over(top: [number, number, number, number], below: [number, number, number, number]): [number, number, number, number] {
  const a = top[3] + below[3] * (1 - top[3]);
  const mix = (i: number): number => (a === 0 ? 0 : (top[3] * top[i] + below[3] * (1 - top[3]) * below[i]) / a);
  return [Math.round(mix(0)), Math.round(mix(1)), Math.round(mix(2)), a];
}

/**
 * The WCAG contrast ratio of two colours; 1..21, higher is better. A
 * translucent `fg` (a tone border, say) is composited over `bg` first —
 * comparing raw alpha channels against the paint below would overstate the
 * ratio — and a still-translucent `bg` falls back to opaque white, the
 * colour a half-painted page ultimately sits on.
 */
export function contrast(fg: string, bg: string): number {
  let back = parseColor(bg);
  if (back[3] < 1) back = over(back, [255, 255, 255, 1]);
  let front = parseColor(fg);
  if (front[3] < 1) front = over(front, back);
  const opaque = (c: [number, number, number, number]): number[] => [c[0], c[1], c[2]];
  const l1 = luminance(opaque(front));
  const l2 = luminance(opaque(back));
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

/**
 * ONE in-page implementation, shared by `colors()` and `backgroundBehind()`
 * through `page.evaluate` (which stringifies it, so it must stay
 * self-contained: it may reference nothing module-level). It parses the same
 * computed-colour forms `parseColor` does and runs the same ancestor walk
 * `over` composites with; the `fromParent` flag says where that walk starts:
 * at the element itself (its own fill is the background its text paints on),
 * or at its PARENT (a boundary or a tint measures against what sits BEHIND
 * the element's own paint). `last` picks the last match of the selector
 * instead of the first, for a dialog stacked on another (the top one is the
 * last in document order). Exported for the unit test that runs this exact
 * serialized source (tests/measure.test.ts).
 */
export function pagePaint(arg: { sel: string; fromParent: boolean; last?: boolean }): { color: string; background: string } {
  const NUM = String.raw`[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?`;
  const parse = (c: string): [number, number, number, number] => {
    const text = c.trim();
    let m = new RegExp(`rgba?\\((${NUM}), (${NUM}), (${NUM})(?:, (${NUM}))?\\)`).exec(text);
    if (m) return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : Number(m[4])];
    m = new RegExp(`color\\(srgb (${NUM}) (${NUM}) (${NUM})(?: / (${NUM}))?\\)`).exec(text);
    if (m) return [Number(m[1]) * 255, Number(m[2]) * 255, Number(m[3]) * 255, m[4] === undefined ? 1 : Number(m[4])];
    throw new Error(`not a computed colour: ${c}`);
  };
  const over = (top: [number, number, number, number], below: [number, number, number, number]): [number, number, number, number] => {
    const a = top[3] + below[3] * (1 - top[3]);
    const mix = (i: number): number => (a === 0 ? 0 : (top[3] * top[i] + below[3] * (1 - top[3]) * below[i]) / a);
    return [Math.round(mix(0)), Math.round(mix(1)), Math.round(mix(2)), a];
  };
  const found = arg.last
    ? Array.from(document.querySelectorAll(arg.sel)).at(-1)
    : document.querySelector(arg.sel);
  const el = arg.fromParent ? (found?.parentElement ?? null) : found;
  if (!el) throw new Error(`no element for ${arg.sel}`);

  // The background stack, innermost first, down to (and including) the first opaque layer.
  const layers: [number, number, number, number][] = [];
  for (let n: Element | null = el; n; n = n.parentElement) {
    const c = parse(getComputedStyle(n).backgroundColor);
    if (c[3] > 0) {
      layers.push(c);
      if (c[3] >= 1) break;
    }
  }
  let bg: [number, number, number, number] = layers.pop() ?? [255, 255, 255, 1];
  for (const layer of layers.reverse()) bg = over(layer, bg);
  const text = over(parse(getComputedStyle(el).color), bg);
  const fmt = ([r, g, b, a]: [number, number, number, number]) => `rgba(${r}, ${g}, ${b}, ${a})`;
  return { color: fmt(text), background: fmt(bg) };
}

/** Which match of a selector to measure (a dialog stacked on another opens last). */
export interface Match {
  last?: boolean;
}

/**
 * The element's text colour and the background it really paints on: every
 * ancestor's translucent background is blended (inner over outer) down to the
 * first opaque one, so a tone fill over a card reads as the blended colour,
 * not the card's own paint.
 */
export async function colors(page: Page, selector: string, opts: Match = {}): Promise<{ color: string; background: string }> {
  return page.evaluate(pagePaint, { sel: selector, fromParent: false, last: opts.last });
}

/** The WCAG contrast ratio of the element's text against its real background. */
export async function textContrast(page: Page, selector: string, opts: Match = {}): Promise<number> {
  const { color, background } = await colors(page, selector, opts);
  return contrast(color, background);
}

/**
 * The painted background BEHIND an element: the same ancestor walk `colors()`
 * runs, but starting at the element's PARENT and skipping the element's own
 * paint (its fill is what sits ON this background), blended down to the first
 * opaque layer. This is what a boundary, an edge or a tone tint on the element
 * actually has to contrast against.
 */
export async function backgroundBehind(page: Page, selector: string): Promise<string> {
  return (await page.evaluate(pagePaint, { sel: selector, fromParent: true })).background;
}

/**
 * One resolved CSS property of an element (its border colour, say) and the
 * background it really paints over. Without `bgSelector` that background is
 * the ancestor walk from the element's own parent — what the named control
 * actually sits on — never a comma-list guess at the container.
 */
export async function propAgainst(page: Page, selector: string, prop: string, bgSelector?: string): Promise<{ value: string; background: string }> {
  const background = bgSelector ? (await colors(page, bgSelector)).background : await backgroundBehind(page, selector);
  const value = await page.evaluate(
    ([sel, p]) => {
      const el = document.querySelector(sel);
      if (!el) throw new Error(`no element for ${sel}`);
      return getComputedStyle(el).getPropertyValue(p);
    },
    [selector, prop],
  );
  return { value, background };
}
