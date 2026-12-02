// Regression test SPM-102 (owner finding after the Windows pass, 2026-12-02):
// the side panels jumped when changing tabs. Two causes, both measured:
//  1. the selected leaf is semibold, a bold label is wider, so the selected leaf
//     and every leaf after it changed x/width on each switch (Select 51.0 -> 55.9
//     wide, the Paint leaf then starting 4.9px further right, and so on);
//  2. the scroll mode (SPM-95, `data-scroll`) followed the SHOWN tab, and a
//     scrollbar that takes 15-17px (Windows) narrowed the contents of the tabs
//     that spill against the ones that fit: at the 1100x600 floor the left
//     panel's Select and Text tabs were 175px wide, Paint and Effects 190px.
// Nothing outside the swapped content may move or resize. The scrollbar half
// needs a browser that draws scrollbars (the harness default hides them), hence
// `classicScrollbars`.
import { expect } from "bun:test";
import { e2e } from "./harness/test";
import { FIX, type Ed } from "./harness/editor";

type Box = { left: number; top: number; width: number; height: number };
type Snap = {
  aside: Box;
  strip: Box;
  body: Box;
  bodyClientWidth: number;
  triggers: Box[];
  /** The shown section's first child (the heading, the layer-actions grid...). */
  first: Box;
};

const TOLERANCE = 0.01;

async function snap(e: Ed, aside: ".editor-tools" | ".editor-layers"): Promise<Snap> {
  return e.page.locator(aside).evaluate((root) => {
    const box = (el: Element): Box => {
      const r = el.getBoundingClientRect();
      return { left: r.left, top: r.top, width: r.width, height: r.height };
    };
    const body = root.querySelector(".editor-tools-body") as HTMLElement;
    const shown = [...body.children].find((c) => !(c as HTMLElement).hidden)!;
    return {
      aside: box(root),
      strip: box(root.querySelector(".editor-tabrow")!),
      body: box(body),
      bodyClientWidth: body.clientWidth,
      triggers: [...root.querySelectorAll(".editor-tabrow [role=tab]")].map(box),
      first: box(shown.firstElementChild!),
    };
  });
}

/** x and width equal (a leaf's height may differ by design). */
const sameX = (a: Box, b: Box): boolean =>
  (["left", "width"] as const).every((k) => Math.abs(a[k] - b[k]) <= TOLERANCE);
/** The whole box equal. */
const sameBox = (a: Box, b: Box): boolean => sameX(a, b) && (["top", "height"] as const).every((k) => Math.abs(a[k] - b[k]) <= TOLERANCE);

/**
 * Visits every tab twice over (forward, then backward, so each ordered pair of
 * neighbours is crossed) and compares each snapshot with the first.
 */
async function assertStable<T extends string>(
  e: Ed,
  aside: ".editor-tools" | ".editor-layers",
  tabs: readonly T[],
  open: (tab: T) => Promise<void>,
  where: string,
): Promise<void> {
  const order = [...tabs, ...[...tabs].reverse()];
  await open(order[0]!);
  await e.settle(200);
  const base = await snap(e, aside);
  for (const tab of order.slice(1)) {
    await open(tab);
    await e.settle(200);
    const now = await snap(e, aside);
    const at = `${where}, ${tab} against ${order[0]}`;
    expect(sameBox(now.aside, base.aside), `${at}: the panel box moved or resized`).toBe(true);
    expect(sameBox(now.strip, base.strip), `${at}: the tab strip moved or resized`).toBe(true);
    expect(sameBox(now.body, base.body), `${at}: the body box moved or resized`).toBe(true);
    expect(now.bodyClientWidth, `${at}: the body's content width changed (a scrollbar appeared or went)`).toBe(base.bodyClientWidth);
    expect(now.triggers.length).toBe(base.triggers.length);
    now.triggers.forEach((t, i) => {
      // x and width never change; the height differs only by design (the selected leaf is the taller one).
      expect(sameX(t, base.triggers[i]!), `${at}: tab ${i} changed x/width (${JSON.stringify(base.triggers[i])} -> ${JSON.stringify(t)})`).toBe(true);
    });
    expect(sameX(now.first, base.first), `${at}: the first content element moved sideways or changed width`).toBe(true);
    expect(Math.abs(now.first.top - base.first.top), `${at}: the first content element moved vertically`).toBeLessThanOrEqual(TOLERANCE);
  }
}

const LEFT = ["Select", "Paint", "Effects", "Text"] as const;
const RIGHT = ["Layers", "Actions", "Emoji"] as const;

