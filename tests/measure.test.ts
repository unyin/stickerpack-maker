// Unit tests for the sheet-review measurements' own maths (tests/e2e/harness/
// measure.ts): WCAG ratios of opaque colours, the alpha compositing a
// translucent tone (a border, a tint) needs before it can be compared, and
// the `color(srgb …)` computed form Chromium resolves `color-mix()` down to.
// The page-driven halves (colors, backgroundBehind) read a live render and
// are exercised by the S-xx e2e tests themselves — except their PARSER, which
// runs here: `pagePaint` is the function `page.evaluate` serializes, so the
// test executes that exact serialized source against a stubbed DOM.
import { describe, expect, test } from "bun:test";
import { contrast, over, pagePaint, parseColor } from "./e2e/harness/measure";

describe("parseColor", () => {
  test("parses rgb() and rgba()", () => {
    expect(parseColor("rgb(12, 34, 56)")).toEqual([12, 34, 56, 1]);
    expect(parseColor("rgba(12, 34, 56, 0.25)")).toEqual([12, 34, 56, 0.25]);
  });
  test("parses the color(srgb …) form color-mix() computes to, with and without alpha", () => {
    expect(parseColor("color(srgb 0.2 0.4 1)")).toEqual([51, 102, 255, 1]);
    expect(parseColor("color(srgb 0.2 0.4 1 / 0.5)")).toEqual([51, 102, 255, 0.5]);
  });
  test("parses negative and exponent numbers (out-of-gamut color-mix, tiny alphas)", () => {
    expect(parseColor("color(srgb -0.2 0.4 1)")).toEqual([-51, 102, 255, 1]);
    expect(parseColor("color(srgb 1 0 0 / 1e-2)")).toEqual([255, 0, 0, 0.01]);
    expect(parseColor("rgba(-10.5, 1e+2, 3, 5e-1)")).toEqual([-10.5, 100, 3, 0.5]);
  });
  test("refuses anything else instead of guessing", () => {
    expect(() => parseColor("red")).toThrow();
    expect(() => parseColor("oklch(0.5 0.1 20)")).toThrow();
  });
});

describe("over (straight-alpha compositing)", () => {
  test("a half-transparent black over white is the mid gray", () => {
    expect(over([0, 0, 0, 0.5], [255, 255, 255, 1])).toEqual([128, 128, 128, 1]);
  });
  test("an opaque top wins outright", () => {
    expect(over([10, 20, 30, 1], [255, 0, 0, 1])).toEqual([10, 20, 30, 1]);
  });
});

describe("contrast", () => {
  test("opaque black on white is the 21:1 maximum", () => {
    expect(contrast("rgb(0, 0, 0)", "rgb(255, 255, 255)")).toBe(21);
  });
  test("a translucent foreground is composited over its background before comparing", () => {
    // rgba(0,0,0,0.5) over white paints as rgb(128,128,128): same ratio.
    expect(contrast("rgba(0, 0, 0, 0.5)", "rgb(255, 255, 255)")).toBe(contrast("rgb(128, 128, 128)", "rgb(255, 255, 255)"));
    expect(contrast("rgba(0, 0, 0, 0.5)", "rgb(255, 255, 255)")).toBeGreaterThan(3);
    // Over black the same half-white wash paints the same mid gray.
    expect(contrast("rgba(255, 255, 255, 0.5)", "rgb(0, 0, 0)")).toBe(contrast("rgb(128, 128, 128)", "rgb(0, 0, 0)"));
  });
  test("a translucent background falls back to opaque white", () => {
    expect(contrast("rgb(0, 0, 0)", "rgba(255, 255, 255, 0)")).toBe(21);
  });
  test("color(srgb …) reads as its rgb() equal, alpha included", () => {
    expect(contrast("color(srgb 1 0 0)", "rgb(255, 255, 255)")).toBe(contrast("rgb(255, 0, 0)", "rgb(255, 255, 255)"));
    expect(contrast("color(srgb 1 0 0 / 0.5)", "rgb(255, 255, 255)")).toBe(contrast("rgba(255, 0, 0, 0.5)", "rgb(255, 255, 255)"));
  });
});

