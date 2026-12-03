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

/** The WCAG contrast ratio of two `rgb()` colours; 1..21, higher is better. */
export function contrast(fg: string, bg: string): number {
  const parse = (c: string): number[] => {
    const m = /rgba?\(([\d.]+), ([\d.]+), ([\d.]+)(?:, ([\d.]+))?\)/.exec(c.trim());
    if (!m) throw new Error(`not a computed colour: ${c}`);
    return [Number(m[1]), Number(m[2]), Number(m[3])];
  };
  const l1 = luminance(parse(fg));
  const l2 = luminance(parse(bg));
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

/**
 * The element's text colour and the background it really paints on: every
 * ancestor's translucent background is blended (inner over outer) down to the
 * first opaque one, so a tone fill over a card reads as the blended colour,
 * not the card's own paint.
 */
export async function colors(page: Page, selector: string): Promise<{ color: string; background: string }> {
  return page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) throw new Error(`no element for ${sel}`);
    const parse = (c: string): [number, number, number, number] => {
      const m = /rgba?\(([\d.]+), ([\d.]+), ([\d.]+)(?:, ([\d.]+))?\)/.exec(c.trim());
      if (!m) throw new Error(`not a computed colour: ${c}`);
      return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : Number(m[4])];
    };
    /** `top` composited over `below` (both straight alpha). */
    const over = (top: [number, number, number, number], below: [number, number, number, number]): [number, number, number, number] => {
      const a = top[3] + below[3] * (1 - top[3]);
      const mix = (i: number): number => (a === 0 ? 0 : (top[3] * top[i] + below[3] * (1 - top[3]) * below[i]) / a);
      return [Math.round(mix(0)), Math.round(mix(1)), Math.round(mix(2)), a];
    };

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
  }, selector);
}

/** The WCAG contrast ratio of the element's text against its real background. */
export async function textContrast(page: Page, selector: string): Promise<number> {
  const { color, background } = await colors(page, selector);
  return contrast(color, background);
}

/** One resolved CSS property of an element (its border colour, say) and the effective background of ANOTHER element it paints over. */
export async function propAgainst(page: Page, selector: string, prop: string, bgSelector: string): Promise<{ value: string; background: string }> {
  const background = (await colors(page, bgSelector)).background;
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