for (const viewport of [{ width: 1350, height: 1000 }, { width: 1100, height: 600 }]) {
  const size = `${viewport.width}x${viewport.height}`;
  e2e(
    `[SPM-102] left tools panel at ${size}: switching Select / Paint / Effects / Text moves and resizes nothing outside the swapped content`,
    async (e) => {
      await e.openImage(FIX.photo);
      await assertStable(e, ".editor-tools", LEFT, (t) => e.toolTab(t), `left ${size}`);
    },
    { viewport, classicScrollbars: true },
  );
  e2e(
    `[SPM-102] right panel at ${size}: switching Layers / Actions / Emoji moves and resizes nothing outside the swapped content`,
    async (e) => {
      await e.openImage(FIX.photo);
      await assertStable(e, ".editor-layers", RIGHT, (t) => e.layerTab(t), `right ${size}`);
    },
    { viewport, classicScrollbars: true },
  );
}

/**
 * Owner finding, 2026-12-02: the top-left corner of each side panel was square
 * while the other three were rounded (the body's radius was `0 8px 8px 8px`).
 * Measured on the old code: the body's top-left computed radius was 0px, and
 * the element at that corner was the body itself, so nothing rounded it.
 */
for (const theme of ["light", "dark"] as const) {
  for (const [aside, name] of [[".editor-tools", "left tools"], [".editor-layers", "right"]] as const) {
    e2e(`[SPM-102] ${name} panel, ${theme} theme: all four corners carry the same radius, and the top-left corner pixel falls through the curve to nothing square`, async (e) => {
      await e.page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
      await e.openImage(FIX.photo);
      const r = await e.page.locator(aside).evaluate((root) => {
        const body = root.querySelector(".editor-tools-body") as HTMLElement;
        const cs = getComputedStyle(body);
        const radii = [cs.borderTopLeftRadius, cs.borderTopRightRadius, cs.borderBottomRightRadius, cs.borderBottomLeftRadius].map(parseFloat);
        const b = body.getBoundingClientRect();
        // The pixel just inside the top-left corner of the body's box lies outside its rounded curve,
        // so the hit test falls through to whatever is behind it. That must not be a painted square
        // corner: the body itself (radius 0 before the fix), or any element painting a background
        // there without the same top-left radius or an overflow clip.
        const hit = document.elementFromPoint(b.left + 1, b.top + 1) as HTMLElement | null;
        let cornerOk = hit !== null && !body.contains(hit);
        if (cornerOk) {
          const c = getComputedStyle(hit!);
          const paints = c.backgroundColor !== "rgba(0, 0, 0, 0)" && c.backgroundColor !== "transparent";
          if (paints && parseFloat(c.borderTopLeftRadius) !== radii[0] && c.overflow === "visible") cornerOk = false;
        }
        return { radii, cornerOk, hit: hit ? hit.className || hit.tagName : null };
      });
      expect(r.radii[0], "the radius is > 0").toBeGreaterThan(0);
      expect(r.radii.every((v) => v === r.radii[0]), `the four radii are equal: ${r.radii}`).toBe(true);
      expect(r.cornerOk, `the element painting the top-left corner (${r.hit}) is behind the body's rounded curve (not the body) and paints no square corner`).toBe(true);
    }, { viewport: { width: 1350, height: 1000 } });
  }
}

/**
 * The scroll mode counts only sections whose tab can be shown: in a Thumbnail
 * session the Emoji tab is hidden, so its tabpanel (172px at this height, against
 * a 132px body, measured) must not turn the right panel's scroll mode on while
 * Layers and Actions fit. A sticker session at the same size is the control.
 * 400px is below the 1100x600 window minimum (tauri.conf.json), so this guards the
 * mechanism rather than reproducing a user-visible case at real sizes; at 600+ nothing spills.
 */
e2e("[SPM-102] right panel: the hidden Emoji tab's section never turns the scroll mode on (Thumbnail session), while it does in a sticker session", async (e) => {
  await e.openImage(FIX.photo);
  const scroll = () => e.page.locator(".editor-layers .editor-tools-body").evaluate((el) => (el as HTMLElement).dataset.scroll ?? null);
  expect(await scroll(), "control: with the Emoji tab shown, its taller section spills").toBe("1");
  await e.btn("Close").click();
  await e.page.waitForSelector(".editor-empty:not([hidden])");
  await e.openPack("Cats");
  await e.openThumbnailSession();
  await e.settle(300);
  expect(await e.page.locator("#editor-layer-tab-emoji").isHidden(), "the Emoji tab is hidden in a Thumbnail session").toBe(true);
  expect(await scroll(), "an unreachable Emoji section leaves the scroll mode off").toBe(null);
}, { viewport: { width: 1100, height: 400 } });