describe("pagePaint (the in-page copy colors()/backgroundBehind() serialize)", () => {
  /**
   * A stub element: its computed colours are carried directly, so the walk
   * pagePaint runs needs no live render.
   */
  interface FakeEl {
    bg: string;
    color: string;
    parentElement?: FakeEl | null;
  }
  /**
   * Runs the SERIALIZED source — the exact text `page.evaluate` ships to the
   * page — against a stubbed `document`/`getComputedStyle`, the way a
   * headless run cannot.
   */
  const run = (roots: Record<string, FakeEl[]>, arg: { sel: string; fromParent: boolean; last?: boolean }) => {
    const prevDocument = (globalThis as Record<string, unknown>).document;
    const prevStyle = (globalThis as Record<string, unknown>).getComputedStyle;
    (globalThis as Record<string, unknown>).document = {
      querySelector: (sel: string) => roots[sel]?.[0] ?? null,
      querySelectorAll: (sel: string) => roots[sel] ?? [],
    };
    (globalThis as Record<string, unknown>).getComputedStyle = (el: FakeEl) => ({ backgroundColor: el.bg, color: el.color });
    try {
      const paint = new Function(`return (${pagePaint.toString()})`)() as typeof pagePaint;
      return paint(arg);
    } finally {
      (globalThis as Record<string, unknown>).document = prevDocument;
      (globalThis as Record<string, unknown>).getComputedStyle = prevStyle;
    }
  };
  const fmt = (c: [number, number, number, number]) => `rgba(${c[0]}, ${c[1]}, ${c[2]}, ${c[3]})`;

  test("blends the ancestor stack and the text exactly like the module's over/parseColor", () => {
    const card: FakeEl = { bg: "rgb(20, 20, 20)", color: "rgb(0, 0, 0)" };
    const tone: FakeEl = { bg: "rgba(59, 130, 246, 0.5)", color: "rgb(255, 255, 255)", parentElement: card };
    const { color, background } = run({ ".tone": [tone] }, { sel: ".tone", fromParent: false });
    const bg = over(parseColor("rgba(59, 130, 246, 0.5)"), parseColor("rgb(20, 20, 20)"));
    expect(background).toBe(fmt(bg));
    expect(color).toBe(fmt(over(parseColor("rgb(255, 255, 255)"), bg)));
  });

  test("parses color(srgb …) with signs and exponents in the page, like the module parser does", () => {
    const page: FakeEl = { bg: "color(srgb -0.2 0.4 1)", color: "rgb(0, 0, 0)" };
    const tone: FakeEl = { bg: "color(srgb 1 0 0 / 5e-1)", color: "color(srgb 1 1 1)", parentElement: page };
    const { color, background } = run({ ".tone": [tone] }, { sel: ".tone", fromParent: false });
    const bg = over(parseColor("color(srgb 1 0 0 / 5e-1)"), parseColor("color(srgb -0.2 0.4 1)"));
    expect(background).toBe(fmt(bg));
    expect(color).toBe(fmt(over(parseColor("color(srgb 1 1 1)"), bg)));
  });

  test("fromParent measures against what sits behind the element's own paint, and last picks the top dialog", () => {
    const behind: FakeEl = { bg: "rgb(30, 30, 30)", color: "rgb(0, 0, 0)" };
    const boundary: FakeEl = { bg: "rgba(255, 0, 0, 0.8)", color: "rgb(0, 0, 0)", parentElement: behind };
    const { background } = run({ ".edge": [boundary] }, { sel: ".edge", fromParent: true });
    expect(background).toBe(fmt(parseColor("rgb(30, 30, 30)")));
    const stacked: FakeEl = { bg: "rgb(10, 10, 10)", color: "rgb(255, 255, 255)", parentElement: null };
    const top = run({ "[data-slot=dialog-content]": [boundary, stacked] }, { sel: "[data-slot=dialog-content]", fromParent: false, last: true });
    expect(top.background).toBe(fmt(parseColor("rgb(10, 10, 10)")));
  });
});
